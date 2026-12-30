import { nativeRoute } from "./iphone/protocol.js";

const statuses = new Set([
  "ready",
  "native",
  "callback",
  "generic",
  "accepted",
  "uncertain",
  "expired",
  "off",
  "muted",
  "unassigned",
]);

async function mobile(client, directory, method, input) {
  const { output } = await client.rpc.call({
    location: { directory },
    rpcID: "project.mobile",
    method,
    input,
  });
  if (!statuses.has(output?.status))
    throw new Error("Unbekannter Mobilstatus.");
  return output.status;
}

export async function phoneStatus(client, directory, sessionID, push) {
  try {
    if (sessionID) {
      if (!push) return "unknown";
      const route = nativeRoute(push, sessionID, true);
      if (route !== "callback") return route;
    }
    return await mobile(
      client,
      directory,
      "status",
      sessionID ? { sessionID } : {},
    );
  } catch (error) {
    return error.type === "rpc.unavailable" ? "missing" : "unknown";
  }
}

export async function phoneNotice(client, session, id, event, details) {
  if (!session.metadata?.notification?.always) return "off";
  try {
    return await mobile(client, session.location.directory, "notify", {
      ...details,
      sessionID: session.id,
      id,
      event,
    });
  } catch (error) {
    if (error.type === "rpc.unavailable") {
      const push = await client.experimental.push.get();
      const route = nativeRoute(push, session.id, true);
      if (route !== "callback") return route;
    }
    throw new Error("OpenCode: iPhone-Übergabe noch offen.");
  }
}
