import { createHash } from "node:crypto";

// Keep prompts, links, screenshots, session titles and product data out of
// the custom notifications. Both plugins use the same event vocabulary.
export const labels = {
  start: "Ralph ist gestartet.",
  decision: "Eine Entscheidung ist offen.",
  merge: "Der geprüfte PR wartet auf deinen Merge.",
  test: "Ein Teststand wartet auf deine Rückmeldung.",
  complete: "Im Hauptchat liegt ein Ergebnis vor.",
  blocked: "Ralph braucht deine Hilfe.",
  idle: "Ralph wartet auf eine ausführbare Aufgabe.",
  work: "Ralph hat eine Aufgabe übernommen.",
  pr: "Ein Pull Request ist offen.",
  automation: "Eine optionale Prüfung ist fehlgeschlagen.",
};
export const outcomes = {
  succeeded: "Eine Antwort ist da.",
  failed: "Die Bearbeitung ist fehlgeschlagen.",
  interrupted: "Die Bearbeitung wurde unterbrochen.",
};
export const attention = (event) =>
  ["decision", "merge", "test", "blocked"].includes(event);
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
export const string = { type: "string" };
export const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export const request = object(
  {
    sessionID: string,
    event: string,
    formID: string,
    id: string,
    reminder: { type: "integer", minimum: 0 },
  },
  ["sessionID", "event"],
);
export const allows = {
  input: request,
  output: object({ allowed: { type: "boolean" } }),
};

export async function openQuestion(ctx, sessionID, formID, ralph) {
  try {
    const form = await ctx.session.form.get({ sessionID, formID });
    return (
      form.id === formID &&
      form.sessionID === sessionID &&
      form.state.status === "pending" &&
      form.metadata?.kind === "question" &&
      (!ralph || form.metadata.ralph === true)
    );
  } catch (error) {
    if (error._tag === "Form.NotFoundError" && error.id === formID)
      return false;
    throw error;
  }
}

// A registered iOS client owns its bell, including its decision to be silent.
// The service drops expired pauses and levels when it returns this snapshot.
export function nativeRoute(info, sessionID, needsAttention) {
  if (info.settings.paused) return "muted";
  const wanted = (level = "all") =>
    level === "all" || (level === "attention" && needsAttention);
  const bell = info.sessions[sessionID]?.level;
  const ios = info.devices.filter((device) => device.platform === "ios");
  if (!ios.length) return wanted(bell) ? "callback" : "muted";
  return ios.some(
    (device) =>
      !device.paused &&
      wanted(
        device.sessions[sessionID]?.level ?? bell ?? device.settings.default,
      ),
  )
    ? "native"
    : "muted";
}

// Native clients can render the fields or message snippet in data instead
// of body. Keep just the reference to open the full question in the chat.
export function privatePreview(event, title, category) {
  const { formID, replySessionID, outcome, idleMessageID } = event.data;
  event.title = title;
  if (event.type === "form") {
    event.body = labels[category];
    event.data = { formID, replySessionID, kind: "question", truncated: true };
  } else {
    event.body = outcomes[outcome];
    event.data = { outcome, idleMessageID, truncated: true };
  }
}

// One lane per plugin and session across live reloads. A retry of one
// transport must not replay a successful delivery on the other transport.
const lanes = (globalThis[Symbol.for("project.opencode.notifications")] ??=
  new Map());
export async function serialize(lane, action) {
  const previous = lanes.get(lane);
  const task = Promise.resolve(previous)
    .catch(() => {})
    .then(action);
  lanes.set(lane, task);
  try {
    return await task;
  } finally {
    if (lanes.get(lane) === task) lanes.delete(lane);
  }
}

export function sendOnce(storage, lane, identity, send) {
  // Each transport keeps a tiny independent receipt. A retry on the other
  // transport can be outstanding for arbitrarily many later notifications.
  const key = "receipt:" + digest(JSON.stringify([lane, identity]));
  return serialize(lane, async () => {
    const saved = await storage.get(key);
    if (saved !== undefined) return saved;
    // Reserve before handoff. A process exit or a lost commit leaves the
    // reservation in place. Only a known failure may release it for retry.
    await storage.set(key, "uncertain");
    let status;
    try {
      status = await send();
    } catch (error) {
      await storage.remove(key);
      throw error;
    }
    if (status === "uncertain") return status;
    if (!["accepted", "generic", "submitted"].includes(status)) {
      await storage.remove(key);
      return status;
    }
    try {
      await storage.set(key, status);
      return status;
    } catch {
      return "uncertain";
    }
  });
}
