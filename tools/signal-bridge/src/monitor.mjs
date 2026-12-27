import { randomUUID } from "node:crypto";
import { goalFingerprint } from "./contracts.mjs";
import { connectService, readOriginalThread } from "./runtime.mjs";

const messages = {
  paused:
    "Das Goal wurde pausiert. Den Grund findest du im ursprünglichen Chat.",
  complete:
    "Das Goal ist abgeschlossen. Das Ergebnis steht im ursprünglichen Chat.",
  goal_removed: "Das bisher offene Goal wurde entfernt oder ersetzt.",
  interrupted:
    "OpenCode meldet eine unterbrochene Ausführung. Bitte prüfe den ursprünglichen Chat.",
  failed:
    "Eine Ausführung in OpenCode ist fehlgeschlagen. Details stehen im ursprünglichen Chat.",
  unavailable:
    "Die Signal-Bridge kann die zugehörige OpenCode-Sitzung zurzeit nicht prüfen.",
  changed:
    "Die ursprüngliche Projektbindung hat sich geändert. Die Signal-Bridge hat diese Bindung beendet.",
};

const unavailableAfterMs = 120_000;

function unavailableReason(error) {
  switch (error?.code) {
    case "original_process_unavailable":
      return "Der ursprüngliche OpenCode-Dienst ist nicht erreichbar. Verbinde denselben Chat erneut, falls der Dienst neu gestartet wurde.";
    case "unsupported_or_missing_thread":
      return "Der ursprüngliche Chat ist nicht verfügbar. Prüfe, ob er noch geöffnet und nicht archiviert ist.";
    case "context_project_mismatch":
    case "project_remote_required":
      return "Die Projektzuordnung ist nicht prüfbar. Prüfe den ursprünglichen Projektordner.";
    default:
      if (error?.name === "TimeoutError" || error?.reason === "Transport") {
        return "OpenCode antwortet nicht zuverlässig. Prüfe den OpenCode-Dienst im Projekt.";
      }

      return "Der Sitzungsabruf schlägt wiederholt fehl. Prüfe den ursprünglichen Chat und seinen OpenCode-Dienst.";
  }
}

export class RuntimeMonitor {
  constructor(
    store,
    { inspect = readOriginalThread, connect = connectService } = {},
  ) {
    this.store = store;
    this.inspect = inspect;
    this.connect = connect;
    this.streams = new Map();
    this.closed = false;
    this.pending = null;
    store.db.exec(
      `CREATE TABLE IF NOT EXISTS opencode_monitor_outcomes(binding_id TEXT PRIMARY KEY, idle TEXT NOT NULL, outcome TEXT NOT NULL);`,
    );
  }

  poll() {
    if (this.closed) {
      return Promise.resolve();
    }
    this.pending ??= this.pollBindings().finally(() => {
      this.pending = null;
    });

    return this.pending;
  }

  async close() {
    this.closed = true;
    const streams = [...this.streams.values()];
    for (const stream of streams) {
      stream.controller.abort();
    }
    await Promise.all([this.pending, ...streams.map((stream) => stream.done)]);
  }

  async pollBindings() {
    const bindings = this.store.all(
      "SELECT b.*,r.data AS runtime_data FROM bindings b JOIN runtimes r ON r.id=b.runtime_id WHERE b.active=1 AND json_extract(r.data,'$.kind')='opencode'",
    );

    const active = new Set(bindings.map((binding) => binding.runtime_id));
    for (const [id, stream] of this.streams) {
      if (!active.has(id)) {
        stream.controller.abort();
      }
    }
    for (const binding of bindings) {
      if (this.closed) {
        return;
      }
      const stream = this.ensureStream(binding);
      await this.refresh(binding, stream);
    }
  }

  ensureStream(binding) {
    if (!this.connect) {
      return null;
    }
    const key = binding.runtime_id;
    let stream = this.streams.get(key);
    if (!stream) {
      stream = {
        controller: new AbortController(),
        ready: false,
        seen: new Map(),
      };
      this.streams.set(key, stream);
      stream.done = this.follow(
        key,
        JSON.parse(binding.runtime_data),
        stream,
      ).finally(() => {
        this.streams.delete(key);
      });
    }

    return stream;
  }

  async follow(runtimeId, runtime, stream) {
    const { signal } = stream.controller;
    let catchUp;
    try {
      const api = await this.connect(runtime);
      for await (const event of api.goalEvents(runtime.cwd, signal)) {
        if (signal.aborted) {
          break;
        }
        if (event.type === "ready") {
          if (stream.ready) {
            break;
          }
          stream.ready = true;
          // Read current goals after the native subscription is ready. Continue receiving
          // events during this read; a live change takes precedence over that snapshot.
          catchUp = this.catchUp(runtimeId, runtime, stream).catch(() =>
            stream.controller.abort(),
          );
        } else if (event.type === "changed" && stream.ready) {
          await this.recordChange(runtimeId, runtime, stream, event);
        }
      }
    } catch {
      // The next poll reopens the authenticated stream and reads the current goals.
    } finally {
      stream.controller.abort();
      await catchUp;
    }
  }

  async recordChange(runtimeId, runtime, stream, { sessionID, goal }) {
    const binding = this.store.get(
      "SELECT * FROM bindings WHERE runtime_id=? AND thread_id=? AND active=1",
      runtimeId,
      sessionID,
    );

    if (!binding) {
      return;
    }
    const baseline = stream.seen.get(binding.goal);
    if (goal && baseline?.id === goal.id && baseline.at > goal.updatedAt) {
      return;
    }
    stream.seen.set(binding.goal, goal && { id: goal.id, at: goal.updatedAt });
    const original = await this.verify(
      binding,
      runtime,
      stream.controller.signal,
    );

    if (!original || !this.stillCurrent(binding)) {
      // A later verified snapshot can repair this missed observation.
      stream.seen.delete(binding.goal);

      return;
    }
    this.recordGoal(binding, {
      goalId: goal?.id,
      goalStatus: goal?.status,
      goalLabel: goal?.objective.slice(0, 500),
      goalFingerprint:
        goal &&
        goalFingerprint({
          objective: goal.objective,
          createdAt: goal.id,
          threadId: sessionID,
        }),
    });
  }

  async catchUp(runtimeId, runtime, stream) {
    const bindings = this.store.all(
      "SELECT * FROM bindings WHERE runtime_id=? AND active=1",
      runtimeId,
    );

    for (const binding of bindings) {
      if (stream.controller.signal.aborted) {
        return;
      }
      const original = await this.verify(
        binding,
        runtime,
        stream.controller.signal,
      );

      if (
        original &&
        this.stillCurrent(binding) &&
        !stream.seen.has(binding.goal)
      ) {
        this.recordGoal(binding, original);
        stream.seen.set(binding.goal, {
          id: original.goalId,
          at: original.goalUpdatedAt,
        });
      }
    }
  }

  async refresh(binding, stream) {
    const readyAtRead = stream?.ready;
    const original = await this.verify(
      binding,
      JSON.parse(binding.runtime_data),
    );

    if (!original || !this.stillCurrent(binding)) {
      return;
    }
    // While subscribed, events own goal transitions. A newly registered chat also
    // needs its first snapshot before its first event arrives.
    if (!stream?.ready || (readyAtRead && !stream.seen.has(binding.goal))) {
      this.recordGoal(binding, original);
      if (stream?.ready) {
        stream.seen.set(binding.goal, {
          id: original.goalId,
          at: original.goalUpdatedAt,
        });
      }
    }
    this.recordOutcome(binding, original);
  }

  async verify(binding, runtime, signal) {
    let original;
    try {
      original = await this.inspect(runtime, binding.thread_id);
    } catch (error) {
      if (!this.closed && !signal?.aborted && this.stillCurrent(binding)) {
        this.recordUnavailable(binding, error);
      }

      return null;
    }
    if (this.closed || signal?.aborted || !this.stillCurrent(binding)) {
      return null;
    }
    if (
      original.threadId !== binding.thread_id ||
      original.cwd !== binding.cwd ||
      original.bindingFingerprint !== binding.goal
    ) {
      this.store.transaction(() => {
        this.store.enqueue(
          binding,
          `goal-stop:${binding.id}:changed`,
          messages.changed,
        );
        this.store.cancelBinding(binding.id, { preserveStop: true });
      });

      return null;
    }
    this.store.transaction(() => this.store.clearMonitorHealth(binding.id));

    return original;
  }

  stillCurrent(binding) {
    return this.store.get(
      "SELECT 1 FROM bindings WHERE id=? AND active=1 AND runtime_id=? AND thread_id=? AND goal=?",
      binding.id,
      binding.runtime_id,
      binding.thread_id,
      binding.goal,
    );
  }

  recordUnavailable(binding, error) {
    this.store.transaction(() => {
      const relevant = this.store.get(
        `SELECT 1 WHERE EXISTS(SELECT 1 FROM monitor_goal_states WHERE binding_id=:binding AND status='active')
          OR EXISTS(SELECT 1 FROM requests WHERE binding_id=:binding AND state='open')
          OR EXISTS(SELECT 1 FROM ralph_bindings WHERE binding_id=:binding)`,
        { binding: binding.id },
      );

      if (!relevant) {
        return;
      }

      const now = this.store.now();
      let outage = this.store.get(
        "SELECT started_at, identity FROM opencode_monitor_health WHERE binding_id=?",
        binding.id,
      );
      if (!outage) {
        outage = {
          started_at: now,
          identity: `opencode-health:${randomUUID()}`,
        };
        this.store.run(
          "INSERT INTO opencode_monitor_health VALUES(?,?,?)",
          binding.id,
          outage.started_at,
          outage.identity,
        );
      }
      if (now - outage.started_at >= unavailableAfterMs) {
        this.store.enqueue(
          binding,
          outage.identity,
          `${messages.unavailable}\nChat: ${binding.thread_id}\n${unavailableReason(error)}`,
        );
      }
    });
  }

  recordGoal(binding, original) {
    const previous = this.store.get(
      "SELECT * FROM monitor_goal_states WHERE binding_id=?",
      binding.id,
    );

    const goalId = original.goalId ?? "";
    const status = original.goalStatus ?? "no_goal";
    if (status === previous?.status && goalId === previous.goal_id) {
      return;
    }
    if (status === "active") {
      // notify uses the same durable key as a connection made during the goal.
      this.store.notify({
        bindingId: binding.id,
        type: "goal_started",
        entityId: original.goalFingerprint,
        goalLabel: original.goalLabel,
      });
    }
    const revision = (previous?.revision ?? 0) + 1;
    const key = `goal-stop:${binding.id}:${binding.thread_id}:${revision}`;
    this.store.transaction(() => {
      if (
        previous?.goal_id &&
        previous.goal_id !== goalId &&
        previous.status !== "complete"
      ) {
        this.store.enqueue(binding, `${key}:removed`, messages.goal_removed);
      }
      if (status === "paused" || status === "complete") {
        this.store.enqueue(binding, `${key}:${status}`, messages[status]);
      }
      this.store.run(
        "INSERT INTO monitor_goal_states VALUES(?,?,?,?) ON CONFLICT(binding_id) DO UPDATE SET status=excluded.status,revision=excluded.revision,goal_id=excluded.goal_id",
        binding.id,
        status,
        revision,
        goalId,
      );
    });
  }

  recordOutcome(binding, { sessionOutcome, sessionIdleAt }) {
    if (!sessionOutcome || sessionIdleAt == null) {
      return;
    }
    const idle = String(sessionIdleAt);
    const last = this.store.get(
      "SELECT * FROM opencode_monitor_outcomes WHERE binding_id=?",
      binding.id,
    );

    if (last?.idle === idle && last.outcome === sessionOutcome) {
      return;
    }
    this.store.transaction(() => {
      if (
        sessionOutcome === "interrupted" ||
        (sessionOutcome === "failed" && last?.outcome !== "failed")
      ) {
        this.store.enqueue(
          binding,
          `incident:${binding.id}:${binding.thread_id}:${idle}:${sessionOutcome}`,
          messages[sessionOutcome],
        );
      }
      this.store.run(
        "INSERT INTO opencode_monitor_outcomes VALUES(?,?,?) ON CONFLICT(binding_id) DO UPDATE SET idle=excluded.idle,outcome=excluded.outcome",
        binding.id,
        idle,
        sessionOutcome,
      );
    });
  }
}
