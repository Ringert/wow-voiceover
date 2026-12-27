import { realpathSync } from "node:fs";
import { ralphSignalRead, signalRead } from "./signal-activity.mjs";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import {
  identifier,
  ralphSessionId,
  requireValue,
  text as checkedText,
} from "../signal-bridge/src/contracts.mjs";
import {
  projectOpenCode,
  queueAccepted,
  queueMessageId,
} from "../signal-bridge/src/opencode.mjs";
import { defaultStateDir } from "../signal-bridge/src/service.mjs";
import { ensureDaemon, connection } from "../signal-bridge/src/cli.mjs";
import { callIpc } from "../signal-bridge/src/ipc.mjs";
import { readTestMessages, signalIntent } from "./signal-lifecycle.mjs";

function checkedSession(session, directory, sessionID) {
  const marker = session.metadata?.ralph;
  requireValue(
    session.id === sessionID &&
      session.location.directory === directory &&
      !session.parentID &&
      !session.fork &&
      typeof marker?.key === "string" &&
      sessionID === ralphSessionId(directory, marker.key),
    "ralph_session_mismatch",
  );
}

// This reader never claims, acknowledges or delivers anything on the chat's behalf.
export function signalQuestion(stateDir, directory, sessionID, requestId) {
  identifier(requestId);

  return signalRead(stateDir, { waiting: true, answered: false }, (db) => {
    const result = db
      .prepare(
        `SELECT r.state,
      EXISTS(SELECT 1 FROM assessments a WHERE a.request_id=r.id AND json_extract(a.data,'$.phase')='accepted') AS accepted,
      json_extract(r.data,'$.chatEvidence') AS chatEvidence
      FROM requests r JOIN bindings b ON b.id=r.binding_id
      WHERE b.active=1 AND b.cwd=? AND b.thread_id=? AND r.id=?
      AND coalesce(json_extract(r.data,'$.kind'),'question')='question'`,
      )
      .get(directory, sessionID, requestId);

    const answered = Boolean(
      result &&
      ((result.accepted && ["received", "continued"].includes(result.state)) ||
        (result.state === "resolved_in_chat" && result.chatEvidence)),
    );

    return { waiting: !answered, answered };
  });
}

function interruptProof(session, goal) {
  if (
    session.outcome !== "interrupted" ||
    session.agent !== "orchestrator" ||
    session.time.archived != null ||
    session.revert ||
    goal?.status === "paused" ||
    !Number.isSafeInteger(session.time.idle) ||
    !Number.isSafeInteger(session.time.busy) ||
    !Number.isSafeInteger(session.time.updated) ||
    session.time.idle < session.time.busy
  ) {
    return null;
  }

  return {
    sessionID: session.id,
    projectID: session.projectID,
    agent: session.agent,
    idle: session.time.idle,
    busy: session.time.busy,
    updated: session.time.updated,
    goal: goal ? [goal.id, goal.status, goal.updatedAt] : null,
  };
}

export function connectSessions({
  connect = projectOpenCode,
  stateDir = process.env.SIGNAL_BRIDGE_STATE_DIR || defaultStateDir(),
} = {}) {
  async function original(service, directory, sessionID) {
    const session = await service.api.getSession(sessionID);
    checkedSession(session, directory, sessionID);
    requireValue(
      session.projectID &&
        session.projectID === (await service.api.getProjectId(directory)),
      "ralph_project_changed",
    );

    return session;
  }

  const jobs = (client, sessionID) =>
    client.experimental.job.list({
      sessionID,
      status: "running",
      descendants: true,
    });

  async function lastInterruptMessage(client, sessionID) {
    const page = await client.message.list({
      sessionID,
      order: "desc",
      limit: 1,
    });

    const last = page.data[0];

    return last?.type === "idle" && last.outcome === "interrupted"
      ? last.id
      : null;
  }

  async function activity(service, directory, sessionID) {
    const session = await original(service, directory, sessionID);
    if (session.time.archived != null) {
      return { state: "paused", reason: "archived" };
    }
    if (session.agent !== "orchestrator") {
      return { state: "paused", reason: "agent_changed" };
    }
    if (session.revert) {
      return { state: "paused", reason: "revert_pending" };
    }
    const goal = await service.api.getGoal(sessionID, directory);
    if (goal?.status === "paused") {
      return { state: "paused", reason: "goal_paused" };
    }
    const active = await service.client.session.active();
    if (active[sessionID]) {
      return { state: "busy", reason: "running" };
    }
    if (session.outcome === "interrupted") {
      return { state: "paused", reason: "interrupted" };
    }
    if ((await jobs(service.client, sessionID)).length) {
      return { state: "busy", reason: "jobs" };
    }
    if ((await service.client.session.inbox.list({ sessionID })).length) {
      return { state: "busy", reason: "queued" };
    }
    if ((await service.client.session.form.list({ sessionID })).length) {
      return { state: "busy", reason: "form" };
    }
    if (goal?.status === "active") {
      return { state: "busy", reason: "goal_active" };
    }

    return { state: "idle" };
  }

  return {
    async ensure({ directory, sourceDirectory = directory, key, sessionID }) {
      directory = realpathSync(directory);
      const id = ralphSessionId(directory, key);
      requireValue(!sessionID || sessionID === id, "ralph_session_mismatch");
      const service = await connect(true);
      if (!sessionID) {
        // The API returns an existing session with this ID unchanged after a lost receipt.
        const session = await service.client.session.create({
          id,
          agent: "orchestrator",
          title: "Ralph · Projektentwicklung",
          location: { directory },
          metadata: {
            ralph: { key, sourceDirectory: realpathSync(sourceDirectory) },
          },
        });

        checkedSession(session, directory, id);
      }
      const session = await original(service, directory, id);
      requireValue(
        session.metadata.ralph.sourceDirectory ===
          realpathSync(sourceDirectory),
        "ralph_source_changed",
      );

      return { sessionID: id };
    },
    async sessionMissing({ sessionID }) {
      const service = await connect(true);
      try {
        // Only this lookup can prove deletion. A missing project cannot.
        await service.api.getSession(sessionID);

        return false;
      } catch (error) {
        // OpenCode can return a typed error without an HTTP status.
        if (error?._tag === "SessionNotFoundError") {
          return error.sessionID === sessionID;
        }
        if (error?.sessionID != null && error.sessionID !== sessionID) {
          return false;
        }

        return error?.status === 404 || error?.response?.status === 404;
      }
    },
    async inspect({ directory, sessionID, requestId, checkQuestions }) {
      directory = realpathSync(directory);
      const status = await activity(await connect(true), directory, sessionID);
      if (checkQuestions && status.state === "idle") {
        const free = ralphSignalRead(stateDir, false, (db) =>
          db
            .prepare(
              `SELECT 1 FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id
            WHERE b.active=1 AND b.cwd=? AND b.thread_id=? AND NOT EXISTS (
              SELECT 1 FROM requests r WHERE r.binding_id=b.id
                AND r.state IN ('open','answered','received')
                AND coalesce(json_extract(r.data,'$.kind'),'question')='question'
            )`,
            )
            .get(directory, sessionID),
        );

        if (!free) {
          return { state: "busy", reason: "signal_question_or_binding" };
        }
      }
      if (requestId) {
        status.signal = signalQuestion(
          stateDir,
          directory,
          sessionID,
          requestId,
        );
      }

      return status;
    },
    async promptAccepted({ directory, sessionID, key, text }) {
      const service = await connect(true);
      await original(service, realpathSync(directory), sessionID);

      return queueAccepted(
        service.client,
        sessionID,
        queueMessageId(sessionID, identifier(key)),
        checkedText(text, 32000),
      );
    },
    async prompt({ directory, sessionID, key, text, stillCurrent }) {
      directory = realpathSync(directory);
      identifier(key);
      checkedText(text, 32000);
      const service = await connect(true);
      await original(service, directory, sessionID);

      return service.api.enqueue(
        sessionID,
        text,
        key,
        undefined,
        directory,
        async () => {
          const status = await activity(service, directory, sessionID);
          requireValue(status.state !== "paused", "queue_suspended");
          requireValue(status.state === "idle", "ralph_session_busy");
          requireValue((await stillCurrent?.()) !== false, "queue_suspended");
        },
      );
    },
    async testMessages({ directory, sessionID, after, since }) {
      directory = realpathSync(directory);
      identifier(sessionID);

      return ralphSignalRead(stateDir, [], (db) =>
        readTestMessages(db, { directory, sessionID, after, since }),
      );
    },
    async interpretSignal({
      directory,
      sessionID,
      message,
      clarification,
      previousFeedback,
    }) {
      const service = await connect(true);
      const session = await original(
        service,
        realpathSync(directory),
        sessionID,
      );

      requireValue(
        session.agent === "orchestrator" &&
          session.time.archived == null &&
          !session.revert,
        "ralph_session_mismatch",
      );

      return signalIntent(
        async (prompt) => {
          const result = await service.client.experimental.generate.text({
            prompt,
            model: session.model,
          });

          return result.text;
        },
        message,
        clarification,
        previousFeedback,
      );
    },
    async settleSignal({ bindingId, requestId, sessionID, destination }) {
      await ensureDaemon(stateDir, "/opt/codex-signal-bridge/src/cli.mjs");
      const result = await callIpc({
        ...connection(stateDir),
        method: "settle_ralph",
        params: { bindingId, requestId, sessionID, destination },
        timeoutMs: 12000,
      });

      requireValue(
        result?.destination === destination,
        "signal_settlement_failed",
      );
    },
    async sendLifecycleReply({ directory, sessionID, key, text }) {
      directory = realpathSync(directory);
      identifier(sessionID);
      identifier(key);
      checkedText(text, 4000);

      const bindingId = ralphSignalRead(
        stateDir,
        null,
        (db) =>
          db
            .prepare(
              "SELECT b.id FROM bindings b JOIN ralph_bindings r ON b.id=r.binding_id WHERE b.active=1 AND b.thread_id=? AND b.cwd=?",
            )
            .get(sessionID, directory)?.id,
      );

      if (!bindingId) {
        return { state: "unavailable" };
      }
      const service = await connect(true);
      await original(service, directory, sessionID);
      await ensureDaemon(stateDir, "/opt/codex-signal-bridge/src/cli.mjs");

      return callIpc({
        ...connection(stateDir),
        method: "message",
        params: { bindingId, messageKey: key, message: text },
        timeoutMs: 12000,
      });
    },
    async messageReceipt({ directory, sessionID, key }) {
      directory = realpathSync(directory);
      identifier(key);

      return ralphSignalRead(stateDir, { state: "unavailable" }, (db) => {
        const row = db
          .prepare(
            `SELECT p.id, json_extract(p.data,'$.groupId') AS groupID,
          json_extract(p.data,'$.account') AS account, b.id AS bindingID
          FROM bindings b JOIN projects p ON p.id=b.project_id JOIN ralph_bindings rb ON rb.binding_id=b.id
          WHERE b.thread_id=? AND b.cwd=? AND b.active=1`,
          )
          .get(sessionID, directory);

        if (!row) {
          return { state: "unavailable" };
        }
        const receipt = db
          .prepare(
            `SELECT state FROM outbox WHERE identity=? AND binding_id=? AND
          json_extract(data,'$.groupId')=? AND json_extract(data,'$.account')=?`,
          )
          .get(
            JSON.stringify(["message", row.id, sessionID, key]),
            row.bindingID,
            row.groupID,
            row.account,
          );

        return { state: receipt?.state ?? "missing" };
      });
    },
    async restoreSignal({ directory, sessionID }) {
      directory = realpathSync(directory);
      const bindingId = ralphSignalRead(
        stateDir,
        null,
        (db) =>
          db
            .prepare(
              "SELECT b.id FROM bindings b JOIN ralph_bindings r ON b.id=r.binding_id WHERE b.active=1 AND b.thread_id=? AND b.cwd=?",
            )
            .get(sessionID, directory)?.id,
      );

      if (!bindingId) {
        return { state: "unavailable" };
      }
      const service = await connect(true);
      await original(service, directory, sessionID);
      await ensureDaemon(stateDir, "/opt/codex-signal-bridge/src/cli.mjs");

      return callIpc({
        ...connection(stateDir),
        method: "restore_ralph",
        params: { bindingId, pid: service.api.pid },
        timeoutMs: 12000,
      });
    },
    async checkSetupSignal({ directory, remote }) {
      const { client } = await connect(true);
      const { data } = await client.agent.get({
        agentID: "orchestrator",
        location: { directory },
      });

      requireValue(data.mode === "primary", "ralph_agent_unavailable");
      await ensureDaemon(stateDir, "/opt/codex-signal-bridge/src/cli.mjs");

      return callIpc({
        ...connection(stateDir),
        method: "setup_signal_readiness",
        params: { directory, remote },
        timeoutMs: 12000,
      });
    },
    async signalReadiness({ directory, sourceDirectory, sessionID }) {
      directory = realpathSync(directory);
      sourceDirectory = realpathSync(sourceDirectory);
      try {
        // An unpaired checkout can wait without starting a daemon or an agent.
        const registered = signalRead(stateDir, false, (db) =>
          db
            .prepare(
              "SELECT 1 FROM projects, json_each(projects.data,'$.checkouts') c WHERE json_extract(c.value,'$.cwd')=? LIMIT 1",
            )
            .get(sourceDirectory),
        );

        if (!registered) {
          return { state: "unpaired" };
        }
        const service = await connect(true);
        await ensureDaemon(stateDir, "/opt/codex-signal-bridge/src/cli.mjs");

        return await callIpc({
          ...connection(stateDir),
          method: "ralph_signal_readiness",
          params: {
            pid: service.api.pid,
            directory,
            sourceDirectory,
            sessionID,
          },
          timeoutMs: 12000,
        });
      } catch {
        return { state: "unavailable" };
      }
    },
    async verifyReviews({ directory, sessionID, reviewers }) {
      const service = await connect(true);
      const parent = await original(
        service,
        realpathSync(directory),
        sessionID,
      );

      for (const r of reviewers) {
        if (
          !Number.isSafeInteger(r.number) ||
          r.number <= 0 ||
          !/^[a-f0-9]{40}$/.test(r.head) ||
          !/^ses_[a-zA-Z0-9]+$/.test(r.sessionID)
        ) {
          return false;
        }
        let child;
        try {
          child = await service.api.getSession(r.sessionID);
        } catch (error) {
          if (error?._tag === "SessionNotFoundError") {
            return false;
          }
          throw error;
        }
        if (
          child.id !== r.sessionID ||
          child.parentID !== parent.id ||
          child.fork ||
          child.projectID !== parent.projectID ||
          child.agent !== "code_reviewer" ||
          child.outcome !== "succeeded"
        ) {
          return false;
        }
        if (
          (await service.client.session.active())[child.id] ||
          (await service.client.session.inbox.list({ sessionID: child.id }))
            .length
        ) {
          return false;
        }
        let last, cursor;
        do {
          const page = await service.api.listMessages(child.id, cursor);
          for (const m of page.items) {
            if (m.type === "user") {
              last = undefined;
            }
            if (m.type === "assistant") {
              last = m;
            }
          }
          cursor = page.nextCursor;
        } while (cursor);
        if (
          last?.agent !== "code_reviewer" ||
          last.error ||
          last.time?.completed == null
        ) {
          return false;
        }
        const lines = last.content
          .filter((c) => c.type === "text")
          .flatMap((c) => c.text.split(/\r?\n/));

        if (
          !lines.some(
            (line) =>
              line.trim() === "Ralph-Freigabe: #" + r.number + " " + r.head,
          )
        ) {
          return false;
        }
      }

      return true;
    },
    async abort({
      directory,
      sessionID,
      key,
      keys = [],
      startIfMissing = false,
    }) {
      directory = realpathSync(directory);
      const service = await connect(startIfMissing === true);
      const before = await original(service, directory, sessionID);
      const { busy, idle } = before.time;
      for (const attempt of new Set([key, ...keys].filter(Boolean))) {
        await service.client.session.inbox.cancel({
          sessionID,
          inboxID: queueMessageId(sessionID, identifier(attempt)),
        });
      }
      const receipt = await service.client.session.interrupt({
        sessionID,
        resume: false,
      });

      for (const job of await jobs(service.client, sessionID)) {
        await service.client.experimental.job.cancel({ id: job.id });
      }
      let proof = null;
      // The interrupt receipt precedes projection of the terminal session event.
      for (let i = 0; receipt.interrupted && !proof && i < 30; i++) {
        if (i) {
          await delay(100);
        }
        const session = await original(service, directory, sessionID);
        if (session.time.busy !== busy || session.time.archived != null) {
          break;
        }
        const snapshot = interruptProof(
          session,
          await service.api.getGoal(sessionID, directory),
        );

        if (snapshot && snapshot.idle > (idle ?? 0)) {
          const messageID = await lastInterruptMessage(
            service.client,
            sessionID,
          );

          if (messageID) {
            proof = { ...snapshot, messageID };
          }
        }
      }

      return { interrupted: receipt.interrupted, proof };
    },
    async resume({ directory, sessionID, proof, key, text }) {
      identifier(key);
      checkedText(text, 32000);
      directory = realpathSync(directory);
      requireValue(proof?.sessionID === sessionID, "queue_suspended");
      const service = await connect(true);
      await original(service, directory, sessionID);
      const { messageID, ...snapshot } = proof;
      requireValue(/^msg_[a-zA-Z0-9]+$/.test(messageID), "queue_suspended");
      const matches = (session, goal) =>
        isDeepStrictEqual(interruptProof(session, goal), snapshot);

      return service.api.enqueue(
        sessionID,
        text,
        key,
        undefined,
        directory,
        async () => {
          const session = await original(service, directory, sessionID);
          const goal = await service.api.getGoal(sessionID, directory);
          requireValue(
            matches(session, goal) &&
              (await lastInterruptMessage(service.client, sessionID)) ===
                messageID &&
              !(await service.client.session.active())[sessionID] &&
              !(await jobs(service.client, sessionID)).length &&
              !(await service.client.session.inbox.list({ sessionID })).length,
            "queue_suspended",
          );
        },
        matches,
      );
    },
  };
}
