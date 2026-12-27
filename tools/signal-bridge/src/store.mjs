import { reservedLifecycleCommand } from "./lifecycle-command.mjs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { paragraphs, shortLabel } from "./messages.mjs";
import {
  aci,
  checkoutPath,
  githubUrl,
  identifier,
  requireValue,
  text,
} from "./contracts.mjs";

const QUESTION_REMINDER_INTERVAL = 10 * 60 * 60 * 1000;

const parse = (row) =>
  row ? { ...row, ...(row.data ? JSON.parse(row.data) : {}) } : null;

export class Store {
  constructor(filename, { now = Date.now } = {}) {
    this.now = now;
    this.db = new DatabaseSync(filename, { timeout: 1000 });
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF; PRAGMA synchronous=FULL; BEGIN IMMEDIATE;",
    );
    const version = this.db.prepare("PRAGMA user_version").get().user_version;
    if (version > 9) {
      this.db.close();
      throw new Error("unsupported_store_version");
    }
    if (version === 1) {
      this.db.exec(
        "ALTER TABLE outbox RENAME TO outbox_v1; DROP INDEX IF EXISTS sent_identity;",
      );
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtimes(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bindings(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), runtime_id TEXT NOT NULL REFERENCES runtimes(id), thread_id TEXT NOT NULL, goal TEXT NOT NULL, cwd TEXT NOT NULL, active INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS live_thread ON bindings(runtime_id,thread_id) WHERE active=1;
      CREATE TABLE IF NOT EXISTS ralph_bindings(binding_id TEXT PRIMARY KEY REFERENCES bindings(id));
      CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, binding_id TEXT NOT NULL REFERENCES bindings(id), identity TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('open','answered','received','continued','cancelled')), data TEXT NOT NULL, answer TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, binding_id TEXT NOT NULL REFERENCES bindings(id), request_id TEXT REFERENCES requests(id), identity TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('pending','sending','sent','uncertain','failed','cancelled')), data TEXT NOT NULL, timestamp TEXT, author TEXT, created_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS sent_identity ON outbox(json_extract(data,'$.account'),json_extract(data,'$.groupId'),timestamp,author) WHERE timestamp IS NOT NULL;
      CREATE TABLE IF NOT EXISTS replies(identity TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id));
      CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE REFERENCES requests(id), state TEXT NOT NULL CHECK(state IN ('pending','submitting','queued','uncertain','cancelled')), queue_id TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, entity_id TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS setup_operations(id TEXT PRIMARY KEY, state TEXT NOT NULL, data TEXT NOT NULL);
      PRAGMA user_version=3;`);
    if (version === 1) {
      this.db.exec(
        "INSERT INTO outbox SELECT * FROM outbox_v1; DROP TABLE outbox_v1;",
      );
    }
    if (version < 3) {
      this.db
        .exec(`CREATE TABLE requests_v3(id TEXT PRIMARY KEY, binding_id TEXT NOT NULL REFERENCES bindings(id), identity TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('open','answered','received','continued','cancelled','resolved_in_chat')), data TEXT NOT NULL, answer TEXT, created_at INTEGER NOT NULL);
      INSERT INTO requests_v3 SELECT * FROM requests; DROP TABLE requests; ALTER TABLE requests_v3 RENAME TO requests;`);
    }
    if (version < 4) {
      this.db.exec(`ALTER TABLE attempts RENAME TO attempts_old;
        CREATE TABLE attempts(id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), state TEXT NOT NULL CHECK(state IN ('pending','submitting','queued','uncertain','cancelled')), queue_id TEXT, created_at INTEGER NOT NULL);
        INSERT INTO attempts SELECT * FROM attempts_old; DROP TABLE attempts_old;`);
    }
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS candidates(sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL REFERENCES requests(id), identity TEXT NOT NULL UNIQUE, text TEXT NOT NULL, timestamp INTEGER NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS assessments(identity TEXT PRIMARY KEY, request_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS candidate_reads(id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), version INTEGER NOT NULL, after_sequence INTEGER NOT NULL, question_position INTEGER NOT NULL, complete INTEGER NOT NULL);
      PRAGMA user_version=4;`);
    if (version < 4) {
      for (const row of this.all(
        "SELECT * FROM requests WHERE state='answered'",
      )) {
        this.run(
          "INSERT INTO candidates(id,request_id,identity,text,timestamp) VALUES(?,?,?,?,?)",
          randomUUID(),
          row.id,
          `legacy:${row.id}`,
          row.answer,
          row.created_at,
        );
        this.run(
          "UPDATE requests SET state='open',answer=NULL WHERE id=?",
          row.id,
        );
      }
    }
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS inbound(id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL, data TEXT NOT NULL, request_id TEXT, reason TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS message_claims(identity TEXT PRIMARY KEY, candidate_id TEXT NOT NULL UNIQUE, binding_id TEXT NOT NULL, evidence TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reminders(request_id TEXT PRIMARY KEY, next_at INTEGER NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS queue_guards(binding_id TEXT PRIMARY KEY, stopped INTEGER NOT NULL DEFAULT 0);
      PRAGMA user_version=5;`);
    if (version < 5) {
      for (const row of this.all(
        "SELECT a.data,r.binding_id FROM assessments a JOIN requests r ON r.id=a.request_id WHERE json_extract(a.data,'$.phase')='accepted'",
      )) {
        const assessment = JSON.parse(row.data);
        for (const candidateId of assessment.candidateIds) {
          const candidate = this.get(
            "SELECT identity FROM candidates WHERE id=?",
            candidateId,
          );

          if (candidate) {
            this.run(
              "INSERT OR IGNORE INTO message_claims VALUES(?,?,?,?)",
              candidate.identity,
              candidateId,
              row.binding_id,
              assessment.evidence,
            );
          }
        }
      }
    }
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS queue_cursors(binding_id TEXT PRIMARY KEY, path TEXT NOT NULL, file_id TEXT NOT NULL, offset INTEGER NOT NULL,resume_offset INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS monitor_goal_states(binding_id TEXT PRIMARY KEY,status TEXT NOT NULL,revision INTEGER NOT NULL,goal_id TEXT);
      CREATE TABLE IF NOT EXISTS opencode_monitor_health(binding_id TEXT PRIMARY KEY,started_at INTEGER NOT NULL,identity TEXT UNIQUE NOT NULL);`);
    const queueColumns = this.all("PRAGMA table_info(queue_cursors)");
    if (!queueColumns.some((column) => column.name === "resume_offset")) {
      this.db.exec(
        "ALTER TABLE queue_cursors ADD COLUMN resume_offset INTEGER NOT NULL DEFAULT 0",
      );
    }
    const goalColumns = this.all("PRAGMA table_info(monitor_goal_states)");
    if (!goalColumns.some((column) => column.name === "goal_id")) {
      this.db.exec("ALTER TABLE monitor_goal_states ADD COLUMN goal_id TEXT");
    }
    if (version < 7) {
      // Keep the account, project registry and delivery evidence. A retired chat cannot be resumed by another client.
      for (const row of this.all(
        "SELECT b.id FROM bindings b JOIN runtimes r ON b.runtime_id=r.id WHERE b.active=1 AND json_extract(r.data,'$.kind') <> 'opencode'",
      )) {
        this.cancelBinding(row.id);
      }
    }
    if (version < 8) {
      // Retire only old, never-sent health warnings. Other incidents and delivery receipts stay intact.
      this.run(
        "UPDATE outbox SET state='cancelled' WHERE state='pending' AND identity LIKE 'incident:%' AND json_extract(data,'$.message')=?",
        "Die Signal-Bridge kann die zugehörige OpenCode-Sitzung zurzeit nicht prüfen.",
      );
      this.db.exec("DROP TABLE IF EXISTS opencode_monitor_failures");
    }
    // Keep queued images outside the JSON read by routing, reminders and Ralph.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS outbox_screenshots(
        outbox_id TEXT NOT NULL REFERENCES outbox(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, png BLOB NOT NULL,
        PRIMARY KEY(outbox_id, position)
      );
      CREATE TRIGGER IF NOT EXISTS release_screenshots AFTER UPDATE OF state ON outbox
        WHEN NEW.state IN ('sent','cancelled','uncertain')
        BEGIN DELETE FROM outbox_screenshots WHERE outbox_id=NEW.id; END;
      CREATE TRIGGER IF NOT EXISTS release_request_screenshots AFTER UPDATE OF state ON requests
        WHEN OLD.state='open' AND NEW.state<>'open'
        BEGIN DELETE FROM outbox_screenshots WHERE outbox_id IN (
          SELECT id FROM outbox WHERE request_id=NEW.id
        ); END;
      CREATE TRIGGER IF NOT EXISTS release_binding_screenshots AFTER UPDATE OF active ON bindings
        WHEN NEW.active=0
        BEGIN DELETE FROM outbox_screenshots WHERE outbox_id IN (
          SELECT id FROM outbox WHERE binding_id=NEW.id
        ); END;
      PRAGMA user_version=9;`);
    this.restoreReminderDeadlines();
    this.db.exec("COMMIT; PRAGMA foreign_keys=ON;");
  }

  close() {
    this.db.close();
  }

  get(sql, ...params) {
    return this.db.prepare(sql).get(...params);
  }

  all(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  run(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }

  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");

      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  audit(kind, entityId) {
    this.run(
      "INSERT INTO audit(kind,entity_id,created_at) VALUES(?,?,?)",
      kind,
      entityId,
      this.now(),
    );
  }

  registerProject(project) {
    const { projectId, name, account, groupId, allowedSenderAci, checkouts } =
      project;

    identifier(projectId);
    text(name, 200);
    text(account, 200);
    text(groupId, 500);
    aci(allowedSenderAci);
    requireValue(
      Array.isArray(checkouts) &&
        checkouts.length > 0 &&
        checkouts.length <= 100,
    );
    const normalized = checkouts.map((entry) => {
      identifier(entry.hostId);
      requireValue(["win32", "linux", "darwin"].includes(entry.platform));

      return {
        hostId: entry.hostId,
        platform: entry.platform,
        cwd: checkoutPath(entry.cwd, entry.platform),
        remote: text(entry.remote, 2000),
      };
    });

    const data = {
      projectId,
      name,
      account,
      groupId,
      allowedSenderAci: aci(allowedSenderAci),
      checkouts: normalized,
    };

    this.transaction(() => {
      requireValue(
        !this.get(
          "SELECT id FROM projects WHERE id<>? AND json_extract(data,'$.groupId')=?",
          projectId,
          groupId,
        ),
        "project_group_collision",
      );
      const prior = this.get("SELECT data FROM projects WHERE id=?", projectId);
      if (prior) {
        const old = JSON.parse(prior.data);
        const changedRecipient = [
          "account",
          "groupId",
          "allowedSenderAci",
        ].some((key) => old[key] !== data[key]);

        for (const binding of this.all(
          "SELECT b.*,r.data AS runtime_data FROM bindings b JOIN runtimes r ON r.id=b.runtime_id WHERE b.project_id=? AND b.active=1",
          projectId,
        )) {
          const runtime = JSON.parse(binding.runtime_data);
          const previousCheckout = old.checkouts.find(
            (c) =>
              c.hostId === runtime.hostId &&
              c.platform === runtime.platform &&
              c.cwd === binding.cwd,
          );

          const retained =
            previousCheckout &&
            normalized.some(
              (c) =>
                c.hostId === previousCheckout.hostId &&
                c.platform === previousCheckout.platform &&
                c.cwd === previousCheckout.cwd &&
                c.remote === previousCheckout.remote,
            );

          if (changedRecipient || !retained) {
            this.cancelBinding(binding.id);
          }
        }
      }
      this.run(
        "INSERT INTO projects VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        projectId,
        JSON.stringify(data),
      );
      this.audit("project_registered", projectId);
    });

    return { projectId };
  }

  // Called only with the daemon's locally verified self-account ACI/PNI pair.
  // Preserve live questions for this specific historical PNI-as-ACI error.
  reconcileSelfIdentity({ account, aci: selfAci, pni }) {
    text(account, 200);
    aci(selfAci);
    if (pni !== null) {
      aci(pni);
    }

    return this.transaction(() => {
      for (const row of this.all(
        "SELECT id,data FROM projects WHERE json_extract(data,'$.account')=?",
        account,
      )) {
        const project = JSON.parse(row.data);
        if (project.allowedSenderAci === selfAci) {
          continue;
        }
        // Other explicitly registered senders are not self-account migrations.
        if (
          pni === null ||
          project.allowedSenderAci !== pni ||
          pni === selfAci
        ) {
          continue;
        }
        this.run(
          "UPDATE projects SET data=? WHERE id=?",
          JSON.stringify({ ...project, allowedSenderAci: selfAci }),
          row.id,
        );
        this.audit("self_identity_corrected", row.id);
      }
      if (pni !== null && pni !== selfAci) {
        this.run(
          "UPDATE outbox SET author=? WHERE author=? AND json_extract(data,'$.account')=?",
          selfAci,
          pni,
          account,
        );
      }
    });
  }

  registerRuntime(runtime) {
    const { runtimeId, hostId, kind, platform, cwd, exe, pid, startedAt } =
      runtime;

    identifier(runtimeId);
    identifier(hostId);
    requireValue(kind === "opencode");
    requireValue(["win32", "linux", "darwin"].includes(platform));
    checkoutPath(cwd, platform);
    checkoutPath(exe, platform);
    requireValue(Number.isSafeInteger(pid) && pid > 0);
    text(startedAt, 100);
    const data = {
      runtimeId,
      hostId,
      kind,
      platform,
      cwd,
      exe,
      pid,
      startedAt,
    };

    this.transaction(() => {
      const prior = this.get("SELECT data FROM runtimes WHERE id=?", runtimeId);
      if (prior && prior.data !== JSON.stringify(data)) {
        this.cancelBindings("runtime_id", runtimeId);
      }
      this.run(
        "INSERT INTO runtimes VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        runtimeId,
        JSON.stringify(data),
      );
      this.audit("runtime_registered", runtimeId);
    });

    return { runtimeId };
  }

  cancelBindings(column, value) {
    requireValue(["project_id", "runtime_id"].includes(column));
    for (const binding of this.all(
      `SELECT id FROM bindings WHERE ${column}=? AND active=1`,
      value,
    )) {
      this.cancelBinding(binding.id);
    }
  }

  clearMonitorHealth(bindingId) {
    this.run(
      "UPDATE outbox SET state='cancelled' WHERE state='pending' AND identity=(SELECT identity FROM opencode_monitor_health WHERE binding_id=?)",
      bindingId,
    );
    this.run(
      "DELETE FROM opencode_monitor_health WHERE binding_id=?",
      bindingId,
    );
  }

  cancelBinding(id, { preserveStop = false } = {}) {
    this.clearMonitorHealth(id);
    this.run("UPDATE bindings SET active=0 WHERE id=?", id);
    this.run(
      "UPDATE requests SET state='cancelled' WHERE binding_id=? AND state IN ('open','answered','received')",
      id,
    );
    this.run(
      "UPDATE outbox SET state='cancelled' WHERE binding_id=? AND state='pending' AND (?=0 OR identity NOT LIKE 'goal-stop:%')",
      id,
      preserveStop ? 1 : 0,
    );
    this.run(
      "UPDATE attempts SET state='cancelled' WHERE state='pending' AND request_id IN (SELECT id FROM requests WHERE binding_id=?)",
      id,
    );
  }

  // Caller must obtain these fields from the registered original runtime, not from chat arguments alone.
  bindThread({
    projectId,
    runtimeId,
    threadId,
    cwd,
    remote,
    goalFingerprint,
    ralph = false,
    previousRalph = null,
    verifyRalphMove,
  }) {
    identifier(threadId);
    requireValue(/^[a-f0-9]{64}$/.test(goalFingerprint));

    return this.transaction(() => {
      const project = parse(
        this.get("SELECT * FROM projects WHERE id=?", identifier(projectId)),
      );

      const runtime = parse(
        this.get("SELECT * FROM runtimes WHERE id=?", identifier(runtimeId)),
      );

      requireValue(project && runtime, "unregistered_target");
      const normalized = checkoutPath(cwd, runtime.platform);
      requireValue(
        project.checkouts.some(
          (p) =>
            p.hostId === runtime.hostId &&
            p.platform === runtime.platform &&
            p.cwd === normalized &&
            p.remote === remote,
        ),
        "checkout_mismatch",
      );
      const previous = this.all(
        "SELECT b.*,r.data AS runtime_data FROM bindings b JOIN runtimes r ON r.id=b.runtime_id WHERE b.thread_id=? AND b.active=1",
        threadId,
      ).find((b) => {
        const old = JSON.parse(b.runtime_data);

        return (
          old.hostId === runtime.hostId &&
          checkoutPath(old.cwd, old.platform) ===
            checkoutPath(runtime.cwd, runtime.platform)
        );
      });

      if (previousRalph) {
        requireValue(
          ralph && verifyRalphMove?.() && previousRalph.sessionID !== threadId,
          "ralph_checkout_move_invalid",
        );
        if (
          previousRalph.recovery &&
          previous?.id === previousRalph.bindingId &&
          previous.project_id === projectId &&
          previous.cwd === normalized &&
          previous.goal === goalFingerprint &&
          this.get(
            "SELECT 1 FROM ralph_bindings WHERE binding_id=?",
            previous.id,
          )
        ) {
          this.run(
            "UPDATE bindings SET runtime_id=? WHERE id=?",
            runtimeId,
            previous.id,
          );

          return { bindingId: previous.id };
        }
        const old = this.get(
          "SELECT b.*,r.data AS runtime_data FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id JOIN runtimes r ON r.id=b.runtime_id WHERE b.id=?",
          identifier(previousRalph.bindingId),
        );

        const oldRuntime = old && JSON.parse(old.runtime_data);
        requireValue(
          old?.project_id === projectId &&
            old.thread_id === previousRalph.sessionID &&
            old.cwd === previousRalph.worktree &&
            oldRuntime.hostId === runtime.hostId &&
            oldRuntime.platform === runtime.platform &&
            project.checkouts.some(
              (entry) =>
                entry.hostId === runtime.hostId &&
                entry.platform === runtime.platform &&
                entry.cwd === old.cwd &&
                entry.remote === remote,
            ),
          "ralph_checkout_move_mismatch",
        );
        if (old.active) {
          requireValue(
            !this.get(
              "SELECT 1 FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id WHERE b.active=1 AND b.project_id=? AND b.id<>?",
              projectId,
              old.id,
            ),
            "ralph_checkout_move_other_binding",
          );
          if (previousRalph.recovery) {
            requireValue(
              !this.get(
                `SELECT 1 WHERE EXISTS(SELECT 1 FROM outbox WHERE binding_id=? AND state='sending')
                OR EXISTS(SELECT 1 FROM attempts a JOIN requests r ON r.id=a.request_id
                          WHERE r.binding_id=? AND a.state='submitting')`,
                old.id,
                old.id,
              ),
              "ralph_checkout_move_pending",
            );
            // Keep the address of previously sent questions stable, even if an
            // answer arrives during recovery. Known queued pointers belonged
            // to the lost session; move only unanswered candidates back to pending.
            this.clearMonitorHealth(old.id);
            this.run(
              "DELETE FROM monitor_goal_states WHERE binding_id=?",
              old.id,
            );
            this.run("DELETE FROM queue_cursors WHERE binding_id=?", old.id);
            // The new chat must read open responses itself before accepting them.
            this.run(
              "DELETE FROM candidate_reads WHERE request_id IN (SELECT id FROM requests WHERE binding_id=? AND state='open')",
              old.id,
            );
            if (
              this.get(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='opencode_monitor_outcomes'",
              )
            ) {
              this.run(
                "DELETE FROM opencode_monitor_outcomes WHERE binding_id=?",
                old.id,
              );
            }
            this.run(
              `UPDATE attempts SET state='pending',queue_id=NULL WHERE state='queued'
                AND request_id IN (SELECT r.id FROM requests r WHERE r.binding_id=? AND r.state='open'
                  AND EXISTS(SELECT 1 FROM candidates c WHERE c.request_id=r.id AND c.reviewed=0))`,
              old.id,
            );
            this.run(
              `UPDATE requests SET identity=json_set(identity,'$[1]',?) WHERE binding_id=?
                AND CASE WHEN json_valid(identity) THEN json_array_length(identity)=3
                    AND json_extract(identity,'$[0]')=? AND json_extract(identity,'$[1]')=? ELSE 0 END`,
              goalFingerprint,
              old.id,
              projectId,
              old.goal,
            );
            this.run(
              `UPDATE outbox SET identity=json_set(identity,'$[2]',?) WHERE binding_id=?
                AND CASE WHEN json_valid(identity) THEN json_array_length(identity)=4
                    AND json_extract(identity,'$[0]')='message' AND json_extract(identity,'$[1]')=?
                    AND json_extract(identity,'$[2]')=? ELSE 0 END`,
              threadId,
              old.id,
              projectId,
              old.thread_id,
            );
            this.run(
              "UPDATE bindings SET runtime_id=?,thread_id=?,cwd=?,goal=? WHERE id=?",
              runtimeId,
              threadId,
              normalized,
              goalFingerprint,
              old.id,
            );
            this.audit("ralph_checkout_recovered", old.id);

            return { bindingId: old.id };
          }
          requireValue(
            !this.get(
              `SELECT 1 WHERE EXISTS(SELECT 1 FROM requests WHERE binding_id=? AND state IN ('open','answered','received'))
              OR EXISTS(SELECT 1 FROM outbox WHERE binding_id=? AND state IN ('pending','sending','uncertain'))`,
              old.id,
              old.id,
            ),
            "ralph_checkout_move_pending",
          );
          this.cancelBinding(old.id);
        } else {
          // A lost response can repeat the identical handoff, never another one.
          requireValue(
            previous?.project_id === projectId &&
              previous.cwd === normalized &&
              previous.goal === goalFingerprint &&
              this.get(
                "SELECT 1 FROM ralph_bindings WHERE binding_id=?",
                previous.id,
              ),
            "ralph_checkout_move_mismatch",
          );
        }
      }

      if (
        previous &&
        previous.project_id === projectId &&
        previous.cwd === normalized &&
        previous.goal === goalFingerprint
      ) {
        this.clearMonitorHealth(previous.id);
        this.run(
          "UPDATE bindings SET runtime_id=? WHERE id=?",
          runtimeId,
          previous.id,
        );

        if (ralph) {
          this.run(
            "INSERT OR IGNORE INTO ralph_bindings VALUES(?)",
            previous.id,
          );
        }

        return { bindingId: previous.id };
      }
      if (previous) {
        this.cancelBinding(previous.id);
      }
      const id = randomUUID();
      this.run(
        "INSERT INTO bindings VALUES(?,?,?,?,?,?,1)",
        id,
        projectId,
        runtimeId,
        threadId,
        goalFingerprint,
        normalized,
      );
      if (ralph) {
        this.run("INSERT INTO ralph_bindings VALUES(?)", id);
      }
      this.audit("thread_bound", id);

      return { bindingId: id };
    });
  }

  binding(id) {
    const binding = this.get(
      "SELECT * FROM bindings WHERE id=? AND active=1",
      identifier(id),
    );

    requireValue(binding, "stale_binding");

    return binding;
  }

  context(bindingId) {
    const binding = this.binding(bindingId);

    return {
      binding,
      project: parse(
        this.get("SELECT * FROM projects WHERE id=?", binding.project_id),
      ),
      runtime: parse(
        this.get("SELECT * FROM runtimes WHERE id=?", binding.runtime_id),
      ),
    };
  }

  // A selection without decoded images only looks up the original receipt.
  enqueue(binding, identity, message, requestId = null, screenshots) {
    const prior = this.get(
      "SELECT id,state,binding_id,data FROM outbox WHERE identity=?",
      identity,
    );

    if (prior) {
      const inactive = !this.get(
        "SELECT id FROM bindings WHERE id=? AND active=1",
        prior.binding_id,
      );

      if (inactive && ["cancelled", "failed"].includes(prior.state)) {
        if (screenshots && !screenshots.images) {
          return null;
        }
        this.run(
          "UPDATE outbox SET identity=? WHERE id=?",
          JSON.stringify(["retired", prior.id, identity]),
          prior.id,
        );
      } else {
        const { screenshotKey, screenshotCount } = JSON.parse(prior.data);
        requireValue(
          screenshotKey === screenshots?.key,
          "screenshot_key_conflict",
        );

        return {
          id: prior.id,
          state: prior.state,
          ...(screenshotCount ? { screenshotCount } : {}),
        };
      }
    }
    if (screenshots && !screenshots.images) {
      return null;
    }
    const project = parse(
      this.get("SELECT * FROM projects WHERE id=?", binding.project_id),
    );

    const id = randomUUID();
    this.run(
      "INSERT INTO outbox VALUES(?,?,?,?,?,?,NULL,NULL,?)",
      id,
      binding.id,
      requestId,
      identity,
      "pending",
      JSON.stringify({
        account: project.account,
        groupId: project.groupId,
        message,
        screenshotKey: screenshots?.key,
        screenshotCount: screenshots?.count,
      }),
      this.now(),
    );
    screenshots?.images.forEach((image, index) =>
      this.run(
        "INSERT INTO outbox_screenshots VALUES(?,?,?)",
        id,
        index,
        image,
      ),
    );
    this.audit("outbox_pending", id);

    return {
      id,
      state: "pending",
      ...(screenshots ? { screenshotCount: screenshots.count } : {}),
    };
  }

  message({ bindingId, messageKey, message, screenshots }) {
    identifier(messageKey);
    text(message);
    const binding = this.binding(bindingId);

    return this.transaction(() =>
      this.enqueue(
        binding,
        JSON.stringify([
          "message",
          binding.project_id,
          binding.thread_id,
          messageKey,
        ]),
        message,
        null,
        screenshots,
      ),
    );
  }

  notify({ bindingId, type, entityId, title, url, goalLabel }) {
    requireValue(
      [
        "goal_started",
        "epic_started",
        "story_started",
        "pr_created",
        "pr_merged",
      ].includes(type),
      "unsupported_event",
    );
    const binding = this.binding(bindingId);
    identifier(entityId);
    text(goalLabel, 500);
    let message;
    if (type === "goal_started") {
      message = paragraphs("Ich starte die Arbeit.", shortLabel(goalLabel));
    } else {
      text(title, 500);
      const link = githubUrl(url);
      requireValue(
        new URL(link).pathname.includes(
          type.startsWith("pr_") ? "/pull/" : "/issues/",
        ),
        "event_url_mismatch",
      );
      message = {
        epic_started: paragraphs("Epic gestartet", shortLabel(title), link),
        story_started: paragraphs("Story gestartet", shortLabel(title), link),
        pr_created: paragraphs("PR erstellt", shortLabel(title), link),
        pr_merged: paragraphs("PR gemergt", shortLabel(title), link),
      }[type];
    }
    const stableEntity = entityId;

    return this.transaction(() =>
      this.enqueue(
        binding,
        JSON.stringify([binding.project_id, binding.goal, type, stableEntity]),
        message,
      ),
    );
  }

  request({
    bindingId,
    blockerKey,
    blocker,
    decision,
    suggestion,
    goalLabel,
    screenshots,
  }) {
    identifier(blockerKey);
    text(blocker);
    text(decision);
    text(suggestion);
    text(goalLabel, 500);

    return this.transaction(() => {
      const { binding } = this.context(bindingId);
      const identity = JSON.stringify([
        binding.project_id,
        binding.goal,
        blockerKey,
      ]);

      const previous = this.get(
        "SELECT id,state,binding_id FROM requests WHERE identity=?",
        identity,
      );

      if (previous) {
        const inactive = !this.get(
          "SELECT id FROM bindings WHERE id=? AND active=1",
          previous.binding_id,
        );

        if (previous.state === "cancelled" || inactive) {
          if (screenshots && !screenshots.images) {
            return null;
          }
          this.run(
            "UPDATE requests SET identity=? WHERE id=?",
            JSON.stringify(["retired", previous.id, identity]),
            previous.id,
          );
        } else {
          const prior = this.get(
            "SELECT json_extract(data,'$.screenshotKey') AS screenshotKey FROM outbox WHERE identity=?",
            `request:${previous.id}`,
          );

          requireValue(
            (prior?.screenshotKey ?? undefined) === screenshots?.key,
            "screenshot_key_conflict",
          );

          return {
            ...this.requestStatus(bindingId, previous.id),
            duplicate: true,
          };
        }
      }

      if (blockerKey.startsWith("grunddesign:")) {
        requireValue(screenshots?.count, "invalid_design_screenshots");
        // Check inside the same transaction as the insert. Reopening setup
        // in a second chat must not start another choice for this project.
        requireValue(
          !this.get(
            `SELECT 1 FROM requests r JOIN bindings b ON b.id=r.binding_id
             WHERE b.project_id=? AND b.active=1 AND r.state IN ('open','received')
               AND json_extract(r.data,'$.blockerKey') GLOB 'grunddesign:*'`,
            binding.project_id,
          ),
          "design_round_pending",
        );
      }

      if (screenshots && !screenshots.images) {
        return null;
      }
      const id = randomUUID();
      const data = { blockerKey, blocker, decision, suggestion, goalLabel };
      this.run(
        "INSERT INTO requests VALUES(?,?,?,?,?,NULL,?)",
        id,
        bindingId,
        identity,
        "open",
        JSON.stringify(data),
        this.now(),
      );
      const context = blocker
        .replace(/^(?:Fachlicher Blocker|Freigabe):\s*/u, "")
        .trim();

      const message = paragraphs(
        blocker.startsWith("Freigabe:") ? "Freigabe benötigt" : "",
        decision,
        context === decision.trim() ? "" : context,
        `Empfehlung: ${suggestion}`,
        "Antworte einfach hier in der Gruppe.",
      );

      this.enqueue(binding, `request:${id}`, message, id, screenshots);
      this.audit("request_opened", id);

      return { ...this.requestStatus(bindingId, id), duplicate: false };
    });
  }

  acceptReply(input) {
    const {
      account,
      groupId,
      senderAci,
      envelopeId,
      timestamp,
      text: answer,
    } = input;

    text(account, 200);
    text(groupId, 500);
    aci(senderAci);
    text(envelopeId, 500);
    text(answer);
    requireValue(
      Number.isSafeInteger(timestamp) && timestamp > 0,
      "invalid_message_timestamp",
    );
    if (
      input.replyToTimestamp !== undefined ||
      input.replyToAuthor !== undefined
    ) {
      text(input.replyToTimestamp, 100);
      aci(input.replyToAuthor);
    }

    return this.transaction(() => {
      const projects = this.all(
        "SELECT * FROM projects WHERE json_extract(data,'$.groupId')=?",
        groupId,
      ).map(parse);

      if (projects.length !== 1) {
        return { accepted: false, reason: "project_group_ambiguous" };
      }
      const project = projects[0];
      if (project.account !== account) {
        return { accepted: false, reason: "unmatched" };
      }
      if (aci(senderAci) !== project.allowedSenderAci) {
        return { accepted: false, reason: "sender" };
      }
      if (
        this.get(
          "SELECT id FROM outbox WHERE timestamp=? AND author=? AND json_extract(data,'$.account')=? AND json_extract(data,'$.groupId')=?",
          String(timestamp),
          aci(senderAci),
          account,
          groupId,
        )
      ) {
        return { accepted: false, reason: "echo" };
      }
      const identity = JSON.stringify([
        account,
        groupId,
        aci(senderAci),
        envelopeId,
      ]);

      const legacy = JSON.stringify([account, aci(senderAci), envelopeId]);
      let duplicate = this.get(
        "SELECT request_id FROM replies WHERE identity IN (?,?)",
        identity,
        legacy,
      );
      const originalId = envelopeId.match(/^([0-9a-f-]{36}):(\d+):(\d+)$/i);
      if (!duplicate && originalId) {
        const historical = `${originalId[1]}:${originalId[2]}:%:${originalId[3]}`;
        duplicate = this.get(
          "SELECT request_id FROM replies WHERE json_extract(identity,'$[0]')=? AND ((json_extract(identity,'$[1]')=? AND json_extract(identity,'$[2]')=? AND json_extract(identity,'$[3]') LIKE ?) OR (json_extract(identity,'$[1]')=? AND json_extract(identity,'$[2]') LIKE ?))",
          account,
          groupId,
          aci(senderAci),
          historical,
          aci(senderAci),
          historical,
        );
      }
      if (
        duplicate ||
        this.get("SELECT id FROM inbound WHERE identity=?", identity)
      ) {
        return {
          accepted: false,
          reason: "duplicate",
          requestId: duplicate?.request_id,
        };
      }
      const id = randomUUID();
      this.run(
        "INSERT INTO inbound VALUES(?,?,?,?,NULL,?)",
        id,
        identity,
        project.id,
        JSON.stringify({ ...input, senderAci: aci(senderAci) }),
        "unassigned",
      );

      return this.routeStored(this.get("SELECT * FROM inbound WHERE id=?", id));
    });
  }

  incomingRequest(binding) {
    const id = randomUUID();
    const data = {
      kind: "incoming",
      blocker: "Initiative oder späte Nachricht des Nutzers.",
      decision:
        "Lies die Nachricht und ordne den Auftrag im ursprünglichen Projektchat ein.",
      suggestion:
        "Bestehende Befugnisse, native Freigaben und bewusste Stopps beachten.",
    };

    this.run(
      "INSERT INTO requests VALUES(?,?,?,?,?,NULL,?)",
      id,
      binding.id,
      `incoming:${id}`,
      "open",
      JSON.stringify(data),
      this.now(),
    );

    return this.get("SELECT * FROM requests WHERE id=?", id);
  }

  routeStored(row, selectedBinding, evidence, selectedRequestId) {
    const input = JSON.parse(row.data);
    const project = parse(
      this.get("SELECT * FROM projects WHERE id=?", row.project_id),
    );

    if (
      !project ||
      project.account !== input.account ||
      project.groupId !== input.groupId ||
      project.allowedSenderAci !== aci(input.senderAci)
    ) {
      this.run(
        "UPDATE inbound SET reason=? WHERE id=?",
        "authorization_changed",
        row.id,
      );

      return { accepted: false, stored: true, reason: "authorization_changed" };
    }
    if (
      this.get(
        "SELECT id FROM outbox WHERE timestamp=? AND author=? AND json_extract(data,'$.account')=? AND json_extract(data,'$.groupId')=?",
        String(input.timestamp),
        aci(input.senderAci),
        input.account,
        input.groupId,
      )
    ) {
      this.run("UPDATE inbound SET reason=? WHERE id=?", "echo", row.id);

      return { accepted: false, stored: true, reason: "echo" };
    }
    // Before a receipt arrives, hold only messages that could be our own
    // echo. The transport sends the stored message text unchanged.
    if (
      this.get(
        `SELECT id FROM outbox
         WHERE state IN ('sending','uncertain')
           AND json_extract(data,'$.account')=?
           AND json_extract(data,'$.groupId')=?
           AND json_extract(data,'$.message')=?`,
        input.account,
        input.groupId,
        input.text,
      )
    ) {
      this.run(
        "UPDATE inbound SET reason=? WHERE id=?",
        "awaiting_transport_receipt",
        row.id,
      );

      return {
        accepted: false,
        stored: true,
        reason: "awaiting_transport_receipt",
      };
    }
    let request;
    let binding;
    let reason;
    if (selectedBinding) {
      binding = this.binding(selectedBinding);
      requireValue(
        binding.project_id === row.project_id,
        "routing_project_mismatch",
      );
      text(evidence, 2000);
      if (selectedRequestId) {
        request = this.ownedRequest(binding.id, selectedRequestId);
        requireValue(
          request.state === "open" && request.kind !== "incoming",
          "routing_question_closed",
        );
      }
    } else if (input.replyToTimestamp !== undefined) {
      const outgoing = this.get(
        "SELECT * FROM outbox WHERE state='sent' AND timestamp=? AND author=? AND json_extract(data,'$.account')=? AND json_extract(data,'$.groupId')=?",
        input.replyToTimestamp,
        aci(input.replyToAuthor),
        input.account,
        input.groupId,
      );

      binding =
        outgoing &&
        this.get(
          "SELECT * FROM bindings WHERE id=? AND project_id=? AND active=1",
          outgoing.binding_id,
          row.project_id,
        );
      if (binding && outgoing.request_id) {
        request = this.get(
          "SELECT * FROM requests WHERE id=?",
          outgoing.request_id,
        );
        if (request && request.state !== "open") {
          this.run(
            "UPDATE inbound SET reason=? WHERE id=?",
            "closed_question",
            row.id,
          );

          return {
            accepted: false,
            stored: true,
            messageHandle: row.id,
            reason: "closed_question",
            targetThreadId: binding.thread_id,
            mayApply: false,
          };
        }
      }
      reason = "unmatched";
    } else if (/^\s*@?ralph(?:[,:!?\s]|$)/iu.test(input.text)) {
      const targets = this.all(
        "SELECT b.* FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id WHERE b.project_id=? AND b.active=1",
        row.project_id,
      );

      if (targets.length === 1) {
        binding = targets[0];
      }
      reason = targets.length > 1 ? "ambiguous_chat" : "unmatched";
    } else {
      const pending = this.all(
        "SELECT r.* FROM requests r JOIN bindings b ON b.id=r.binding_id WHERE b.project_id=? AND b.active=1 AND r.state='open' AND coalesce(json_extract(r.data,'$.kind'),'question')='question'",
        row.project_id,
      );

      if (pending.length === 1) {
        request = pending[0];
        binding = this.binding(request.binding_id);
      } else if (pending.length > 1) {
        reason = "ambiguous_question";
      } else {
        const bindings = this.all(
          `SELECT b.*, rb.binding_id IS NOT NULL AS ralph
           FROM bindings b LEFT JOIN ralph_bindings rb ON rb.binding_id=b.id
           WHERE b.project_id=? AND b.active=1`,
          row.project_id,
        );

        const ralph = bindings.filter((candidate) => candidate.ralph);
        if (ralph.length === 1) {
          binding = ralph[0];
        } else if (bindings.length === 1) {
          binding = bindings[0];
        }
        reason = bindings.length > 1 ? "ambiguous_chat" : "unmatched";
      }
    }
    if (request) {
      const sent = this.get(
        "SELECT timestamp FROM outbox WHERE identity=? AND state='sent'",
        `request:${request.id}`,
      );

      if (
        !sent &&
        this.get(
          "SELECT id FROM outbox WHERE identity=? AND state IN ('sending','uncertain')",
          `request:${request.id}`,
        )
      ) {
        this.run(
          "UPDATE inbound SET reason=? WHERE id=?",
          "awaiting_transport_receipt",
          row.id,
        );

        return {
          accepted: false,
          stored: true,
          reason: "awaiting_transport_receipt",
        };
      }
      if (!sent || input.timestamp <= Number(sent.timestamp)) {
        request = null;
        binding = null;
        reason = "before_question";
      }
    }
    if (!binding) {
      this.run(
        "UPDATE inbound SET reason=? WHERE id=?",
        reason ?? "unassigned",
        row.id,
      );

      return {
        accepted: false,
        stored: true,
        messageHandle: row.id,
        reason: reason ?? "unassigned",
        mayApply: false,
      };
    }
    requireValue(
      !this.get(
        "SELECT identity FROM message_claims WHERE identity=?",
        row.identity,
      ),
      "message_already_claimed",
    );
    // A semantic reroute replaces the unclaimed candidate, never an accepted decision.
    if (selectedBinding) {
      this.run("DELETE FROM candidates WHERE identity=?", row.identity);
      this.run("DELETE FROM replies WHERE identity=?", row.identity);
    }
    request ??= this.incomingRequest(binding);
    const candidateId = randomUUID();
    this.run("INSERT INTO replies VALUES(?,?)", row.identity, request.id);
    this.run(
      "INSERT INTO candidates(id,request_id,identity,text,timestamp) VALUES(?,?,?,?,?)",
      candidateId,
      request.id,
      row.identity,
      input.text,
      input.timestamp,
    );
    this.run(
      "UPDATE inbound SET request_id=?,reason=? WHERE id=?",
      request.id,
      evidence ?? "automatic",
      row.id,
    );
    const lifecycleOwnsMessage =
      !selectedBinding &&
      input.replyToTimestamp === undefined &&
      JSON.parse(request.data).kind === "incoming" &&
      Boolean(
        this.get(
          "SELECT binding_id FROM ralph_bindings WHERE binding_id=?",
          binding.id,
        ),
      ) &&
      reservedLifecycleCommand(binding, input);

    if (!lifecycleOwnsMessage) {
      this.run(
        "INSERT INTO attempts VALUES(?,?,'pending',NULL,?)",
        randomUUID(),
        request.id,
        this.now(),
      );
    }
    this.audit("candidate_received", candidateId);

    return {
      accepted: true,
      stored: true,
      requestId: request.id,
      candidateId,
      mayApply: false,
    };
  }

  routePending(projectId) {
    return this.transaction(() => {
      let routed = 0;
      for (const row of this.all(
        "SELECT * FROM inbound WHERE project_id=? AND request_id IS NULL AND reason NOT IN ('unselected_candidate','ignored_candidate','closed_question','before_question','echo')",
        projectId,
      )) {
        if (this.routeStored(row).accepted) {
          routed++;
        }
      }

      return routed;
    });
  }

  routing(bindingId, cursor) {
    const binding = this.binding(bindingId);
    this.routePending(binding.project_id);
    if (cursor !== undefined) {
      identifier(cursor);
    }
    const rows = this.all(
      "SELECT * FROM inbound WHERE project_id=? AND request_id IS NULL AND reason NOT IN ('echo','authorization_changed','awaiting_transport_receipt') AND id>? ORDER BY id LIMIT 2",
      binding.project_id,
      cursor ?? "",
    );

    return {
      messages: rows.slice(0, 1).map((row) => ({
        messageHandle: row.id,
        text: JSON.parse(row.data).text,
        timestamp: JSON.parse(row.data).timestamp,
        reason: row.reason,
      })),
      nextCursor: rows.length > 1 ? rows[0].id : null,
      chats: this.all(
        "SELECT id,thread_id FROM bindings WHERE project_id=? AND active=1 ORDER BY id LIMIT 10",
        binding.project_id,
      ),
      questions: this.all(
        "SELECT r.id AS requestHandle,b.thread_id AS threadId,json_extract(r.data,'$.decision') AS decision FROM requests r JOIN bindings b ON b.id=r.binding_id WHERE b.project_id=? AND b.active=1 AND r.state='open' AND coalesce(json_extract(r.data,'$.kind'),'question')='question' ORDER BY r.id LIMIT 5",
        binding.project_id,
      ).map((row) => ({
        ...row,
        decision: row.decision.slice(0, 100),
        truncated: row.decision.length > 100,
      })),
      mayApply: false,
    };
  }

  routeMessage({
    bindingId,
    messageHandle,
    targetThreadId,
    targetRequestHandle,
    evidence,
  }) {
    text(evidence, 2000);
    identifier(messageHandle);
    identifier(targetThreadId);

    return this.transaction(() => {
      const binding = this.binding(bindingId);
      const row = this.get(
        "SELECT * FROM inbound WHERE id=? AND project_id=?",
        messageHandle,
        binding.project_id,
      );

      requireValue(row, "message_not_found");
      requireValue(row.request_id === null, "message_already_routed");
      const target = this.all(
        "SELECT * FROM bindings WHERE project_id=? AND thread_id=? AND active=1",
        binding.project_id,
        targetThreadId,
      );

      requireValue(target.length === 1, "routing_target_unavailable");

      return this.routeStored(row, target[0].id, evidence, targetRequestHandle);
    });
  }

  lastQuestionSend(requestId) {
    return this.get(
      `SELECT max(coalesce(
          (SELECT max(a.created_at) FROM audit a WHERE a.kind='outbox_sent' AND a.entity_id=o.id),
          max(o.created_at, coalesce(CAST(o.timestamp AS INTEGER), 0))
        )) AS sent_at
        FROM outbox o WHERE o.request_id=? AND o.state='sent'
        AND (o.identity='request:'||o.request_id OR o.identity LIKE 'reminder:%')`,
      requestId,
    ).sent_at;
  }

  restoreReminderDeadlines() {
    // Existing workspaces can still have a ten-minute deadline or an unsent
    // reminder queued under it. Keep accepted delivery history and revisions.
    for (const { id } of this.all(
      "SELECT r.id FROM requests r JOIN bindings b ON b.id=r.binding_id WHERE r.state='open' AND b.active=1 AND coalesce(json_extract(r.data,'$.kind'),'question')='question'",
    )) {
      const sentAt = this.lastQuestionSend(id);
      if (sentAt === null) {
        continue;
      }
      const nextAt = sentAt + QUESTION_REMINDER_INTERVAL;
      this.run(
        "INSERT INTO reminders VALUES(?,?,0) ON CONFLICT(request_id) DO UPDATE SET next_at=max(next_at,excluded.next_at) WHERE next_at<excluded.next_at",
        id,
        nextAt,
      );
      this.run(
        "UPDATE outbox SET state='cancelled' WHERE request_id=? AND identity LIKE 'reminder:%' AND state='pending' AND created_at<?",
        id,
        nextAt,
      );
    }
  }

  scheduleReminders(now = this.now()) {
    return this.transaction(() => {
      const rows = this.all(
        "SELECT r.id,r.binding_id,o.data FROM requests r JOIN bindings b ON b.id=r.binding_id JOIN outbox o ON o.identity='request:'||r.id WHERE r.state='open' AND b.active=1 AND o.state='sent' AND coalesce(json_extract(r.data,'$.kind'),'question')='question'",
      );

      for (const row of rows) {
        let clock = this.get(
          "SELECT * FROM reminders WHERE request_id=?",
          row.id,
        );
        if (!clock) {
          clock = {
            next_at: this.lastQuestionSend(row.id) + QUESTION_REMINDER_INTERVAL,
            revision: 0,
          };
          this.run(
            "INSERT INTO reminders VALUES(?,?,0)",
            row.id,
            clock.next_at,
          );
        }

        if (now < clock.next_at) {
          continue;
        }
        // Never repeat an uncertain or failed send without transport reconciliation.
        if (
          this.get(
            "SELECT id FROM outbox WHERE request_id=? AND state IN ('pending','sending','uncertain','failed')",
            row.id,
          )
        ) {
          continue;
        }
        const revision = clock.revision + 1;
        this.enqueue(
          this.binding(row.binding_id),
          `reminder:${row.id}:${revision}`,
          JSON.parse(row.data).message,
          row.id,
        );
        this.run(
          "UPDATE reminders SET next_at=?,revision=? WHERE request_id=?",
          now + QUESTION_REMINDER_INTERVAL,
          revision,
          row.id,
        );
      }
    });
  }

  ownedRequest(bindingId, requestId) {
    this.binding(bindingId);
    const request = parse(
      this.get(
        "SELECT * FROM requests WHERE id=? AND binding_id=?",
        identifier(requestId),
        bindingId,
      ),
    );

    requireValue(request, "request_not_found");

    return request;
  }

  inbox(bindingId, cursor) {
    this.binding(bindingId);
    if (cursor !== undefined) {
      identifier(cursor);
    }
    const rows = this.all(
      "SELECT id,state FROM requests WHERE binding_id=? AND id>? AND json_extract(data,'$.kind')='incoming' AND (state='received' OR (state='open' AND EXISTS(SELECT 1 FROM candidates c WHERE c.request_id=requests.id AND c.reviewed=0))) ORDER BY id LIMIT 101",
      bindingId,
      cursor ?? "",
    );

    const unassigned = this.get(
      "SELECT count(*) AS n FROM inbound WHERE project_id=? AND request_id IS NULL AND reason NOT IN ('echo','authorization_changed','awaiting_transport_receipt')",
      this.binding(bindingId).project_id,
    ).n;

    return {
      unassigned,
      messages: rows
        .slice(0, 100)
        .map((row) => ({ requestHandle: row.id, state: row.state })),
      nextCursor: rows.length > 100 ? rows[99].id : null,
      mayApply: false,
    };
  }

  deliveryStatus(outbox) {
    const state = outbox?.state ?? "missing";
    const nextStep = {
      pending: "Versand steht aus; Transportverfügbarkeit prüfen.",
      sending: "Versand läuft. Der Zustellbeleg steht noch aus.",
      sent: "Zugestellt; auf die authentifizierte Antwort warten.",
      failed:
        "Sicher nicht zugestellt. Ursache beheben; Administrator kann den Versand ausdrücklich erneut anstoßen.",
      uncertain:
        "Zustellung unklar. Administrator muss Zustellbelege abgleichen oder den Versand stornieren. Nicht erneut senden.",
      cancelled: "Versand storniert.",
      missing: "Zustellauftrag fehlt; Bridge-Zustand prüfen.",
    }[state];

    return {
      outboxId: outbox?.id ?? null,
      ...(outbox?.screenshotCount
        ? { screenshotCount: outbox.screenshotCount }
        : {}),
      state,
      needsAttention: ["failed", "uncertain", "missing"].includes(state),
      nextStep,
    };
  }

  requestStatus(bindingId, requestId) {
    const request = this.ownedRequest(bindingId, requestId);
    const outbox = this.get(
      "SELECT id,state,json_extract(data,'$.screenshotCount') AS screenshotCount FROM outbox WHERE identity=?",
      `request:${requestId}`,
    );

    const { project } = this.context(bindingId);
    const groupCount = this.get(
      "SELECT count(*) AS n FROM projects WHERE json_extract(data,'$.groupId')=?",
      project.groupId,
    ).n;

    const routing = groupCount !== 1 ? "project_group_ambiguous" : null;
    const followup = this.get(
      "SELECT id,state FROM outbox WHERE request_id=? AND identity LIKE 'clarification:%' ORDER BY created_at DESC,rowid DESC LIMIT 1",
      requestId,
    );

    return {
      reminder:
        this.get(
          "SELECT next_at AS nextAt,revision FROM reminders WHERE request_id=?",
          requestId,
        ) ?? null,
      requestId,
      kind: request.kind ?? "question",
      state: request.state,
      mayApply: false,
      ...(routing ? { routing, fallback: "chat" } : {}),
      delivery:
        request.kind === "incoming"
          ? {
              state: "not_required",
              needsAttention: false,
              nextStep:
                "Initiative Nachricht mit wait lesen und semantisch prüfen.",
            }
          : this.deliveryStatus(outbox),
      ...(followup
        ? { clarificationDelivery: this.deliveryStatus(followup) }
        : {}),
    };
  }

  pendingDesign(projectId, requestId) {
    const pending = this.all(
      `SELECT b.*,r.id AS requestId,r.state AS requestState FROM requests r JOIN bindings b ON b.id=r.binding_id
       WHERE b.project_id=? AND b.active=1 AND r.state IN ('open','received')
         AND json_extract(r.data,'$.blockerKey') GLOB 'grunddesign:*'`,
      projectId,
    );

    requireValue(
      pending.length === 1 &&
        pending[0].requestState === "open" &&
        pending[0].requestId === identifier(requestId),
      "design_recovery_unavailable",
    );

    return pending[0];
  }

  // Only an unanswered design question moves. Keep receipts and candidates;
  // the new chat must read all pages before it can accept one.
  resumeDesign({ binding, previous, requestId, evidence }) {
    text(evidence, 2000);

    return this.transaction(() => {
      const { id, project_id: projectId } = binding;
      const current = this.pendingDesign(projectId, requestId);
      requireValue(
        isDeepStrictEqual(current, previous) &&
          isDeepStrictEqual(this.binding(id), binding) &&
          previous.cwd === binding.cwd &&
          !this.get(
            "SELECT 1 FROM ralph_bindings WHERE binding_id IN (?,?)",
            id,
            previous.id,
          ),
        "design_recovery_unavailable",
      );
      const request = this.ownedRequest(previous.id, requestId);
      if (previous.id === id) {
        requireValue(
          request.designRecoveryEvidence,
          "design_recovery_unavailable",
        );

        return { ...this.requestStatus(id, requestId), duplicate: true };
      }
      const reply = (thread) =>
        JSON.stringify(["message", projectId, thread, `reply-${requestId}`]);

      const oldReply = reply(previous.thread_id);
      requireValue(
        this.get(
          `SELECT 1 FROM outbox WHERE binding_id=? AND request_id=? AND identity=?
             AND state='sent' AND timestamp IS NOT NULL AND author IS NOT NULL
             AND json_extract(data,'$.screenshotCount') > 0
             AND NOT EXISTS(SELECT 1 FROM outbox WHERE state IN ('sending','uncertain','failed')
                            AND (request_id=? OR identity=?))
             AND NOT EXISTS(SELECT 1 FROM attempts WHERE request_id=? AND state IN ('submitting','uncertain'))`,
          previous.id,
          requestId,
          `request:${requestId}`,
          requestId,
          oldReply,
          requestId,
        ),
        "design_recovery_unavailable",
      );
      this.run(
        `UPDATE requests SET binding_id=?,identity=?,
           data=json_set(data,'$.designRecoveryEvidence',?) WHERE id=?`,
        id,
        JSON.stringify([projectId, binding.goal, request.blockerKey]),
        evidence,
        requestId,
      );
      this.run(
        "UPDATE outbox SET binding_id=? WHERE request_id=?",
        id,
        requestId,
      );
      this.run(
        "UPDATE outbox SET binding_id=?,identity=? WHERE binding_id=? AND identity=?",
        id,
        reply(binding.thread_id),
        previous.id,
        oldReply,
      );
      this.run("DELETE FROM candidate_reads WHERE request_id=?", requestId);
      this.run(
        "UPDATE attempts SET state='cancelled' WHERE request_id=? AND state='pending'",
        requestId,
      );
      // Do not leave an empty, deleted chat as a second routing target. Other
      // outstanding requests or deliveries on that binding remain untouched.
      if (
        !this.get(
          `SELECT 1 WHERE EXISTS(SELECT 1 FROM requests WHERE binding_id=?
             AND state IN ('open','answered','received'))
           OR EXISTS(SELECT 1 FROM outbox WHERE binding_id=?
             AND state IN ('pending','sending','uncertain','failed'))`,
          previous.id,
          previous.id,
        )
      ) {
        this.cancelBinding(previous.id);
      }
      this.audit("design_resumed", requestId);

      return { ...this.requestStatus(id, requestId), duplicate: false };
    });
  }

  recoverReceived(bindingId, requestId) {
    const request = this.ownedRequest(bindingId, requestId);
    requireValue(request.state === "received", "not_received");

    // An IPC disconnect can happen after the durable claim. Never grant a second execution;
    // the original chat must reconcile its recorded decision/work before continued().
    return {
      ...this.requestStatus(bindingId, requestId),
      decision: request.answer,
      requiresReconciliation: true,
      mayApply: false,
    };
  }

  receive(bindingId, requestId, cursor) {
    if (cursor !== undefined) {
      identifier(cursor);
    }

    return this.transaction(() => {
      const request = this.ownedRequest(bindingId, requestId);
      const version = this.get(
        "SELECT coalesce(max(sequence),0) AS version FROM candidates WHERE request_id=?",
        requestId,
      ).version;

      const position = cursor
        ? this.get(
            "SELECT * FROM candidate_reads WHERE id=? AND request_id=?",
            cursor,
            requestId,
          )
        : { version, after_sequence: 0, question_position: 0 };

      requireValue(position, "invalid_candidate_cursor");
      requireValue(position.version === version, "candidate_reread_required");
      const result = {
        ...this.requestStatus(bindingId, requestId),
        question: {},
        candidates: [],
        candidateVersion: version,
        nextCursor: null,
        questionComplete: false,
        decision: null,
        mayApply: false,
      };

      // Reserve space for the cursor and IPC wrapper. Measure JSON bytes, including escaped text.
      const fits = () =>
        Buffer.byteLength(JSON.stringify(result), "utf8") <= 60000;

      const fields = ["blocker", "decision", "suggestion"];
      let questionPosition = position.question_position;
      for (; questionPosition < fields.length; questionPosition++) {
        const field = fields[questionPosition];
        result.question[field] = request[field];
        if (!fits()) {
          delete result.question[field];
          break;
        }
      }
      result.questionComplete = questionPosition === fields.length;
      let afterSequence = position.after_sequence;
      if (result.questionComplete) {
        for (const candidate of this.all(
          "SELECT id,text,timestamp,reviewed,sequence FROM candidates WHERE request_id=? AND sequence>? ORDER BY sequence LIMIT 100",
          requestId,
          afterSequence,
        )) {
          result.candidates.push(candidate);
          if (!fits()) {
            result.candidates.pop();
            break;
          }
          afterSequence = candidate.sequence;
        }
      }
      const complete = result.questionComplete && afterSequence === version;
      requireValue(
        complete ||
          afterSequence > position.after_sequence ||
          questionPosition > position.question_position,
        "candidate_page_too_large",
      );
      const priorRead = this.get(
        "SELECT id FROM candidate_reads WHERE request_id=? AND version=? AND after_sequence=? AND question_position=? AND complete=?",
        requestId,
        version,
        afterSequence,
        questionPosition,
        complete ? 1 : 0,
      );

      const readId = priorRead?.id ?? randomUUID();
      if (!priorRead) {
        this.run(
          "INSERT INTO candidate_reads VALUES(?,?,?,?,?,?)",
          readId,
          requestId,
          version,
          afterSequence,
          questionPosition,
          complete ? 1 : 0,
        );
      }
      if (!complete) {
        result.nextCursor = readId;
      }
      this.run(
        "UPDATE attempts SET state='cancelled' WHERE request_id=? AND state='pending'",
        requestId,
      );

      return result;
    });
  }

  assess({
    bindingId,
    requestId,
    phase,
    candidateIds,
    candidateVersion,
    evidence,
    decision,
    clarification,
  }) {
    requireValue(["accepted", "ignored", "clarification"].includes(phase));
    text(evidence, 2000);
    requireValue(
      Array.isArray(candidateIds) &&
        candidateIds.length > 0 &&
        candidateIds.length <= 100 &&
        new Set(candidateIds).size === candidateIds.length,
    );
    candidateIds.forEach(identifier);
    requireValue(
      Number.isSafeInteger(candidateVersion) && candidateVersion > 0,
    );
    requireValue(
      phase === "accepted" || decision === undefined,
      "invalid_arguments",
    );
    requireValue(
      phase === "clarification" || clarification === undefined,
      "invalid_arguments",
    );
    if (phase === "accepted") {
      text(decision);
    }
    if (phase === "clarification") {
      text(clarification);
    }

    return this.transaction(() => {
      const request = this.ownedRequest(bindingId, requestId);
      if (request.state === "received") {
        return this.recoverReceived(bindingId, requestId);
      }
      requireValue(request.state === "open", "request_closed");
      const identity = JSON.stringify([
        requestId,
        phase,
        [...candidateIds].sort(),
        candidateVersion,
      ]);

      const previous = this.get(
        "SELECT data FROM assessments WHERE identity=?",
        identity,
      );

      if (previous) {
        const recorded = JSON.parse(previous.data);
        const followupId = recorded.clarificationDelivery?.outboxId;

        return {
          ...recorded,
          ...this.requestStatus(bindingId, requestId),
          ...(followupId
            ? {
                clarificationDelivery: this.deliveryStatus(
                  this.get(
                    "SELECT id,state FROM outbox WHERE id=?",
                    followupId,
                  ),
                ),
              }
            : {}),
          duplicate: true,
          mayApply: false,
        };
      }
      const candidates = this.all(
        "SELECT id,identity,text,reviewed,sequence FROM candidates WHERE request_id=? ORDER BY sequence",
        requestId,
      );

      requireValue(
        candidates.at(-1)?.sequence === candidateVersion,
        "candidate_reread_required",
      );
      requireValue(
        candidateIds.every((id) =>
          candidates.some((c) => c.id === id && !c.reviewed),
        ),
        "invalid_candidates",
      );
      if (phase === "accepted") {
        requireValue(
          this.get(
            "SELECT id FROM candidate_reads WHERE request_id=? AND version=? AND complete=1",
            requestId,
            candidateVersion,
          ),
          "candidate_read_incomplete",
        );
        for (const candidate of candidates.filter((c) =>
          candidateIds.includes(c.id),
        )) {
          requireValue(
            !this.get(
              "SELECT identity FROM message_claims WHERE identity=? OR candidate_id=?",
              candidate.identity,
              candidate.id,
            ),
            "message_already_claimed",
          );
          this.run(
            "INSERT INTO message_claims VALUES(?,?,?,?)",
            candidate.identity,
            candidate.id,
            bindingId,
            evidence,
          );
        }
        this.run(
          "UPDATE requests SET state='received',answer=? WHERE id=?",
          decision,
          requestId,
        );
        this.run(
          "UPDATE outbox SET state='cancelled' WHERE request_id=? AND state='pending'",
          requestId,
        );
        for (const candidate of candidates.filter(
          (c) => !c.reviewed && !candidateIds.includes(c.id),
        )) {
          this.run(
            "UPDATE inbound SET request_id=NULL,reason=? WHERE identity=?",
            "unselected_candidate",
            candidate.identity,
          );
          this.run("DELETE FROM replies WHERE identity=?", candidate.identity);
          this.run("DELETE FROM candidates WHERE id=?", candidate.id);
        }
      }
      for (const id of candidateIds) {
        this.run("UPDATE candidates SET reviewed=1 WHERE id=?", id);
        if (phase === "ignored") {
          const candidate = candidates.find((c) => c.id === id);
          this.run(
            "UPDATE inbound SET request_id=NULL,reason=? WHERE identity=?",
            "ignored_candidate",
            candidate.identity,
          );
        }
      }
      this.run(
        "UPDATE attempts SET state='cancelled' WHERE request_id=? AND state='pending'",
        requestId,
      );
      if (phase === "clarification") {
        const { binding } = this.context(bindingId);
        this.enqueue(
          binding,
          `clarification:${identity}`,
          paragraphs("Kurze Rückfrage:", clarification),
          requestId,
        );
      }
      const result = {
        ...this.requestStatus(bindingId, requestId),
        phase,
        candidateIds,
        candidateVersion,
        evidence,
        ...(phase === "accepted" ? { decision } : {}),
        mayApply: phase === "accepted",
      };

      this.run(
        "INSERT INTO assessments VALUES(?,?,?)",
        identity,
        requestId,
        JSON.stringify(result),
      );
      this.audit(`candidate_${phase}`, requestId);

      return result;
    });
  }

  continued({ bindingId, requestId, evidence }) {
    text(evidence, 2000);

    return this.transaction(() => {
      const request = this.ownedRequest(bindingId, requestId);
      if (request.state === "continued") {
        return { requestId, state: "continued", duplicate: true };
      }
      requireValue(request.state === "received", "decision_not_received");
      this.run(
        "UPDATE requests SET state='continued',data=json_set(data,'$.continuationEvidence',?) WHERE id=?",
        evidence,
        requestId,
      );
      this.audit("request_continued", requestId);

      return { requestId, state: "continued", duplicate: false };
    });
  }

  resolvedInChat({ bindingId, requestId, evidence }) {
    text(evidence, 2000);

    return this.transaction(() => {
      const request = this.ownedRequest(bindingId, requestId);
      if (request.state === "resolved_in_chat") {
        return {
          ...this.requestStatus(bindingId, requestId),
          mayApply: false,
          duplicate: true,
        };
      }
      requireValue(
        ["open", "answered"].includes(request.state),
        "decision_requires_reconciliation",
      );
      this.run(
        "UPDATE requests SET state='resolved_in_chat',data=? WHERE id=?",
        JSON.stringify({
          ...JSON.parse(
            this.get("SELECT data FROM requests WHERE id=?", requestId).data,
          ),
          chatEvidence: evidence,
        }),
        requestId,
      );
      this.run(
        "UPDATE outbox SET state='cancelled' WHERE request_id=? AND state='pending'",
        requestId,
      );
      this.run(
        "UPDATE attempts SET state='cancelled' WHERE request_id=? AND state='pending'",
        requestId,
      );
      this.audit("request_resolved_in_chat", requestId);

      return { ...this.requestStatus(bindingId, requestId), mayApply: false };
    });
  }

  recover() {
    return this.transaction(() => {
      for (const row of this.all(
        "SELECT id FROM outbox WHERE state='sending'",
      )) {
        this.audit("outbox_uncertain", row.id);
      }
      for (const row of this.all(
        "SELECT id FROM attempts WHERE state='submitting'",
      )) {
        this.audit("queue_recover", row.id);
      }
      this.run("UPDATE outbox SET state='uncertain' WHERE state='sending'");
      this.run(
        "UPDATE attempts SET state=CASE WHEN request_id IN (SELECT r.id FROM requests r JOIN bindings b ON b.id=r.binding_id WHERE b.active=1) THEN 'pending' ELSE 'uncertain' END WHERE state='submitting'",
      );
    });
  }

  deliveryProblems() {
    return {
      signal: this.all(
        "SELECT id,request_id,state,created_at FROM outbox WHERE state IN ('uncertain','failed')",
      ),
      opencode: this.all(
        "SELECT id,request_id,state,created_at FROM attempts WHERE state='uncertain'",
      ),
    };
  }

  resolveDelivery({ transport, id, action, timestamp, author, queueId }) {
    requireValue(
      ["signal", "opencode"].includes(transport) &&
        ["cancel", "confirm", "retry"].includes(action),
      "invalid_resolution",
    );
    identifier(id);
    const table = transport === "signal" ? "outbox" : "attempts";

    return this.transaction(() => {
      const row = this.get(`SELECT * FROM ${table} WHERE id=?`, id);
      requireValue(
        row && ["uncertain", "failed"].includes(row.state),
        "resolution_not_required",
      );
      if (action === "retry") {
        requireValue(
          transport === "signal" && row.state === "failed",
          "unsafe_retry",
        );
        this.binding(row.binding_id);
        requireValue(
          !row.request_id ||
            this.get(
              "SELECT id FROM requests WHERE id=? AND state='open'",
              row.request_id,
            ),
          "request_closed",
        );
        this.run("UPDATE outbox SET state='pending' WHERE id=?", id);
      } else if (action === "cancel") {
        this.run(`UPDATE ${table} SET state='cancelled' WHERE id=?`, id);
        if (transport === "signal" && row.request_id) {
          this.run(
            "UPDATE requests SET state='cancelled' WHERE id=? AND state='open'",
            row.request_id,
          );
        }
      } else if (transport === "signal") {
        requireValue(
          typeof timestamp === "string" && /^\d+$/.test(timestamp),
          "invalid_receipt",
        );
        this.run(
          "UPDATE outbox SET state='sent',timestamp=?,author=? WHERE id=?",
          timestamp,
          aci(author),
          id,
        );
      } else {
        identifier(queueId);
        this.run(
          "UPDATE attempts SET state='queued',queue_id=? WHERE id=?",
          queueId,
          id,
        );
      }
      this.audit(`admin_${transport}_${action}`, id);

      return { id, resolved: true, action, continued: false };
    });
  }

  claimOutbox() {
    return this.transaction(() => {
      const row = parse(
        this.get(
          "SELECT o.* FROM outbox o JOIN bindings b ON b.id=o.binding_id WHERE o.state='pending' AND (b.active=1 OR o.identity LIKE 'goal-stop:%') AND (o.request_id IS NULL OR EXISTS(SELECT 1 FROM requests r WHERE r.id=o.request_id AND r.state='open')) ORDER BY o.created_at,o.rowid LIMIT 1",
        ),
      );

      if (!row) {
        return null;
      }
      this.run("UPDATE outbox SET state='sending' WHERE id=?", row.id);
      if (row.screenshotCount) {
        row.images = this.all(
          "SELECT png FROM outbox_screenshots WHERE outbox_id=? ORDER BY position",
          row.id,
        ).map(({ png }) =>
          Buffer.from(png.buffer, png.byteOffset, png.byteLength),
        );
      }

      return row;
    });
  }

  finishOutbox(id, receipt, { failure = "uncertain" } = {}) {
    requireValue(["uncertain", "failed"].includes(failure));
    requireValue(
      this.get("SELECT id FROM outbox WHERE id=? AND state='sending'", id),
      "invalid_transition",
    );
    if (receipt) {
      text(receipt.timestamp, 100);
      aci(receipt.author);
    }
    this.transaction(() => {
      this.run(
        "UPDATE outbox SET state=?,timestamp=?,author=? WHERE id=?",
        receipt ? "sent" : failure,
        receipt?.timestamp ?? null,
        receipt ? aci(receipt.author) : null,
        id,
      );
      if (receipt) {
        const sent = this.get(
          "SELECT identity,request_id FROM outbox WHERE id=?",
          id,
        );

        if (
          sent.request_id &&
          (sent.identity.startsWith("request:") ||
            sent.identity.startsWith("reminder:"))
        ) {
          this.run(
            "INSERT INTO reminders VALUES(?,?,0) ON CONFLICT(request_id) DO UPDATE SET next_at=excluded.next_at",
            sent.request_id,
            this.now() + QUESTION_REMINDER_INTERVAL,
          );
        }
      }
      this.audit(receipt ? "outbox_sent" : `outbox_${failure}`, id);
    });
  }

  deferUnsentOutbox(id) {
    this.transaction(() => {
      const row = this.get(
        "SELECT * FROM outbox WHERE id=? AND state='sending'",
        id,
      );

      requireValue(row, "invalid_transition");
      const open =
        !row.request_id ||
        this.get(
          "SELECT id FROM requests WHERE id=? AND state='open'",
          row.request_id,
        );

      // Recovery might have happened while the sender held this definitely unsent warning.
      const current =
        !row.identity.startsWith("opencode-health:") ||
        this.get(
          "SELECT 1 FROM opencode_monitor_health WHERE binding_id=? AND identity=?",
          row.binding_id,
          row.identity,
        );

      this.run(
        "UPDATE outbox SET state=? WHERE id=?",
        open && current ? "pending" : "cancelled",
        id,
      );
      this.audit("outbox_deferred_unsent", id);
    });
  }

  claimAttempt(excludedBindings = []) {
    return this.transaction(() => {
      const row = this.get(
        `SELECT a.*,r.binding_id FROM attempts a JOIN requests r ON r.id=a.request_id JOIN bindings b ON b.id=r.binding_id WHERE a.state='pending' AND r.state='open' AND EXISTS(SELECT 1 FROM candidates c WHERE c.request_id=r.id AND c.reviewed=0) AND b.active=1 AND b.id NOT IN (${excludedBindings.map(() => "?").join(",") || "''"}) ORDER BY a.created_at,a.rowid LIMIT 1`,
        ...excludedBindings,
      );

      if (!row) {
        return null;
      }
      this.run("UPDATE attempts SET state='submitting' WHERE id=?", row.id);

      return row;
    });
  }

  finishAttempt(id, queueId) {
    if (queueId !== null) {
      text(queueId, 200);
    }
    requireValue(
      this.get("SELECT id FROM attempts WHERE id=? AND state='submitting'", id),
      "invalid_transition",
    );
    this.transaction(() => {
      this.run(
        "UPDATE attempts SET state=?,queue_id=? WHERE id=?",
        queueId ? "queued" : "uncertain",
        queueId,
        id,
      );
      this.audit(queueId ? "queue_queued" : "queue_uncertain", id);
    });
  }
}
