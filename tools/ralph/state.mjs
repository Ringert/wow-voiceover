import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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

function migrate(db) {
  if (db.prepare("PRAGMA user_version").get().user_version === 1) {
    return;
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version > 1) {
      throw new Error("Update Ralph to read this journal version.");
    }
    if (version === 0) {
      const has = (table, column) =>
        db
          .prepare("SELECT 1 FROM pragma_table_info(?) WHERE name=?")
          .get(table, column);

      if (!has("receipts", "result")) {
        db.exec(
          "ALTER TABLE receipts ADD COLUMN result TEXT NOT NULL DEFAULT '{}'",
        );
      }
      const receipts = db
        .prepare("SELECT operation,id,body FROM receipts")
        .all();

      for (const row of receipts) {
        const body = JSON.parse(row.body);
        if (!Array.isArray(body[0])) {
          db.prepare(
            "UPDATE receipts SET body=? WHERE operation=? AND id=?",
          ).run(JSON.stringify([[], ...body]), row.operation, row.id);
        }
      }
      if (has("deliveries", "issue")) {
        db.exec(
          "ALTER TABLE deliveries RENAME TO deliveries_v0; CREATE TABLE deliveries(number INTEGER NOT NULL,cycle INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(number,cycle)); INSERT INTO deliveries SELECT issue,coalesce(json_extract(data,'$.item.cycle'),0),data FROM deliveries_v0; DROP TABLE deliveries_v0",
        );
      }
      const record = db.prepare("SELECT data FROM run WHERE id=1").get();
      if (record) {
        const run = JSON.parse(record.data);
        run.sessionKey ??= randomUUID();
        run.signalSetupKey ??= randomUUID();
        run.signalRequested ??= Boolean(run.signal);
        if (run.active?.phase === "notify") {
          const { delivery, notice } = run.active;
          const messageKey =
            notice.text.match(/messageKey ([a-zA-Z0-9._:-]+)\. /)?.[1] ??
            "ralph-" +
              delivery.item.number +
              "-" +
              delivery.completion.sha +
              "-delivery";

          db.prepare("INSERT OR IGNORE INTO notices VALUES (?,?,?)").run(
            messageKey,
            0,
            JSON.stringify({
              ...notice,
              messageKey,
              sessionID: run.sessionID,
              attempt: 0,
            }),
          );
          db.prepare("INSERT OR IGNORE INTO deliveries VALUES (?,?,?)").run(
            delivery.item.number,
            delivery.item.cycle ?? 0,
            JSON.stringify(delivery),
          );
          run.lastDelivery = delivery;
          run.pendingNotifications = (run.pendingNotifications ?? 0) + 1;
          run.active = null;
        }
        db.prepare("UPDATE run SET data=? WHERE id=1").run(JSON.stringify(run));
      }
      db.exec("PRAGMA user_version=1");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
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
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS run (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (operation TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(operation, id));
      CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, due INTEGER, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deliveries (number INTEGER NOT NULL, cycle INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(number, cycle));
    `);
    migrate(this.db);
  }

  initialize({
    repo,
    checkout,
    target,
    worktree,
    goal,
    signal,
    armedAt,
    setup = false,
    policy,
    recovery = null,
  }) {
    const data = {
      repo,
      checkout,
      target,
      worktree,
      goal: goal ?? null,
      signal: signal === true,
      initial: true,
      ...(armedAt
        ? {
            epicLifecycle: {
              armedAt,
              ...(setup ? { setupPending: true } : {}),
              ...(policy ? { policy, profile: recovery?.profile } : {}),
              started: Boolean(recovery?.active),
              signalCursor: 0,
              beta: null,
            },
          }
        : {}),
      mode: "running",
      sessionKey: randomUUID(),
      signalSetupKey: randomUUID(),
      sessionID: null,
      epoch: 0,
      active: recovery?.active ?? null,
      ...(recovery?.checkoutMove
        ? { checkoutMove: recovery.checkoutMove }
        : {}),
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
  const mode = { pause: "paused", stop: "stopped", resume: "running" }[command];

  return journal.edit((run) => {
    if (
      run.mode !== mode &&
      !(command === "resume" && run.mode === "resuming")
    ) {
      run.mode =
        mode === "running" && (run.stopProof || run.control?.command === "stop")
          ? "resuming"
          : mode;
      run.epoch++;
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
  });
}

export function view(run) {
  const {
    active,
    sessionKey,
    signalSetupKey,
    signalSetupText,
    epicLifecycle,
    stopProof,
    ...rest
  } = run;

  void stopProof;
  void sessionKey;
  void signalSetupKey;
  void signalSetupText;

  return {
    ...rest,
    ...(epicLifecycle
      ? {
          epicLifecycle: {
            started: epicLifecycle.started,
            ...(epicLifecycle.policy
              ? {
                  merge: epicLifecycle.policy.merge,
                  feedback: epicLifecycle.policy.feedback,
                }
              : {}),
            ...(epicLifecycle.setupPending ? { setupPending: true } : {}),
            ...(epicLifecycle.setupReady
              ? {
                  nextEpic: epicLifecycle.setupReady.number,
                  setupSha: epicLifecycle.setupReady.sha,
                  ...(epicLifecycle.setupReady.start === "terminal" &&
                  !epicLifecycle.started
                    ? { start: "npm run ralph:run" }
                    : {}),
                }
              : {}),
            beta: epicLifecycle.beta && {
              issue: epicLifecycle.beta.issue,
              build: epicLifecycle.beta.build,
              sha: epicLifecycle.beta.sha,
              phase: epicLifecycle.beta.phase,
              feedback: epicLifecycle.beta.feedback.length,
              pendingFollowup: epicLifecycle.beta.pendingFollowup,
            },
          },
        }
      : {}),
    signalReady: run.signalReady === true && run.signalBinding === "bound",
    active: active
      ? {
          item: active.item,
          phase: active.phase,
          ...(active.pr ? { pr: active.pr } : {}),
          nativePause: active.nativePause,
          repair: active.repair,
          sessionID: active.sessionID,
          question: active.question,
          progress: active.progress,
          sha: active.completion?.sha,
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
    const match = /^([1-9]\d*):([a-f0-9]{40}):(ses_[A-Za-z0-9_-]{1,150})$/.exec(
      value,
    );

    if (!match || !Number.isSafeInteger(Number(match[1]))) {
      throw new Error("Supply --review <PR>:<40-hex-head>:<reviewer-session>.");
    }

    return { number: Number(match[1]), head: match[2], sessionID: match[3] };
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

export function receive(journal, input) {
  const { action, operation, session, receipt, message, request } = input;
  if (
    !operation ||
    !session ||
    !receipt ||
    receipt.length > 200 ||
    (message?.length ?? 0) > 12000 ||
    (request?.length ?? 0) > 300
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
  const reviews = reviewEvidence(input.review);
  const body = JSON.stringify([
    reviews,
    session,
    action,
    message ?? null,
    request ?? null,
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
    // A report from this session and operation can precede the queue receipt
    // or outlive a lost one. Record the handoff before applying progress or wait.
    if (a.phase === "dispatch" && run.epicLifecycle?.setupReady) {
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
      a.question = {
        reference: randomUUID(),
        requestId: request ?? null,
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
      if (a.reviewTask) {
        a.reviewTask.responded = true;
      }
      if (reviews.length) {
        a.reviews ??= {};
        for (const review of reviews) {
          a.reviews[review.number] = review;
        }
      }
      // For Signal the bridge decides when the original question has been
      // resolved. A candidate or a status report cannot bypass its decision.
      if (a.phase === "waiting" && a.question.requestId) {
        a.question.followup = action;
      } else {
        a.phase =
          action === "report" ? "verify" : a.repair ? "repair" : "working";
        a.question = null;
      }
    }
    const result = {
      duplicate: false,
      phase: a.phase,
      reference: a.question?.reference,
    };

    journal.db
      .prepare("INSERT INTO receipts VALUES (?,?,?,?)")
      .run(operation, receipt, body, JSON.stringify(result));

    return result;
  });
}
