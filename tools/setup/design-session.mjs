import { realpathSync } from "node:fs";
import { currentRound } from "../penpot/rounds.mjs";

export function pendingRound(root) {
  return currentRound(realpathSync(root), "setup");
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

async function setupService() {
  const { projectOpenCode } = await import("../runtime/opencode.mjs");
  return projectOpenCode(true);
}

export async function designSession(
  root,
  savedSessionID,
  connect = setupService,
) {
  const directory = realpathSync(root);
  const round = pendingRound(directory);
  const sessionID = round?.sessionID ?? savedSessionID;
  if (!sessionID) {
    return null;
  }

  try {
    const service = await connect();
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

    const session = await lookup(sessionID);
    const orphaned = Boolean(round && !session);
    if (
      session?.id === sessionID &&
      session.location.directory === directory &&
      session.projectID &&
      (!round || round.projectID === session.projectID) &&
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
      return { sessionID: null, handle: round.handle, orphaned, busy: false };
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
