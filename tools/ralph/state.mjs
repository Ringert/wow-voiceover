import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { isOid } from "../story-link/contracts.mjs";
import { closedCommands, decisionKey } from "./closed-pr.mjs";
import { epicBranch } from "./epic-branch.mjs";
import { recordEpicDispatch } from "./epic-state.mjs";

// The parent keeps the same open file description as flock(1). Linux releases
// the lock when the worker exits, including SIGKILL and container shutdown.
export function lock(directory, name) {
  const fd = openSync(join(directory, name + ".lock"), "a", 0o600);
  const result = spawnSync("flock", ["--nonblock", "3"], {
    stdio: ["ignore", "ignore", "pipe", fd],
  });

  if (result.status === 0) {
    return () => closeSync(fd);
  }
  closeSync(fd);
  if (result.status === 1) {
    return undefined;
  }
  throw result.error ?? new Error("Could not acquire the Ralph worker lock.");
}

export class Journal {
  constructor(directory) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.uid !== process.getuid()) {
      throw new Error(
        "Ralph needs a private state directory owned by the current user.",
      );
    }
    chmodSync(directory, 0o700);
    this.db = new DatabaseSync(join(directory, "journal.sqlite"));
    this.db.exec("PRAGMA busy_timeout=5000");
    const version = this.db.prepare("PRAGMA user_version").get().user_version;
    if (
      version !== 1 &&
      (version !== 0 ||
        this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get())
    ) {
      this.db.close();
      throw new Error(
        "Unbekanntes Ralph-Journal. Projektstand vor dem Start prüfen.",
      );
    }
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS run (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (operation TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(operation, id));
      CREATE TABLE IF NOT EXISTS chat_receipts (id TEXT PRIMARY KEY, session TEXT NOT NULL, handled INTEGER NOT NULL, action TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, due INTEGER, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deliveries (number INTEGER NOT NULL, cycle INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(number, cycle));
      PRAGMA user_version=1;
      COMMIT;
    `);
  }

  initialize({
    repo,
    checkout,
    target,
    worktree,
    goal,
    armedAt,
    policy,
    recovery = null,
  }) {
    const data = {
      repo,
      checkout,
      target,
      worktree,
      goal: goal ?? null,
      channel: "opencode",
      initial: true,
      ...(armedAt
        ? {
            epicLifecycle: {
              armedAt,
              ...(!recovery?.active ? { setupPending: true } : {}),
              ...(policy ? { policy } : {}),
              started: Boolean(recovery?.active),
              beta: null,
            },
          }
        : {}),
      mode: "running",
      sessionKey: randomUUID(),
      sessionID: null,
      epoch: 0,
      active: recovery?.active ?? null,
      control: null,
      lastDelivery: null,
      error: null,
      failures: 0,
      retryAt: 0,
    };

    this.db
      .prepare("INSERT OR IGNORE INTO run VALUES (1, ?)")
      .run(JSON.stringify(data));

    return this.read();
  }

  read() {
    const row = this.db.prepare("SELECT data FROM run WHERE id=1").get();
    if (!row) {
      throw new Error("Ralph has not been started for this repository.");
    }

    return JSON.parse(row.data);
  }

  edit(change) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const run = this.read();
      const result = change(run);
      this.db
        .prepare("UPDATE run SET data=? WHERE id=1")
        .run(JSON.stringify(run));
      this.db.exec("COMMIT");

      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  completed() {
    return this.db.prepare("SELECT number, cycle FROM deliveries").all();
  }

  delivered(run, record) {
    this.db
      .prepare("INSERT INTO deliveries VALUES (?, ?, ?)")
      .run(record.item.number, record.item.cycle ?? 0, JSON.stringify(record));
    run.lastDelivery = record;
    run.active = null;
  }

  saveNotice(notice, due) {
    this.db
      .prepare(
        "INSERT INTO notices(id,due,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET due=excluded.due,data=excluded.data",
      )
      .run(notice.messageKey, due, JSON.stringify(notice));
  }

  queuedNoticeKeys() {
    return this.db
      .prepare(
        "SELECT json_extract(data,'$.key') AS key FROM notices WHERE due IS NOT NULL",
      )
      .all()
      .map((row) => row.key);
  }

  dueNotice(now) {
    const row = this.db
      .prepare(
        "SELECT data FROM notices WHERE due <= ? ORDER BY due,id LIMIT 1",
      )
      .get(now);

    return row ? JSON.parse(row.data) : null;
  }

  close() {
    this.db.close();
  }
}

export function control(journal, command) {
  return journal.edit((run) => applyControl(run, command));
}

export function applyControl(run, command) {
  const mode = { pause: "paused", stop: "stopped", resume: "running" }[command];
  if (!mode) throw new Error("Unbekannte Ralph-Steuerung.");
  if (run.mode !== mode && !(command === "resume" && run.mode === "resuming")) {
    run.mode =
      mode === "running" && (run.stopProof || run.control?.command === "stop")
        ? "resuming"
        : mode;
    run.epoch++;
    // An OpenCode form can outlive a worker or pause. A later resume must
    // not turn a delayed reply into an approval for the new running period.
    // Keep decisions that have already been applied.
    if (mode !== "running") {
      // Reissue an interrupted first prompt or an interpretation of this
      // exact reply. A waiting card alone needs no new interpretation.
      // Keep the old inbox ID for abort and rotate the key afterwards.
      const a = run.active;
      if (
        a?.phase === "closed-pr" &&
        a.queuedDecision &&
        !a.recheck &&
        (!a.question ||
          (a.question.answer &&
            a.queuedDecision === decisionKey(a, run.decisionBarrier)))
      )
        a.recheck = randomUUID();
      run.decisionBarrier = run.epoch;
    }
    run.error = null;
    run.failures = 0;
    run.retryAt = 0;
    if (mode === "stopped" && run.sessionID) {
      if (run.control?.command !== "stop") {
        run.control = {
          command: "stop",
          sessionID: run.sessionID,
          id: randomUUID(),
        };
      }
    } else if (mode === "running" && run.stopProof && !run.control) {
      run.control = {
        command: "resume",
        sessionID: run.sessionID,
        id: randomUUID(),
      };
    } else if (run.control?.command === "resume" && mode !== "running") {
      run.control = null;
    }
  }
}

export function view(run) {
  const { active, sessionKey, chatCursor, epicLifecycle, stopProof, ...rest } =
    run;

  void stopProof;
  void sessionKey;
  void chatCursor;

  return {
    ...rest,
    ...(epicLifecycle
      ? {
          epicLifecycle: {
            started: epicLifecycle.started,
            ...(epicLifecycle.closedPulls?.length && {
              closedPulls: epicLifecycle.closedPulls.map(
                ({ item, pr, branch, at, action }) => ({
                  number: item.number,
                  kind: item.kind,
                  cycle: item.cycle,
                  pr,
                  branch,
                  at,
                  action,
                }),
              ),
            }),
            ...(epicLifecycle.policy
              ? {
                  merge: epicLifecycle.policy.merge,
                  feedback: epicLifecycle.policy.feedback,
                  targets: epicLifecycle.policy.targets,
                  settings: epicLifecycle.settings?.sha,
                  pendingSettings: epicLifecycle.pendingSettings?.sha,
                  holds: epicLifecycle.holds,
                  workflows: epicLifecycle.workflows,
                }
              : {}),
            ...(epicLifecycle.setupPending ? { setupPending: true } : {}),
            ...(epicLifecycle.setupReady
              ? {
                  nextEpic: epicLifecycle.setupReady.number,
                  setupSha: epicLifecycle.setupReady.sha,
                  ...(!epicLifecycle.started ? { start: "npm run ralph" } : {}),
                }
              : {}),
            beta: epicLifecycle.beta && {
              issue: epicLifecycle.beta.issue,
              build: epicLifecycle.beta.build,
              sha: epicLifecycle.beta.sha,
              phase: epicLifecycle.beta.phase,
              feedback: epicLifecycle.beta.feedback.length,
              approvalPending: Boolean(epicLifecycle.beta.approvalId),
              clarification: Boolean(epicLifecycle.beta.clarification),
              pendingFollowup: epicLifecycle.beta.pendingFollowup,
            },
          },
        }
      : {}),
    active: active
      ? {
          item: active.item,
          phase: active.phase,
          ...(epicLifecycle && { branch: epicBranch(active.item) }),
          ...(active.phase === "closed-pr" && closedCommands(run)),
          ...(active.pr ? { pr: active.pr } : {}),
          nativePause: active.nativePause,
          repair: active.repair,
          sessionID: active.sessionID,
          question: active.question && {
            reference: active.question.reference,
            requestId: active.question.requestId,
            message: active.question.message,
            since: active.question.since,
            answered: Boolean(active.question.answer),
          },
          operation: active.operation,
          progress: active.progress,
          sha: active.completion?.sha,
          ...(active.testResponse && {
            feedback: active.testResponse.feedback.length,
            approvalPending: Boolean(active.testResponse.approvalId),
          }),
          delivery: active.deployment,
          acceptance: active.acceptance,
          ...(active.diagnosis
            ? {
                diagnosis: active.diagnosis.blocked ?? active.diagnosis.reason,
              }
            : {}),
          ...(active.correction ? { correction: active.correction } : {}),
        }
      : null,
  };
}

function reviewEvidence(values = []) {
  return values.map((value) => {
    const match = /^([1-9]\d*):([a-f0-9]+)$/.exec(value);

    if (!match || !isOid(match[2]) || !Number.isSafeInteger(Number(match[1]))) {
      throw new Error("Supply --review <PR>:<full-head-sha>.");
    }

    return { number: Number(match[1]), head: match[2] };
  });
}

export function recordClassicDispatch(active, now) {
  delete active.recoveryProgress;
  delete active.dispatch.recovery;
  if (active.phase === "dispatch") {
    active.phase = active.repair ? "repair" : "working";
  }
  active.nativePause = null;
  active.nextNudge = now + 60000;
}

// A worker can lose its acknowledgement while the orchestrator is already
// reporting. A reservation and the operation shown by status prove no delivery.
async function receiveRetry(journal, input, run, sessions) {
  const api = await sessions();
  const accepted = await api.promptAccepted({
    directory: run.worktree,
    sessionID: run.sessionID,
    key: run.active.dispatch.key,
    text: run.active.dispatch.text,
  });
  if (!accepted)
    throw new Error("OpenCode hat den Neuanfang noch nicht angenommen.");
  return recordReceipt(journal, input, run);
}

export function receive(journal, input, sessions) {
  const run = journal.read();
  const a = run.active;
  if (
    a?.freshStart &&
    a.operation === input.operation &&
    a.sessionID === input.session
  ) {
    if (
      !sessions ||
      run.mode !== "running" ||
      run.control ||
      run.sessionID !== a.sessionID ||
      a.phase !== "dispatch" ||
      !a.checkoutPrepared ||
      !a.dispatch
    )
      throw new Error("Zustellung des Neuanfangs an OpenCode abwarten.");
    return receiveRetry(journal, input, run, sessions);
  }
  return recordReceipt(journal, input);
}

function sameHandoff(run, admitted) {
  if (
    !admitted ||
    run.epoch !== admitted.epoch ||
    run.mode !== admitted.mode ||
    run.control ||
    run.sessionID !== admitted.sessionID ||
    run.sessionKey !== admitted.sessionKey ||
    run.checkout !== admitted.checkout ||
    run.worktree !== admitted.worktree
  )
    return false;
  const a = run.active;
  if (a.freshStart) return isDeepStrictEqual(a, admitted.active);
  // The foreground worker may have recorded the very same delivery while
  // the orchestrator was checking it. Its receipt remains valid.
  return (
    a.phase === "working" &&
    a.checkoutPrepared &&
    isDeepStrictEqual(a.item, admitted.active.item) &&
    isDeepStrictEqual(a.dispatch, admitted.active.dispatch)
  );
}

function recordReceipt(journal, input, admitted) {
  const { action, operation, session, receipt, message, request } = input;
  if (
    !operation ||
    !session ||
    !receipt ||
    receipt.length > 200 ||
    (message?.length ?? 0) > (action === "wait" ? 3000 : 12000) ||
    (request !== undefined && !/^[a-zA-Z0-9._:-]{1,200}$/.test(request))
  ) {
    throw new Error(
      "Supply the assigned operation, session and a stable receipt.",
    );
  }
  if (
    !["claim", "wait", "progress", "report"].includes(action) ||
    (action !== "claim" && !message?.trim())
  ) {
    throw new Error("A wait, progress or report receipt requires --message.");
  }
  const choices = input.choice ?? [];
  if (
    !Array.isArray(choices) ||
    choices.length > 8 ||
    new Set(choices).size !== choices.length ||
    choices.some(
      (entry) =>
        typeof entry !== "string" || !entry.trim() || entry.length > 120,
    ) ||
    (choices.length && action !== "wait")
  )
    throw new Error("Bis zu acht eindeutige Auswahltexte für wait angeben.");
  const reviews = reviewEvidence(input.review);
  const body = JSON.stringify([
    reviews,
    session,
    action,
    message ?? null,
    request ?? null,
    ...(choices.length ? [choices] : []),
  ]);

  return journal.edit((run) => {
    const existing = journal.db
      .prepare("SELECT body,result FROM receipts WHERE operation=? AND id=?")
      .get(operation, receipt);

    if (existing) {
      if (existing.body !== body) {
        throw new Error("This receipt already records a different report.");
      }

      return { ...JSON.parse(existing.result), duplicate: true };
    }
    const a = run.active;
    if (
      run.mode === "stopped" ||
      a?.operation !== operation ||
      a.sessionID !== session ||
      !["dispatch", "working", "waiting", "repair"].includes(a.phase)
    ) {
      throw new Error(
        "Report does not match the current active session and operation.",
      );
    }
    if (
      a.phase === "waiting" &&
      action !== "claim" &&
      (request ?? null) !== (a.question.requestId ?? null)
    ) {
      throw new Error("Supply the original question identifier.");
    }
    if (a.phase !== "waiting" && request && action !== "wait") {
      throw new Error("Diese Rückfrage ist nicht mehr offen.");
    }
    // Verify the exact assignment under the write lock after the OpenCode read.
    if ((admitted || a.freshStart) && !sameHandoff(run, admitted))
      throw new Error("Übergabe des Neuanfangs erneut prüfen.");
    if (
      a.phase === "dispatch" &&
      (run.epicLifecycle?.setupReady || a.freshStart)
    ) {
      recordEpicDispatch(run, Date.now());
      run.error = null;
      run.failures = 0;
      run.retryAt = 0;
    }
    // A claim or a work receipt proves admission. A wait can arrive before
    // submission, so keep its key for a read-only check by the worker.
    if (
      !run.epicLifecycle &&
      a.dispatch?.recovery &&
      (action === "claim" ||
        action === "report" ||
        (a.phase === "dispatch" && action === "progress"))
    ) {
      recordClassicDispatch(a, Date.now());
      run.error = null;
      run.failures = 0;
      run.retryAt = 0;
    }
    if (action === "wait" && a.phase !== "waiting") {
      const reference = randomUUID();
      a.question = {
        reference,
        requestId: request ?? reference,
        choices,
        message,
        since: Date.now(),
      };
      a.phase = "waiting";
    }
    if (action === "progress" || action === "report") {
      // The replacement chat has only seen the question. Keep the work
      // evidence separate from the answer until its assignment is delivered.
      if (
        !run.epicLifecycle &&
        a.phase === "waiting" &&
        (a.dispatch === null || a.dispatch?.recovery)
      ) {
        a.recoveryProgress ??= a.progress?.slice(0, 2000) ?? "";
      }
      a.progress = message;
      if (a.reviewTask) a.reviewTask.responded = true;
      if (reviews.length) {
        a.reviews ??= {};
        for (const review of reviews) {
          a.reviews[review.number] = review;
        }
      }
      if (a.phase === "waiting") {
        const q = a.question;
        if (q.requestId && !q.answer && !q.replyID && !q.lastFeedback) {
          throw new Error(
            "Eine zugeordnete Antwort auf die offene Frage fehlt.",
          );
        }
        run.lastDecision = {
          reference: q.reference,
          answerID: q.answer?.id ?? q.replyID ?? q.lastFeedback,
          operation,
          session,
          receipt,
          at: Date.now(),
        };
      }
      a.phase =
        action === "report" && !run.epicLifecycle
          ? "verify"
          : a.repair
            ? "repair"
            : "working";
      a.question = null;
    }
    const result = {
      duplicate: false,
      phase: a.phase,
      reference: a.question?.reference,
      request: a.question?.requestId,
    };

    journal.db
      .prepare("INSERT INTO receipts VALUES (?,?,?,?)")
      .run(operation, receipt, body, JSON.stringify(result));

    return result;
  });
}
