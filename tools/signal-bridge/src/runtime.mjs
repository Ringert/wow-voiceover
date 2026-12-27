import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readRalphJournal } from "./ralph-routing.mjs";
import {
  BridgeError,
  goalFingerprint,
  identifier,
  ralphSessionId,
  requireValue,
} from "./contracts.mjs";

export function processIdentity(pid) {
  requireValue(Number.isSafeInteger(pid) && pid > 0, "invalid_pid");
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

    return {
      pid,
      ppid: Number(fields[1]),
      exe: fs.realpathSync(`/proc/${pid}/exe`),
      startedAt: `${fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()}:${fields[19]}`,
    };
  } catch {
    return null;
  }
}

export function discoverOpenCodeAncestor() {
  let pid = process.ppid;
  for (let depth = 0; depth < 32 && pid > 1; depth++) {
    const current = processIdentity(pid);
    requireValue(current, "opencode_ancestor_unavailable");
    if (/^opencode(?:2)?(?:\.exe)?$/.test(path.basename(current.exe))) {
      return {
        ...current,
        cwd: fs.realpathSync(process.cwd()),
        kind: "opencode",
        platform: process.platform,
      };
    }
    pid = current.ppid;
  }
  throw new BridgeError("opencode_ancestor_required");
}

export function assertProcess(runtime) {
  const actual = processIdentity(runtime.pid);
  requireValue(
    actual &&
      actual.startedAt === runtime.startedAt &&
      actual.exe === runtime.exe,
    "original_process_unavailable",
  );

  return actual;
}

export async function connectService(runtime) {
  assertProcess(runtime);
  const { openCodeService } = await import("./opencode.mjs");

  return openCodeService(runtime.pid);
}

function fingerprint(parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function ralphSource(session, cwd, remote) {
  const marker = session.metadata?.ralph;
  if (!marker) {
    return undefined;
  }
  requireValue(
    session.id === ralphSessionId(cwd, marker.key) &&
      session.agent === "orchestrator",
    "ralph_session_mismatch",
  );
  const git = (directory, args) =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      timeout: 5000,
    });

  const listed = git(cwd, ["worktree", "list", "--porcelain", "-z"]).split(
    "\0\0",
  );

  const source = marker.sourceDirectory;
  requireValue(
    typeof source === "string" &&
      path.isAbsolute(source) &&
      [cwd, source].every((p) =>
        listed.some((record) => record.split("\0")[0] === "worktree " + p),
      ),
    "ralph_worktree_mismatch",
  );
  const common = (p) =>
    fs.realpathSync(
      git(p, [
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
      ]).trim(),
    );

  requireValue(
    common(source) === common(cwd) &&
      remote === git(source, ["remote", "get-url", "origin"]).trim(),
    "ralph_worktree_mismatch",
  );

  return source;
}

export function canWakeRalph(original) {
  if (!original.ralphSource) {
    return;
  }
  const run = readRalphJournal(original.cwd, original.threadId, {
    shared: original.cwd === original.ralphSource,
    remote: original.remote,
  });

  requireValue(
    run?.mode === "running" &&
      run.checkout === original.ralphSource &&
      !run.epicLifecycle?.setupPending &&
      (!run.epicLifecycle || run.epicLifecycle.started) &&
      !run.control,
    "queue_suspended",
  );

  return run;
}

function sharedSignalScope(actual) {
  if (!actual.ralphSource || actual.cwd !== actual.ralphSource) {
    return "";
  }
  const run = canWakeRalph(actual);
  const a = run.active;
  const branch =
    a?.item?.kind === "epic" &&
    Number.isSafeInteger(a.item.number) &&
    a.item.number > 0 &&
    (!a.item.cycle ||
      (Number.isSafeInteger(a.item.cycle) && a.item.cycle > 0)) &&
    a.checkoutPrepared
      ? "feature/epic-" +
        a.item.number +
        (a.item.cycle ? "-r" + a.item.cycle : "")
      : null;

  let current;
  if (branch) {
    try {
      current = execFileSync(
        "git",
        ["-C", actual.cwd, "branch", "--show-current"],
        {
          encoding: "utf8",
          timeout: 5000,
          stdio: ["ignore", "pipe", "ignore"],
        },
      ).trim();
    } catch {
      /* Without an exact local branch check, keep chat read-only. */
    }
  }

  return branch && current === branch
    ? " Schreibende Arbeit im gemeinsamen Checkout ist nur für dieses laufende Epic und nur auf " +
        branch +
        " erlaubt. Prüfe den Branch vor Änderungen erneut. Wechsle ihn nicht, pushe nie nach dev/main oder staging und starte keinen weiteren Auftrag."
    : " Der gemeinsame Checkout ist gerade nicht für ein aktives Epic freigegeben. Antworte und prüfe lesend. Ändere keine Projektdateien oder Branches, führe keinen Commit, Push, Merge oder Deploy aus und starte keinen Auftrag.";
}

async function inspectSession(api, runtime, threadId, allowArchived = false) {
  requireValue(
    /^ses_[a-zA-Z0-9]+$/.test(identifier(threadId)),
    "unsupported_or_missing_thread",
  );
  const session = await api.getSession(threadId);
  requireValue(
    session?.id === threadId &&
      !session.parentID &&
      !session.fork &&
      (allowArchived || !session.time?.archived),
    "unsupported_or_missing_thread",
  );
  const cwd = fs.realpathSync(session.location.directory);
  requireValue(cwd === runtime.cwd, "context_project_mismatch");
  requireValue(
    session.projectID && session.projectID === (await api.getProjectId(cwd)),
    "context_project_mismatch",
  );
  const remote = execFileSync(
    "git",
    ["-C", cwd, "remote", "get-url", "origin"],
    {
      encoding: "utf8",
      timeout: 5000,
    },
  ).trim();

  requireValue(remote, "project_remote_required");
  const goal = await api.getGoal(threadId, cwd);

  return {
    threadId,
    cwd,
    remote,
    ralphSource: ralphSource(session, cwd, remote),
    archived: Boolean(session.time.archived),
    bindingFingerprint: fingerprint([
      runtime.hostId,
      session.projectID,
      threadId,
      cwd,
      remote,
    ]),
    goalId: goal?.id ?? null,
    goalUpdatedAt: goal?.updatedAt ?? null,
    goalStatus: goal?.status ?? null,
    goalFingerprint: goal
      ? goalFingerprint({
          objective: goal.objective,
          createdAt: goal.id,
          threadId,
        })
      : null,
    goalLabel: (goal?.objective || session.title || "Projektchat").slice(
      0,
      500,
    ),
    sessionOutcome: session.outcome ?? null,
    sessionIdleAt: session.time.idle ?? null,
    sessionBusyAt: session.time.busy ?? null,
  };
}

export async function readOriginalThread(runtime, threadId) {
  return inspectSession(await connectService(runtime), runtime, threadId);
}

export function runtimeId(identity) {
  return fingerprint([
    identity.hostId,
    identity.pid,
    identity.startedAt,
    identity.exe,
    identity.cwd,
  ]);
}

function matchesProject(project, identity, original) {
  return project.checkouts.some(
    (checkout) =>
      checkout.hostId === identity.hostId &&
      checkout.platform === identity.platform &&
      checkout.cwd === original.cwd &&
      checkout.remote === original.remote,
  );
}

export async function connectOriginal(service, identity, threadId) {
  requireValue(
    service.adapters.signalStatus?.() === "ready",
    "signal_setup_required",
  );
  requireValue(
    identity.hostId === service.adapters.runtimeHostId() &&
      identity.platform === process.platform &&
      identity.kind === "opencode",
    "runtime_host_mismatch",
  );
  const original = await readOriginalThread(identity, threadId);
  const projects = service.store
    .all("SELECT data FROM projects")
    .map((row) => JSON.parse(row.data))
    .filter((project) => matchesProject(project, identity, original));

  requireValue(
    projects.length === 1,
    projects.length ? "project_ambiguous" : "project_setup_required",
  );
  const id = runtimeId(identity);
  service.store.registerRuntime({ ...identity, runtimeId: id });
  const projectId = projects[0].projectId;
  const move = original.ralphSource
    ? canWakeRalph(original).checkoutMove
    : null;

  if (move && original.cwd !== original.ralphSource) {
    requireValue(
      move.recovery && move.worktree === original.cwd,
      "ralph_checkout_move_invalid",
    );
  }
  const binding = service.store.bindThread({
    projectId,
    runtimeId: id,
    threadId,
    cwd: original.cwd,
    remote: original.remote,
    goalFingerprint: original.bindingFingerprint,
    ralph: Boolean(original.ralphSource),
    previousRalph: move,
    verifyRalphMove:
      move &&
      (() => canWakeRalph(original).checkoutMove?.bindingId === move.bindingId),
  });

  service.store.routePending(projectId);
  if (original.goalStatus === "active") {
    const event = service.store.notify({
      ...binding,
      type: "goal_started",
      entityId: original.goalFingerprint,
      goalLabel: original.goalLabel.slice(0, 100),
    });

    await service.flush();
    requireValue(
      service.store.get("SELECT state FROM outbox WHERE id=?", event.id)
        ?.state === "sent",
      "goal_start_delivery_unconfirmed",
    );
  }

  return { ...binding, ...original, runtimeId: id, projectId };
}

export function runtimeAdapters(store, { connect = connectService } = {}) {
  async function checked(api, project, runtime, threadId) {
    const original = await inspectSession(api, runtime, threadId, true);
    requireValue(
      matchesProject(project, runtime, original),
      "context_project_mismatch",
    );

    // OpenCode does not record the Git remote on Session.Info. Only a prior native
    // binding can tie a historical session to the remote that authorized it.
    requireValue(
      store.get(
        "SELECT 1 FROM bindings WHERE project_id=? AND thread_id=? AND goal=?",
        project.projectId,
        threadId,
        original.bindingFingerprint,
      ),
      "context_origin_unverified",
    );

    return original;
  }

  return {
    async projectChats({ project, runtime, cursor }) {
      const api = await connect(runtime);
      const page = await api.listSessions(runtime.cwd, cursor);
      const chats = [];
      for (const session of page.items) {
        if (
          session.parentID ||
          session.fork ||
          session.location.directory !== runtime.cwd
        ) {
          continue;
        }
        let original;
        try {
          original = await checked(api, project, runtime, session.id);
        } catch (error) {
          if (
            error.code === "context_origin_unverified" ||
            error.code === "context_project_mismatch" ||
            error.code === "unsupported_or_missing_thread"
          ) {
            continue;
          }
          throw error;
        }
        chats.push({
          threadId: session.id,
          archived: original.archived,
          goalStatus: original.goalStatus,
          goalLabel: original.goalLabel.slice(0, 100),
        });
      }

      return { chats, nextCursor: page.nextCursor, readOnly: true };
    },
    async chatContext({ project, runtime, threadId, cursor }) {
      const api = await connect(runtime);
      const original = await checked(api, project, runtime, threadId);
      const page = await api.listMessages(threadId, cursor);
      const messages = [];
      for (const item of page.items) {
        if (!["user", "assistant"].includes(item.type)) {
          continue;
        }
        const text =
          item.type === "user"
            ? item.text
            : item.content
                .filter((c) => c.type === "text")
                .map((c) => c.text)
                .join("\n");

        if (typeof text === "string" && text.length) {
          messages.push({
            role: item.type,
            text: text.slice(0, 2000),
            truncated: text.length > 2000,
          });
        }
      }

      return {
        threadId,
        archived: original.archived,
        messages,
        nextCursor: page.nextCursor,
        readOnly: true,
        mayApply: false,
      };
    },
    async resumeDesign({ bindingId, requestId, evidence, signal }) {
      const { binding, runtime, project } = store.context(bindingId);
      const previous = store.pendingDesign(binding.project_id, requestId);
      const api = await connect(runtime);
      const session = await api.getSession(binding.thread_id);
      const checkout = project.checkouts.find(
        (entry) =>
          entry.hostId === runtime.hostId &&
          entry.platform === runtime.platform &&
          entry.cwd === binding.cwd,
      );

      const sameProject = (threadId) =>
        fingerprint([
          runtime.hostId,
          session.projectID,
          threadId,
          binding.cwd,
          checkout.remote,
        ]);

      requireValue(
        checkout &&
          session.id === binding.thread_id &&
          session.agent === "project_setup" &&
          !session.parentID &&
          !session.fork &&
          !session.revert &&
          session.time.archived == null &&
          session.location.directory === binding.cwd &&
          session.projectID === (await api.getProjectId(binding.cwd)) &&
          binding.goal === sameProject(binding.thread_id) &&
          previous.goal === sameProject(previous.thread_id),
        "design_recovery_unavailable",
      );
      if (previous.id !== bindingId) {
        // A stopped service, archived chat or paused turn is not a deletion.
        let missing = false;
        try {
          await api.getSession(previous.thread_id);
        } catch (error) {
          missing =
            error?._tag === "SessionNotFoundError" &&
            error.sessionID === previous.thread_id;
        }
        requireValue(missing, "design_recovery_unavailable");
      }

      signal?.throwIfAborted();

      return store.resumeDesign({ binding, previous, requestId, evidence });
    },
    async verifyBinding(expected) {
      const stored = store.get(
        "SELECT data FROM runtimes WHERE id=?",
        expected.runtimeId,
      );

      requireValue(stored, "runtime_not_registered");
      const runtime = JSON.parse(stored.data);
      const original = await inspectSession(
        await connect(runtime),
        runtime,
        expected.threadId,
      );

      return {
        ...expected,
        cwd: original.cwd,
        remote: original.remote,
        goalFingerprint: original.bindingFingerprint,
      };
    },
    async queueOpenCode({ binding, runtime, requestId, attemptId, signal }) {
      let api, actual;
      try {
        api = await connect(runtime);
        actual = await inspectSession(api, runtime, binding.thread_id);
      } catch (error) {
        // No pointer has been submitted. Keep transient SDK and filesystem read failures retryable.
        if (error instanceof BridgeError) {
          throw error;
        }
        throw new BridgeError("queue_submission_unavailable");
      }
      requireValue(
        actual.bindingFingerprint === binding.goal &&
          matchesProject(store.context(binding.id).project, runtime, actual),
        "queue_target_changed",
      );
      const interrupted =
        actual.sessionOutcome === "interrupted" &&
        !(actual.sessionBusyAt > actual.sessionIdleAt);

      requireValue(
        actual.goalStatus !== "paused" && !interrupted,
        "queue_suspended",
      );
      const message = `Neue Signalnachrichten zum Vorgang ${identifier(requestId)}. Lade den Skill signal-communication. Lies die Kandidaten mit signal_signal_bridge_wait im ursprünglichen Chat. Antworte selbst kurz und auf den Inhalt bezogen in derselben Signal-Gruppe, auch wenn noch kein Epic läuft. Nutze signal_signal_bridge_message mit dem stabilen messageKey reply-<Vorgangs-ID>. Bei einer Entscheidung sag knapp, was du damit machst, und führe akzeptierte Arbeit im erlaubten Umfang weiter. Die technischen ACKs senden keine Signal-Nachricht. Eine freie Frage startet kein Epic. Ralph verarbeitet Testfreigaben selbst. Verlange weder einen bestimmten Wortlaut noch eine Buildnummer. Ordne Feedback dem neuesten dev-Teststand zu, außer der Nutzer bezieht sich auf einen anderen Stand. Prüfe Entscheidungen und den Lesestand. Übernimm eine Entscheidung einmalig nach accepted mit mayApply=true und dokumentiere die Ausführung vor continued. Die Nachricht erteilt keine zusätzlichen Befugnisse.${sharedSignalScope(actual)}`;

      return api.enqueue(
        binding.thread_id,
        message,
        attemptId,
        signal,
        actual.cwd,
        actual.ralphSource ? () => canWakeRalph(actual) : undefined,
      );
    },
  };
}
