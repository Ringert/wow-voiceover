import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { lock } from "./state.mjs";
import { checkPolicy } from "./epic-policy.mjs";
import { bindResponse, closedBeforeWork, stepEpic } from "./epic-engine.mjs";
import { stepClassic } from "./classic-engine.mjs";
import {
  intakeChat,
  mergeReminder,
  publishNotice,
  queueNotice,
  reconcileQuestions,
} from "../communication/chat.mjs";

function current(run, previous) {
  return (
    run.mode === previous.mode &&
    run.epoch === previous.epoch &&
    run.sessionID === previous.sessionID &&
    run.active?.operation === previous.active?.operation &&
    run.active?.phase === previous.active?.phase &&
    run.active?.question?.reference === previous.active?.question?.reference &&
    run.active?.dispatch?.key === previous.active?.dispatch?.key
  );
}

function advance(journal, previous, change) {
  return journal.edit((run) => {
    if (!current(run, previous)) return false;
    run.error = null;
    run.failures = 0;
    run.retryAt = 0;
    change(run);
    return true;
  });
}

async function reconcileControl(journal, run, deps) {
  const api = await deps.sessions();
  const op = run.control;
  const session = { directory: run.worktree, sessionID: op.sessionID };
  if (
    run.mode === "resuming" &&
    op.sessionID === run.sessionID &&
    (await api.sessionMissing?.(session))
  ) {
    // Only an explicit resume may release a stop on a deleted chat.
    return journal.edit((fresh) => {
      if (
        fresh.control?.id !== op.id ||
        fresh.mode !== "resuming" ||
        fresh.epoch !== run.epoch
      )
        return false;
      fresh.control = null;
      fresh.stopProof = null;
      fresh.mode = "running";
      return true;
    });
  }
  if (op.command === "stop") {
    const result = await api.abort({
      ...session,
      key: run.active?.dispatch?.key,
      startIfMissing: run.mode === "resuming",
      keys: [
        run.active?.queuedDecision,
        run.active?.question?.pending?.key,
        run.active?.diagnosis?.key,
        run.epicLifecycle?.beta?.triage?.key,
        ...journal.queuedNoticeKeys(),
      ].filter(Boolean),
    });
    return journal.edit((fresh) => {
      if (fresh.control?.id !== op.id) return false;
      fresh.stopProof = result?.proof ?? null;
      fresh.control =
        fresh.mode === "resuming" && fresh.stopProof
          ? { command: "resume", id: randomUUID(), sessionID: op.sessionID }
          : null;
      if (fresh.mode === "resuming" && !fresh.control) fresh.mode = "running";
      return true;
    });
  }
  const flow = run.epicLifecycle;
  const monitor = run.active?.phase === "closed-pr" || flow?.retiredBranch;
  const checkPull =
    flow &&
    !monitor &&
    run.active &&
    !run.active.completion &&
    !flow.setupReady;
  // The PR may have been closed during the stop. Preserve the interrupt
  // receipt until a monitoring-only resume has reached the original session.
  const mayResume = async () => {
    if (checkPull) {
      checkPolicy(flow, deps.epic?.config?.policy);
      if (await closedBeforeWork(journal, run, deps)) return false;
    }
    const fresh = journal.read();
    return current(fresh, run) && fresh.control?.id === op.id;
  };
  if (!(await mayResume())) return true;
  try {
    await api.resume({
      ...session,
      key: monitor ? `monitor-${op.id}` : op.id,
      proof: run.stopProof,
      stillCurrent: mayResume,
      text: monitor
        ? "Die Überwachung geht weiter. Der alte PR und sein Branch sind beendet. Prüfe nur den Ralph-Status. Kein Branchwechsel und keine Produktarbeit. Warte auf Ralphs nächsten Auftrag."
        : "Der Nutzer hat den von Ralph unterbrochenen Auftrag ausdrücklich fortgesetzt. Prüfe den gespeicherten Ralph-Status im selben Chat. Bei offener Entscheidung bleibe am ursprünglichen Vorgang. Führe nur den aktiven, beauftragten Arbeitsschritt fort.",
    });
  } catch (error) {
    if (!current(journal.read(), run)) return true;
    if (
      ![error.code, error.message].includes("queue_suspended") ||
      (await api.inspect(session)).state === "paused"
    )
      throw error;
  }
  return journal.edit((fresh) => {
    if (fresh.control?.id !== op.id) return false;
    fresh.control = null;
    fresh.stopProof = null;
    if (fresh.mode === "resuming") fresh.mode = "running";
    return true;
  });
}

async function connectChat(journal, run, api, deps) {
  const directory = run.worktree;
  if (
    run.sessionID &&
    (await api.sessionMissing({ sessionID: run.sessionID }))
  ) {
    if (run.mode !== "running") return false;
    if (deps.restartSession?.(run)) return true;
    throw new Error("OpenCode-Hauptchat fehlt. Projektzuordnung prüfen.");
  }
  const flow = run.epicLifecycle;
  const { projectID, pushDevices, mobile } = await api.checkChat({
    directory,
    sessionID: run.sessionID,
    ...(!flow && {
      classic: { checkout: run.checkout, stateDirectory: journal.directory },
    }),
  });
  const assigned =
    flow?.projectID ?? flow?.setupReady?.projectID ?? run.chatProject;
  if (assigned && assigned !== projectID)
    throw new Error("OpenCode-Projekt hat sich geändert.");
  const session = await api.ensure({
    directory,
    sourceDirectory: run.checkout,
    projectName: run.repo.split("/").at(-1),
    key: run.sessionKey,
    sessionID: run.sessionID ?? undefined,
  });
  if (
    session.projectID !== projectID ||
    (run.sessionID && session.sessionID !== run.sessionID)
  )
    throw new Error("OpenCode-Sitzung gehört nicht zur Übergabe.");
  const communication = deps.settings?.communication ?? run.communication;
  if (
    run.chatReady &&
    run.sessionID &&
    run.pushDevices === pushDevices &&
    run.mobile === mobile &&
    run.chatProject === projectID &&
    (flow || isDeepStrictEqual(run.communication, communication)) &&
    (run.mode !== "running" ||
      !deps.foregroundId ||
      run.foregroundNotice === deps.foregroundId)
  )
    return false;
  const changed = advance(journal, run, (fresh) => {
    const { sessionID } = session;
    const previous = fresh.restartRecovery?.previousSessionID;
    if (previous) {
      // Pending notices belong to this assignment. Keep the keys stable for
      // retries but deliver any missing messages in the replacement chat.
      journal.db
        .prepare(
          `UPDATE notices SET data=json_set(data,'$.sessionID',?,'$.admitted',0)
        WHERE due IS NOT NULL AND json_extract(data,'$.sessionID')=?`,
        )
        .run(sessionID, previous);
      // A replacement chat lacks even the successfully delivered instructions
      // from the deleted session. Restore only the current test's message.
      const instructions = fresh.epicLifecycle?.beta?.instructionKey;
      if (instructions) {
        const restored = journal.db
          .prepare(
            `UPDATE notices SET due=?, data=json_set(data,'$.sessionID',?,'$.admitted',0)
             WHERE id=? AND due IS NULL AND json_extract(data,'$.sessionID')=?
             AND json_extract(data,'$.event')='test'`,
          )
          .run(deps.now(), sessionID, instructions, previous);
        if (restored.changes)
          fresh.pendingNotifications = (fresh.pendingNotifications ?? 0) + 1;
      }
      delete fresh.restartRecovery;
    }
    fresh.sessionID = sessionID;
    if (fresh.active) fresh.active.sessionID = sessionID;
    fresh.chatReady = true;
    fresh.chatProject = projectID;
    fresh.pushDevices = pushDevices;
    fresh.mobile = mobile;
    if (!fresh.epicLifecycle) fresh.communication = communication;
    fresh.chatSince ??= flow?.armedAt ?? 0;
    if (fresh.epicLifecycle) fresh.epicLifecycle.projectID = projectID;
    if (
      deps.foregroundId &&
      fresh.foregroundNotice !== deps.foregroundId &&
      fresh.mode === "running"
    ) {
      fresh.foregroundNotice = deps.foregroundId;
      queueNotice(
        journal,
        fresh,
        `start:${deps.foregroundId}`,
        "Ralph läuft im Terminal. Du kannst mir hier schreiben, Fragen beantworten und jederzeit pausieren.",
        deps.now,
        "start",
      );
    }
  });
  return changed;
}

async function step(journal, run, deps) {
  const { now } = deps;
  const flow = run.epicLifecycle;
  if (run.control) return reconcileControl(journal, run, deps);
  if (flow && (flow.setupPending || !flow.started)) return false;
  if (!run.workspaceReady) {
    if (deps.chatOnly || run.mode !== "running") return false;
    await deps.workspace(run);
    return advance(journal, run, (fresh) => {
      fresh.workspaceReady = true;
    });
  }
  if (!run.sessionID && run.mode !== "running") return false;
  const api = await deps.sessions();
  if (await connectChat(journal, run, api, deps)) return true;
  if (!run.sessionID || !run.chatReady) return false;
  // Process free text even in a paused foreground loop. Status questions
  // are already delivered by OpenCode; only a bound decision changes state.
  if (await intakeChat(journal, run, api, { ...deps, bindResponse }, now))
    return true;
  if (run.mode !== "running")
    return run.chatForm ? reconcileQuestions(journal, run, api, now) : false;
  if (run.mergeReminder) await mergeReminder(journal, run, api, now);
  let closedBeforeContinue;
  if (
    flow &&
    run.active?.phase === "waiting" &&
    run.active.question?.answer &&
    !run.chatForm
  ) {
    if (deps.chatOnly || now() < run.retryAt) return false;
    checkPolicy(flow, deps.epic?.config?.policy);
    closedBeforeContinue = () => closedBeforeWork(journal, run, deps);
    if (await closedBeforeContinue()) return true;
  }
  if (await reconcileQuestions(journal, run, api, now, closedBeforeContinue))
    return true;
  if (await publishNotice(journal, run, api, now)) return true;
  if (deps.chatOnly || now() < run.retryAt) return false;
  if (flow) checkPolicy(flow, deps.epic?.config?.policy);
  const state = await api.inspect({
    directory: run.worktree,
    sessionID: run.sessionID,
  });
  deps.observeSession(state.state);
  if (state.state === "paused") return false;
  if (state.state !== "idle" && !run.active?.pr) return false;
  if (
    flow?.pendingSettings &&
    !run.active &&
    state.state === "idle" &&
    deps.activate?.(run)
  )
    return true;
  await deps.workspace(run);
  if (flow) return stepEpic(journal, run, deps);
  return stepClassic(
    journal,
    run,
    deps,
    (change) => advance(journal, run, change),
    () => current(journal.read(), run),
  );
}

export async function tick(journal, deps) {
  const unlock = lock(journal.directory, "worker");
  if (!unlock) return { changed: false, busy: true };
  try {
    const run = journal.read();
    const now = deps.now ?? Date.now;
    let sessionState;
    try {
      const changed = await step(journal, run, {
        ...deps,
        now,
        observeSession: (state) => {
          sessionState = state;
        },
      });
      if (run.error && !changed && !deps.chatOnly && now() >= run.retryAt)
        advance(journal, run, () => {});
      return {
        changed,
        ...(deps.chatOnly ? { advance: changed || Boolean(run.control) } : {}),
        ...(sessionState ? { sessionState } : {}),
        ...(run.retryAt > now() && !changed ? { retryAt: run.retryAt } : {}),
      };
    } catch (error) {
      // The final admission check can record a PR closure and veto the
      // prompt in the same step. That is a transition, not a queue outage.
      if (
        error.code === "queue_suspended" &&
        run.active?.phase !== "closed-pr"
      ) {
        const fresh = journal.read();
        if (
          run.active?.freshStart &&
          fresh.active?.operation === run.active.operation &&
          (fresh.active.freshStart?.chatChanged || fresh.mode !== "running")
        )
          return { changed: true };
        if (
          fresh.active?.phase === "closed-pr" &&
          (fresh.active.operation === run.active?.operation ||
            (run.active?.freshStart &&
              fresh.active.pr.number === run.active.item.retryOf))
        )
          return { changed: true };
      }
      const message = String(error.message).slice(0, 1500);
      journal.edit((fresh) => {
        if (!current(fresh, run)) return;
        fresh.failures++;
        fresh.retryAt =
          now() + Math.min(60000, 5000 * 2 ** Math.min(4, fresh.failures - 1));
        fresh.error = message;
        if (
          /opencode|session|ralph_project|ECONNREFUSED|original_process/i.test(
            message,
          )
        )
          fresh.chatReady = false;
      });
      return {
        changed: false,
        error: message,
        retryAt: journal.read().retryAt,
      };
    }
  } finally {
    unlock();
  }
}
