import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { lock } from "./state.mjs";

const defaultEntry = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const maxOutput = 262144;
const signalPollMs = 5000;
const idlePollMs = 30000;
const heartbeatMs = 5 * 60_000;

function journalBusy(error) {
  // SQLite BUSY / LOCKED (including extended result codes). Never replace
  // a damaged or unreadable journal with an empty run.
  return (
    error?.code === "ERR_SQLITE_ERROR" && [5, 6].includes(error.errcode & 255)
  );
}

function workerDeadline(run, signalOnly) {
  if (signalOnly) {
    return 60_000;
  }
  // Delivery owns its per-command timeouts and detached process groups.
  // Killing the wrapper mid-build could orphan a still valid deployment.
  if (["accept", "deploy"].includes(run.active?.phase) && !run.control) {
    return undefined;
  }

  return 180_000;
}

function canPollSignal(run) {
  return (
    run.signal &&
    run.signalReady &&
    run.signalConnection === "ready" &&
    run.epicLifecycle &&
    run.mode === "running" &&
    !run.control
  );
}

const phases = new Map([
  ["reserve", "bereitet die Übergabe an OpenCode vor"],
  ["session", "bereitet OpenCode vor"],
  ["dispatch", "übergibt einen Arbeitsschritt an OpenCode"],
  ["working", "arbeitet mit OpenCode"],
  ["independent-review", "wartet auf das unabhängige GitHub-Review"],
  ["owner-review", "wartet auf dein Review"],
  ["owner-merge", "wartet auf deinen Merge in GitHub"],
  ["merge", "prüft die Pflichtchecks für den Merge nach dev"],
  ["accept", "prüft den integrierten Stand"],
  ["deploy", "wartet auf den Testbuild oder die Testumgebung"],
  ["diagnosis", "Abnahme offen, prüft den fehlenden Nachweis im Projektchat"],
  ["repair", "wartet auf einen korrigierten Stand"],
]);

function status(run, sessionState) {
  if (run.mode === "paused") {
    return "Pausiert.";
  }
  if (run.mode === "stopped") {
    return "Lauf gestoppt. Das Terminal bleibt offen.";
  }
  if (run.mode === "resuming") {
    return "Lauf wird fortgesetzt.";
  }
  if (run.epicLifecycle?.setupPending) {
    return "Projektstand oder Epic prüfen. Bitte npm run setup erneut öffnen.";
  }
  if (!run.workspaceReady) {
    return run.checkout && run.checkout === run.worktree
      ? "Prüft den gemeinsamen Projektordner."
      : "Bereitet den Projekt-Worktree vor.";
  }
  if (run.signal && run.signalConnection !== "ready") {
    return "Wartet auf die Signal-Verbindung.";
  }
  const beta = run.epicLifecycle?.beta;
  if (beta?.phase === "triage") {
    return "Wertet Testfeedback aus.";
  }
  if (beta?.clarification) {
    return "Wartet auf eine Antwort zum Testfeedback.";
  }
  if (beta?.approvalId && !run.active) {
    return "Speichert die Testfreigabe.";
  }
  if (run.active?.testResponse?.approvalId) {
    return "Freigabe liegt vor. Wartet auf den geprüften Teststand.";
  }
  if (beta && !run.active) {
    return "Wartet auf die Freigabe des Teststands.";
  }
  if (run.active) {
    const active = run.active;
    const number = active.item?.number;
    const pr = active.pr?.number;
    const prefix =
      Number.isSafeInteger(number) && number > 0 ? "#" + number + " " : "";

    const suffix = Number.isSafeInteger(pr) && pr > 0 ? " · PR #" + pr : "";
    let action = phases.get(active.phase) ?? "bearbeitet den laufenden Auftrag";
    if (active.phase === "waiting") {
      action = active.question?.requestId
        ? "wartet auf Antwort zur Signal-Frage"
        : suffix
          ? "wartet auf Rückmeldung im Projektchat oder in GitHub"
          : "wartet auf Rückmeldung im Projektchat";
    }
    if (active.phase === "working" && sessionState === "paused") {
      action = "wartet auf Fortsetzung der OpenCode-Sitzung";
    } else if (sessionState === "paused") {
      action += " · OpenCode pausiert";
    } else if (sessionState === "busy" && active.phase !== "working") {
      action += " · OpenCode beschäftigt";
    }

    return prefix + action + suffix + ".";
  }

  return "Wartet auf ein freigegebenes Ticket.";
}

function checkoutHint(value) {
  const reason = value.slice("Ralph-Arbeitsordner: ".length);
  const branch = /feature\/epic-[1-9]\d*(?:-r[1-9]\d*)?/u.exec(reason)?.[0];
  if (reason === "kein gültiger Epic-Branch.") {
    return value;
  }
  if (reason.startsWith("lokale Änderungen zuerst sichern")) {
    return "Bitte lokale Änderungen sichern. Ralph hat den Branch nicht gewechselt.";
  }
  if (
    branch &&
    [
      "wechsle zurück auf " + branch + ".",
      "zuerst dev oder " + branch + " auschecken.",
      branch +
        " und der aktuelle Branch verwenden unterschiedliche Ralph-Dateien. Aktualisiere den Epic-Branch zuerst.",
    ].includes(reason)
  ) {
    return value;
  }

  return "Bitte Branch und lokale Änderungen prüfen.";
}

function cause(value) {
  if (typeof value !== "string") {
    return "Unbekannter Fehler.";
  }
  if (value.startsWith("Ralph-Arbeitsordner: ")) {
    return checkoutHint(value);
  }
  if (value === "Ralph-Zeitlimit") {
    return "Zeitlimit für den Prüfschritt erreicht.";
  }
  if (/github|gh api/i.test(value)) {
    const status = /\bHTTP [45]\d\d\b/.exec(value)?.[0];

    return (
      "GitHub-Abfrage fehlgeschlagen" +
      (status ? " (" + status + ")" : "") +
      "."
    );
  }
  if (/signal/i.test(value)) {
    return "Signal-Verbindung oder Zustellung nicht bereit.";
  }
  if (/opencode|session/i.test(value)) {
    return "OpenCode hat den Schritt nicht verarbeitet.";
  }
  if (/test|build|deploy/i.test(value)) {
    return "Testbuild oder Deployment noch nicht verfügbar.";
  }

  return "Arbeitsschritt fehlgeschlagen.";
}

function retryHint(at, now) {
  return at > now
    ? " Neuer Versuch in " + Math.ceil((at - now) / 1000) + " s."
    : "";
}

function heartbeat(run, sessionState, retryAt, lastWorkAt, now) {
  const connection = !run.signal
    ? "Signal deaktiviert"
    : run.signalConnection === "ready"
      ? "Signal verbunden"
      : "Signal nicht bereit";

  const check =
    lastWorkAt == null
      ? "Erster Prüfschritt ausstehend."
      : "Letzter Prüfschritt vor " +
        Math.max(0, Math.round((now - lastWorkAt) / 1000)) +
        " s.";

  const error = run.error
    ? " " + cause(run.error) + retryHint(retryAt, now)
    : "";

  return (
    "Ralph aktiv · " +
    connection +
    " · " +
    status(run, sessionState) +
    " " +
    check +
    error
  );
}

const signalLabels = {
  received: "Signal empfangen",
  outbox_sent: "Signal gesendet",
  outbox_failed: "Signal-Versand fehlgeschlagen",
  outbox_uncertain: "Signal-Zustellung unklar",
};

export function signalLogLine(event) {
  const label =
    Object.hasOwn(signalLabels, event.kind) && signalLabels[event.kind];

  if (!label) {
    return null;
  }
  const raw = typeof event.message === "string" ? event.message : "";
  if (
    /-----BEGIN |\b(?:gh[pousr]_|github_pat_)|\b(?:token|passwort|password|api[-_ ]?key|secret)\s*[:=]/iu.test(
      raw,
    )
  ) {
    return label + " (Text ausgeblendet).";
  }
  const clean = raw.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").trim();
  const chars = Array.from(clean);
  const excerpt =
    chars.slice(0, 280).join("") + (chars.length > 280 ? "…" : "");

  return excerpt ? label + ": " + excerpt : label + ".";
}

async function defaultSignalActivity(run, cursor) {
  const { readSignalActivity } = await import("./signal-activity.mjs");

  return readSignalActivity(run, cursor);
}

// Record process state changes separately from the project-scoped Signal feed.
export function reportChanges(before, after, emit) {
  if (before.workspaceReady !== true && after.workspaceReady === true) {
    emit(
      after.checkout && after.checkout === after.worktree
        ? "Projektordner bereit."
        : "Projekt-Worktree bereit.",
    );
  }
  if (!before.sessionID && after.sessionID) {
    emit("OpenCode-Sitzung bereit.");
  }
  if (
    before.sessionID &&
    !after.sessionID &&
    after.restartRecovery?.previousSessionID === before.sessionID
  ) {
    emit(
      "Die bisherige OpenCode-Sitzung fehlt. Ralph legt eine neue Sitzung für denselben Lauf an.",
    );
  } else if (before.signalConnection !== after.signalConnection) {
    if (after.signalConnection === "ready") {
      emit("Signal verbunden.");
    } else if (after.signal) {
      emit("Signal nicht erreichbar.");
    }
  }
  if (
    after.active?.question?.pending?.id &&
    after.active.question.pending.id !== before.active?.question?.pending?.id
  ) {
    emit("Antwort auf eine offene Frage erfasst.");
  }
  const active = after.active;
  const pr = active?.pr?.number;
  if (
    Number.isSafeInteger(pr) &&
    pr > 0 &&
    before.active?.operation === active.operation
  ) {
    if (
      active.observedReview &&
      active.observedReview !== before.active?.observedReview
    ) {
      const reason =
        after.signalConnection !== "ready" && after.signal
          ? "Ralph wartet auf die Signal-Verbindung."
          : active.question?.requestId
            ? "Ralph wartet auf die Antwort zur Signal-Frage."
            : "Ralph wartet, bis die OpenCode-Sitzung frei ist.";

      emit("Neues GitHub-Review zu PR #" + pr + " eingegangen. " + reason);
    }
    if (
      active.handledReviewIds?.length >
      (before.active?.handledReviewIds?.length ?? 0)
    ) {
      emit("GitHub-Review zu PR #" + pr + " für OpenCode vorgemerkt.");
    }
  }
  if ((after.pendingNotifications ?? 0) > (before.pendingNotifications ?? 0)) {
    emit("Signal-Meldung zur Zustellung vorgemerkt.");
  }
  const notice = after.lastNotification;
  if (notice?.error && notice.error !== before.lastNotification?.error) {
    emit("Signal-Zustellung fehlgeschlagen; Ralph versucht sie erneut.");
  }
}

function runTick(executable, args, { cwd, env, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    // Keep an owned process group for the tick and its CLI children.
    // The parent awaits it; there is no daemon or unref of the worker.
    const group = process.platform !== "win32";
    const child = spawn(executable, args, {
      cwd,
      env,
      detached: group,
      stdio: ["ignore", "pipe", "ignore"],
    });

    let stdout = "";
    let overflow = false;
    let timedOut = false;
    let killTimer;
    const killTick = (name) => {
      if (!child.pid) {
        return;
      }
      if (!group) {
        child.kill(name);

        return;
      }
      try {
        process.kill(-child.pid, name);
      } catch (error) {
        if (error.code !== "ESRCH") {
          child.kill(name);
        }
      }
    };

    const stop = () => {
      killTick("SIGTERM");
      killTimer ??= setTimeout(() => killTick("SIGKILL"), 3000);
      killTimer.unref();
    };

    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) {
      stop();
    }
    const watchdog =
      timeoutMs &&
      setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (overflow) {
        return;
      }
      stdout += chunk;
      if (stdout.length > maxOutput) {
        overflow = true;
        stop();
      }
    });
    child.on("error", reject);
    child.once("close", (code) => {
      clearTimeout(watchdog);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted || overflow || timedOut) {
        killTick("SIGKILL");
      }
      if (signal?.aborted) {
        reject(signal.reason);
      } else if (timedOut) {
        reject(
          Object.assign(new Error("Ralph-Zeitlimit"), { code: "ETIMEDOUT" }),
        );
      } else if (overflow || code !== 0) {
        reject(
          Object.assign(new Error("Ralph-Tick fehlgeschlagen."), { code }),
        );
      } else {
        resolve({ stdout });
      }
    });
  });
}

export async function supervise(
  info,
  journal,
  {
    filename = defaultEntry,
    env = process.env,
    runWorker = runTick,
    beforeStart,
    delay = sleep,
    signal,
    acquire = lock,
    emit = () => {},
    now = Date.now,
    signalActivity = defaultSignalActivity,
    deadline = workerDeadline,
  } = {},
) {
  const unlock = acquire(info.directory, "supervisor");
  if (!unlock) {
    throw new Error(
      "Ralph läuft bereits für dieses Projekt. Beende den laufenden Prozess im anderen Terminal mit Strg+C.",
    );
  }
  let pulse;
  try {
    let failures = 0;
    let previous = journal.read();
    const workerEnv = { ...env, RALPH_FOREGROUND_ID: randomUUID() };
    // Only the explicit foreground invocation may release a terminal handoff.
    // Keep the selected revision pinned until the first prompt is admitted.
    const initial = previous.epicLifecycle && !previous.epicLifecycle.started;
    if (
      previous.epicLifecycle?.setupPending ||
      (initial && !previous.epicLifecycle.setupReady)
    ) {
      throw new Error(
        "Einrichtung noch offen. Bitte npm run setup abschließen.",
      );
    }
    if (initial) {
      if (
        !beforeStart ||
        previous.mode !== "running" ||
        previous.control ||
        previous.active ||
        previous.lastDelivery ||
        previous.epicLifecycle.beta ||
        previous.epicLifecycle.nextRecovered
      ) {
        throw new Error("Ralph-Status vor dem ersten Start prüfen.");
      }
      await beforeStart(previous);
      if (signal?.aborted) {
        return;
      }
      previous = journal.edit((fresh) => {
        const flow = fresh.epicLifecycle;
        if (
          fresh.mode !== "running" ||
          fresh.control ||
          fresh.epoch !== previous.epoch ||
          fresh.sessionID !== previous.sessionID ||
          fresh.active ||
          fresh.lastDelivery ||
          fresh.checkout !== info.checkout ||
          fresh.worktree !== info.checkout ||
          fresh.repo !== info.repo ||
          !fresh.signal ||
          flow.setupPending ||
          flow.started ||
          flow.beta ||
          flow.nextRecovered ||
          !flow.setupReady
        ) {
          throw new Error("Ralph-Status vor dem ersten Start prüfen.");
        }
        flow.started = true;

        return fresh;
      });
    }
    let cursor = null;
    let activityUnreadable = false;
    const pollActivity = async (run) => {
      if (!run.signal) {
        return;
      }
      try {
        const batch = await signalActivity(run, cursor);
        cursor = batch.cursor;
        for (const event of batch.events) {
          const line = signalLogLine(event);
          if (line) {
            emit(line);
          }
        }
        activityUnreadable = false;
      } catch {
        if (!activityUnreadable) {
          emit("Signal-Verlauf für das Terminal gerade nicht lesbar.");
        }
        activityUnreadable = true;
      }
    };

    let lastStatus;
    let nextWorkAt = 0;
    let lastError;
    let sessionState;
    let retryAt;
    let lastWorkAt;
    emit("Ralph läuft im Vordergrund. Beenden mit Strg+C.");
    pulse = setInterval(() => {
      emit(heartbeat(previous, sessionState, retryAt, lastWorkAt, now()));
    }, heartbeatMs);
    await pollActivity(previous);
    while (!signal?.aborted) {
      let retryDelay;
      const signalOnly = canPollSignal(previous) && now() < nextWorkAt;
      try {
        const { stdout } = await runWorker(
          process.execPath,
          [filename, signalOnly ? "signal-tick" : "tick"],
          {
            cwd: info.checkout,
            env: workerEnv,
            signal,
            timeoutMs: deadline(previous, signalOnly),
          },
        );

        if (signal?.aborted) {
          break;
        }
        const result = JSON.parse(stdout);
        if (!result || typeof result.changed !== "boolean") {
          throw new Error("Fehlender Tick-Status.");
        }
        failures = 0;
        if (!signalOnly) {
          if (!result.busy) {
            lastWorkAt = now();
          }
          sessionState = result.sessionState;
          retryAt = result.retryAt;
          nextWorkAt = now() + (result.changed ? 50 : idlePollMs);
          if (Number.isSafeInteger(retryAt) && retryAt > now()) {
            nextWorkAt = Math.min(nextWorkAt, retryAt);
          }
        } else if (result.advance) {
          nextWorkAt = now();
        }
      } catch (error) {
        if (signal?.aborted) {
          break;
        }
        failures++;
        const code = Number.isSafeInteger(error?.code)
          ? " (" + error.code + ")"
          : "";

        const timedOut = error?.code === "ETIMEDOUT";
        try {
          journal.edit((run) => {
            run.error = timedOut
              ? "Ralph-Zeitlimit"
              : "Ralph-Arbeitsschritt wird neu gestartet" + code + ".";
          });
        } catch (writeError) {
          if (!journalBusy(writeError)) {
            throw writeError;
          }
          emit(
            "Laufjournal belegt. Der nächste Prüfschritt liest den gespeicherten Stand erneut.",
          );
        }
        if (!timedOut && failures === 1) {
          emit(
            "Ralph-Arbeitsschritt beendet" + code + ". Neuer Versuch folgt.",
          );
        }
        retryDelay = Math.min(60000, 1000 * 2 ** Math.min(failures - 1, 6));
        retryAt = now() + retryDelay;
      }
      let current;
      try {
        current = journal.read();
      } catch (readError) {
        if (!journalBusy(readError)) {
          throw readError;
        }
        emit(
          "Laufjournal vorübergehend belegt. Erneute Prüfung in fünf Sekunden.",
        );
        nextWorkAt = now() + signalPollMs;
        retryDelay = signalPollMs;
        current = previous;
      }
      reportChanges(
        lastStatus ? previous : { ...previous, signalConnection: undefined },
        current,
        emit,
      );
      await pollActivity(current);
      const label = status(current, sessionState);
      const error = current.error && cause(current.error);
      if (error && error !== lastError) {
        emit(error + retryHint(retryAt, now()));
      }
      if (!error && lastError) {
        emit("Ralph arbeitet wieder ohne gemeldeten Fehler.");
      }
      lastError = error;
      if (label !== lastStatus) {
        emit(label);
        lastStatus = label;
      }
      previous = current;
      if (signal?.aborted || current.epicLifecycle?.setupPending) {
        break;
      }
      try {
        const untilWork = Math.max(0, nextWorkAt - now());
        const nextDelay =
          retryDelay ??
          (canPollSignal(current)
            ? Math.min(signalPollMs, untilWork)
            : untilWork);

        await delay(nextDelay, undefined, { signal });
      } catch (error) {
        if (!signal?.aborted) {
          throw error;
        }
      }
    }
  } finally {
    clearInterval(pulse);
    unlock();
    emit("Ralph beendet. Der letzte Stand bleibt gespeichert.");
  }
}

export async function runForeground(
  info,
  journal,
  { output = console.log, signals = process, ...options } = {},
) {
  const controller = new AbortController();
  const terminate = () => controller.abort();
  const names = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const name of names) {
    signals.on(name, terminate);
  }
  try {
    await supervise(info, journal, {
      ...options,
      signal: controller.signal,
      emit: (line) => output("[" + new Date().toISOString() + "] " + line),
    });
  } finally {
    for (const name of names) {
      signals.off(name, terminate);
    }
  }
}
