import { realpathSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { prepareClassicChat } from "./classic-chat.mjs";
import { phoneNotice, phoneStatus } from "../communication/mobile.mjs";
import {
  identifier,
  ralphSessionId,
  requireValue,
  text as checkedText,
} from "../runtime/contracts.mjs";
import {
  projectOpenCode,
  queueAccepted,
  queueMessageId,
} from "../runtime/opencode.mjs";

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
  )
    return null;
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

// Only messages admitted by the project plugin can affect Ralph's state.
// The runtime's own queued prompts have type "user" as well.
export function admittedInput(message, repo, sessionID, since) {
  const route = message.metadata?.ralphInput;
  if (
    message.type !== "user" ||
    !/^msg_[a-zA-Z0-9]+$/.test(message.id) ||
    /^msg_[a-f0-9]{64}$/.test(message.id) ||
    message.metadata?.ralphInternal ||
    route?.sessionID !== sessionID ||
    route.repo !== repo ||
    !Number.isSafeInteger(route.at) ||
    route.at < since ||
    typeof message.text !== "string" ||
    !message.text.trim()
  )
    return null;
  return {
    id: message.id,
    text: message.text,
    target: route.target,
    question: route.question,
    epoch: route.epoch,
    mode: route.mode,
    timestamp: route.at,
    receivedAt: route.at,
  };
}

export async function readMessages(client, { sessionID, repo, since, after }) {
  const incoming = [];
  let cursor, latest;
  do {
    const page = await client.message.list({
      sessionID,
      type: "user",
      limit: 50,
      ...(cursor ? { cursor } : { order: "desc" }),
    });
    latest ??= page.data[0]?.id;
    for (const message of page.data) {
      if (message.id === after || message.time.created < since) {
        return { messages: incoming.reverse(), latest };
      }
      const input = admittedInput(message, repo, sessionID, since);
      if (input) incoming.push(input);
    }
    cursor = page.cursor?.next;
  } while (cursor);
  return { messages: incoming.reverse(), latest };
}

export function connectSessions({ connect = projectOpenCode, repo } = {}) {
  const jobs = (client, sessionID) =>
    client.experimental.job.list({
      sessionID,
      status: "running",
      descendants: true,
    });

  async function original(service, directory, sessionID) {
    const session = await service.api.getSession(sessionID);
    checkedSession(session, directory, sessionID);
    requireValue(
      session.projectID &&
        session.projectID === (await service.api.getProjectId(directory)) &&
        (!session.metadata.ralph.repo || session.metadata.ralph.repo === repo),
      "ralph_project_changed",
    );
    return session;
  }

  async function bound({ directory, sessionID }) {
    const service = await connect(true);
    const session = await original(service, realpathSync(directory), sessionID);
    return { ...service, session };
  }

  async function lastInterruptMessage(client, sessionID) {
    const last = (
      await client.message.list({ sessionID, order: "desc", limit: 1 })
    ).data[0];
    return last?.type === "idle" && last.outcome === "interrupted"
      ? last.id
      : null;
  }

  async function markedSessions(api, directory) {
    let cursor;
    const sessions = [];
    do {
      const page = await api.listSessions(directory, cursor);
      sessions.push(
        ...page.items.filter(
          (s) =>
            !s.parentID &&
            !s.fork &&
            s.location.directory === directory &&
            s.metadata?.ralph?.key,
        ),
      );
      cursor = page.nextCursor;
    } while (cursor);
    return sessions;
  }

  async function checkPlugin(client, location) {
    const probe = async () => {
      try {
        const { data } = await client.agent.get({
          agentID: "orchestrator",
          location,
        });
        requireValue(data.mode === "primary", "ralph_agent_unavailable");
        await client.rpc.call({
          location,
          rpcID: "ralph.chat",
          method: "ready",
          input: {},
        });
        return true;
      } catch (error) {
        if (
          error._tag === "AgentNotFoundError" ||
          error.type === "rpc.unavailable"
        )
          return false;
        throw error;
      }
    };
    if (await probe()) return;
    // On the first visit a cold server can answer location.get before loading
    // the project agents and the plugin's RPC registration.
    const until = Date.now() + 30000;
    for (let wait = 100; Date.now() < until; wait = Math.min(1500, wait * 2)) {
      await delay(wait);
      if (await probe()) return;
    }
    throw new Error("OpenCode: Orchestrator oder Ralph-Plugin nicht geladen.");
  }

  async function inspect({ directory, sessionID, decisionFormID }) {
    const { api, client, session } = await bound({ directory, sessionID });
    if (session.time.archived != null)
      return { state: "paused", reason: "archived" };
    if (session.agent !== "orchestrator")
      return { state: "paused", reason: "agent_changed" };
    if (session.revert) return { state: "paused", reason: "revert_pending" };
    const goal = await api.getGoal(sessionID, directory);
    if (goal?.status === "paused")
      return { state: "paused", reason: "goal_paused" };
    if ((await client.session.active())[sessionID])
      return { state: "busy", reason: "running" };
    if (session.outcome === "interrupted")
      return { state: "paused", reason: "interrupted" };
    if ((await jobs(client, sessionID)).length)
      return { state: "busy", reason: "jobs" };
    if ((await client.session.inbox.list({ sessionID })).length)
      return { state: "busy", reason: "queued" };
    const forms = await client.session.form.list({ sessionID });
    // A recheck of owner feedback may coexist with its own single pending
    // decision card. All other prompts and all other forms still wait.
    if (
      forms.length &&
      !(
        decisionFormID &&
        forms.length === 1 &&
        forms[0].id === decisionFormID &&
        forms[0].metadata?.ralph === true &&
        forms[0].metadata.kind === "question"
      )
    )
      return { state: "busy", reason: "form" };
    if (goal?.status === "active")
      return { state: "busy", reason: "goal_active" };
    return { state: "idle" };
  }

  return {
    inspect,
    async findChat({ directory }) {
      const root = realpathSync(directory);
      const service = await connect(true);
      const matches = await markedSessions(service.api, root);
      if (!matches.length) return null;
      requireValue(
        matches.length === 1,
        "Mehrere Ralph-Hauptchats im Projekt. Zuordnung im Setup prüfen.",
      );
      const session = await original(service, root, matches[0].id);
      requireValue(
        session.agent === "orchestrator" &&
          session.time.archived == null &&
          !session.revert &&
          session.metadata.ralph.sourceDirectory === root,
        "ralph_source_changed",
      );
      return {
        sessionID: session.id,
        key: session.metadata.ralph.key,
        projectID: session.projectID,
      };
    },
    async checkChat({ directory, requireUnbound = false, classic, sessionID }) {
      const location = { directory: realpathSync(directory) };
      if (classic) prepareClassicChat(location.directory, classic, repo);
      const { client, api } = await connect(true);
      const projectID = await api.getProjectId(location.directory);
      requireValue(projectID, "ralph_project_changed");
      await checkPlugin(client, location);
      if (requireUnbound) {
        requireValue(
          !(await markedSessions(api, location.directory)).length,
          "Vorhandenen Ralph-Chat im Setup dem Journal zuordnen. Kein neuer Lauf.",
        );
      }
      const push = await client.experimental.push.get().catch(() => null);
      const mobile = await phoneStatus(
        client,
        location.directory,
        sessionID,
        push,
      );
      return { projectID, pushDevices: push?.devices.length ?? null, mobile };
    },
    async ensure({
      directory,
      sourceDirectory = directory,
      key,
      sessionID,
      projectName,
    }) {
      directory = realpathSync(directory);
      const id = ralphSessionId(directory, key);
      requireValue(!sessionID || sessionID === id, "ralph_session_mismatch");
      const service = await connect(true);
      const title =
        "Ralph · " +
        (projectName || repo?.split("/").at(-1) || "Projektentwicklung");
      if (!sessionID) {
        const { data: agent } = await service.client.agent.get({
          agentID: "orchestrator",
          location: { directory },
        });
        const session = await service.client.session.create({
          id,
          agent: "orchestrator",
          model: agent.model,
          title,
          location: { directory },
          metadata: {
            ralph: {
              key,
              repo,
              sourceDirectory: realpathSync(sourceDirectory),
            },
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
      if (
        session.title === "Ralph · Projektentwicklung" &&
        session.title !== title &&
        !session.time.archived &&
        !session.revert
      )
        await service.client.session.update({ sessionID: id, title });
      return { sessionID: id, projectID: session.projectID };
    },
    async sessionMissing({ sessionID }) {
      const { api } = await connect(true);
      try {
        await api.getSession(sessionID);
        return false;
      } catch (error) {
        if (
          error?._tag === "SessionNotFoundError" &&
          error.sessionID === sessionID
        )
          return true;
        throw error;
      }
    },
    async promptAccepted({ directory, sessionID, key, text }) {
      const { client } = await bound({ directory, sessionID });
      return queueAccepted(
        client,
        sessionID,
        queueMessageId(sessionID, identifier(key)),
        checkedText(text, 32000),
      );
    },
    async prompt({
      directory,
      sessionID,
      key,
      text,
      stillCurrent,
      decisionFormID,
    }) {
      directory = realpathSync(directory);
      const { api } = await bound({ directory, sessionID });
      return api.enqueue(
        sessionID,
        checkedText(text, 32000),
        identifier(key),
        undefined,
        directory,
        async () => {
          const status = await inspect({
            directory,
            sessionID,
            decisionFormID,
          });
          requireValue(status.state !== "paused", "queue_suspended");
          requireValue(status.state === "idle", "ralph_session_busy");
          requireValue((await stillCurrent?.()) !== false, "queue_suspended");
        },
      );
    },
    async messages(input) {
      const { client, session } = await bound(input);
      requireValue(
        session.agent === "orchestrator" &&
          session.time.archived == null &&
          !session.revert,
        "ralph_session_suspended",
      );
      return readMessages(client, { ...input, repo });
    },
    async classify(input, prompt) {
      const { client, session } = await bound(input);
      // Session-local generation also supports providers installed only in
      // this project. It neither appends a turn nor invokes tools.
      return (
        await client.session.generate(
          { sessionID: session.id, prompt },
          { signal: AbortSignal.timeout(35000) },
        )
      ).text;
    },
    async form({ directory, sessionID }, definition, create) {
      const { client } = await bound({ directory, sessionID });
      try {
        return await client.session.form.get({
          sessionID,
          formID: definition.id,
        });
      } catch (error) {
        if (error._tag !== "FormNotFoundError" || error.id !== definition.id)
          throw error;
      }
      if (!create) return null;
      await client.session.form.create(definition);
      return client.session.form.get({ sessionID, formID: definition.id });
    },
    async closeForm(session, formID) {
      const { client } = await bound(session);
      const forms = await client.session.form.list({
        sessionID: session.sessionID,
      });
      if (
        forms.some(
          (item) => item.id === formID && item.metadata?.ralph === true,
        )
      ) {
        await client.session.form.cancel({
          sessionID: session.sessionID,
          formID,
        });
      }
    },
    async notifyCard(input, id, event, formID) {
      const { client, session } = await bound(input);
      return phoneNotice(client, session, id, event, { formID });
    },
    async notify({ directory, sessionID }, id, event, clear = false, details) {
      const { client, session } = await bound({ directory, sessionID });
      const native = client.rpc.call({
        location: { directory },
        rpcID: "ralph.chat",
        method: "notify",
        input: { sessionID, id, event, clear, ...details },
      });
      if (clear) return native;
      const results = await Promise.allSettled([
        native,
        phoneNotice(client, session, id, event, details),
      ]);
      for (const result of results)
        if (result.status === "rejected") throw result.reason;
      if (results[0].value?.output?.status === "uncertain") return "uncertain";
      return results[1].value;
    },
    async announce({ directory, sessionID }, notice, stillCurrent) {
      const { client } = await bound({ directory, sessionID });
      const id = queueMessageId(sessionID, notice.messageKey);
      const text =
        "Ralph-Status. Gib nur diese Meldung lesbar im Hauptchat wieder. Keine Werkzeuge, keine Aktion oder Freigabe. Daten: " +
        JSON.stringify(notice.text);
      const status = await inspect({ directory, sessionID });
      if (status.state !== "idle" || !stillCurrent()) return false;
      const result = await client.session.synthetic({
        sessionID,
        id,
        text,
        description: "Ralph · Status",
        metadata: { ralphInternal: true },
        delivery: "queue",
      });
      requireValue(
        result.id === id &&
          result.sessionID === sessionID &&
          result.payload.text === text,
        "ralph_notice_mismatch",
      );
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
      const inbox = await service.client.session.inbox.list({ sessionID });
      for (const attempt of new Set([key, ...keys].filter(Boolean))) {
        const inboxID = queueMessageId(sessionID, identifier(attempt));
        if (inbox.some((row) => row.id === inboxID))
          await service.client.session.inbox.cancel({ sessionID, inboxID });
      }
      const receipt = await service.client.session.interrupt({
        sessionID,
        resume: false,
      });
      for (const job of await jobs(service.client, sessionID)) {
        await service.client.experimental.job.cancel({ id: job.id });
      }
      let proof = null;
      for (let i = 0; receipt.interrupted && !proof && i < 30; i++) {
        if (i) await delay(100);
        const session = await original(service, directory, sessionID);
        if (session.time.busy !== busy || session.time.archived != null) break;
        const snapshot = interruptProof(
          session,
          await service.api.getGoal(sessionID, directory),
        );
        if (snapshot && snapshot.idle > (idle ?? 0)) {
          const messageID = await lastInterruptMessage(
            service.client,
            sessionID,
          );
          if (messageID) proof = { ...snapshot, messageID };
        }
      }
      return { interrupted: receipt.interrupted, proof };
    },
    async resume({ directory, sessionID, proof, key, text, stillCurrent }) {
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
        checkedText(text, 32000),
        identifier(key),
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
          requireValue((await stillCurrent?.()) !== false, "queue_suspended");
        },
        matches,
      );
    },
  };
}
