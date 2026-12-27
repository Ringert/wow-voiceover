import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { signalRead } from "../ralph/signal-activity.mjs";
import { defaultStateDir } from "../signal-bridge/src/service.mjs";

// A Signal question belongs to its original chat. Only use routing metadata
// here; the bridge remains responsible for reading and accepting answers.
export function pendingRound(directory) {
  const state = process.env.SIGNAL_BRIDGE_STATE_DIR || defaultStateDir();
  const pending = signalRead(resolve(directory, state), [], (db) =>
    db
      .prepare(
        `
      SELECT b.thread_id AS sessionID, r.id AS handle,
        json_extract(c.value, '$.remote') AS remote
      FROM requests r JOIN bindings b ON b.id=r.binding_id
      JOIN projects p ON p.id=b.project_id JOIN runtimes t ON t.id=b.runtime_id
      JOIN json_each(p.data, '$.checkouts') c
      WHERE b.active=1 AND b.cwd=? AND r.state IN ('open','received')
        AND json_extract(r.data, '$.blockerKey') GLOB 'grunddesign:*'
        AND json_extract(c.value, '$.cwd')=b.cwd
        AND json_extract(c.value, '$.hostId')=json_extract(t.data, '$.hostId')
    `,
      )
      .all(directory),
  );

  if (!pending.length) {
    return null;
  }
  const remote = execFileSync("git", ["remote", "get-url", "origin"], {
    cwd: directory,
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

  const [round] = pending;
  if (
    pending.length !== 1 ||
    round.remote !== remote ||
    !/^ses_[a-zA-Z0-9]+$/.test(round.sessionID) ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(round.handle)
  ) {
    throw new Error(
      "Offene Designrunde nicht eindeutig. Projekt und Originalchat prüfen.",
    );
  }

  return round;
}

// On a cold service the saved chat is available before the project's agents
// and goal RPC. Recheck on connection and project events, never submit a
// prompt while the pause state is unknown.
async function setupGoal({ api, client }, directory, sessionID) {
  for await (const event of client.event.subscribe({
    types: [
      "agent.updated",
      "config.updated",
      "skill.updated",
      "mcp.status.changed",
    ],
    signal: AbortSignal.timeout(15000),
  })) {
    if (
      event.type !== "server.connected" &&
      event.location?.directory !== directory
    ) {
      continue;
    }

    try {
      const { data } = await client.agent.get({
        agentID: "project_setup",
        location: { directory },
      });

      if (data.mode !== "primary") {
        throw new Error("Setup-Rolle fehlt.");
      }

      return await api.getGoal(sessionID, directory);
    } catch (error) {
      if (
        error._tag !== "AgentNotFoundError" &&
        error.type !== "rpc.unavailable"
      ) {
        throw error;
      }
    }
  }
  throw new Error("Setup-Rolle oder Goal-Status nicht verfügbar.");
}

export async function designSession(root, savedSessionID) {
  const directory = realpathSync(root);
  const round = pendingRound(directory);
  // An open Signal question always takes precedence over a local note.
  let sessionID = round?.sessionID ?? savedSessionID;
  if (!sessionID) {
    return null;
  }

  try {
    const { projectOpenCode } =
      await import("../signal-bridge/src/opencode.mjs");

    const service = await projectOpenCode(true);
    const { api, client } = service;

    async function lookup(id) {
      try {
        return await api.getSession(id);
      } catch (error) {
        // Mini creates a new chat for a missing ID. Never reuse that identity
        // or mistake an unavailable service for a deleted chat.
        if (error?._tag === "SessionNotFoundError" && error.sessionID === id) {
          return null;
        }
        throw error;
      }
    }

    let session = await lookup(sessionID);
    const orphaned = Boolean(round && !session);
    if (orphaned && savedSessionID && savedSessionID !== sessionID) {
      sessionID = savedSessionID;
      session = await lookup(sessionID);
    }
    if (
      session?.id === sessionID &&
      session.location.directory === directory &&
      session.projectID &&
      session.projectID === (await api.getProjectId(directory)) &&
      session.agent === "project_setup" &&
      !session.fork &&
      !session.parentID &&
      session.time.archived == null &&
      !session.revert
    ) {
      // Reattach without a prompt if work is already queued or the user
      // deliberately interrupted the chat. Only an idle chat needs a reminder.
      const goal = await setupGoal(service, directory, sessionID);
      const busy =
        session.outcome === "interrupted" ||
        goal?.status === "paused" ||
        goal?.status === "active" ||
        (await client.session.active())[sessionID] ||
        (await client.session.inbox.list({ sessionID })).length ||
        (await client.session.form.list({ sessionID })).length ||
        (
          await client.experimental.job.list({
            sessionID,
            status: "running",
            descendants: true,
          })
        ).length;

      return {
        sessionID,
        handle: round?.handle,
        busy: Boolean(busy),
        orphaned,
      };
    }
    if (orphaned) {
      return { handle: round.handle, orphaned };
    }
  } catch {
    throw new Error(
      "Ursprünglicher Setup-Chat nicht erreichbar. OpenCode-Dienst und Sitzung prüfen.",
    );
  }

  if (!round) {
    return null;
  }
  throw new Error(
    "Offene Designrunde im ursprünglichen Projektchat fortsetzen. Keine zweite Frage senden.",
  );
}
