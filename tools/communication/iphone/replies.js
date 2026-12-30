import { serialize } from "./protocol.js";

export function ownsChat(ctx, sessionID, session) {
  return (
    session.id === sessionID &&
    !session.parentID &&
    !session.fork &&
    !session.revert &&
    session.time.archived == null &&
    session.projectID === ctx.location.project.id &&
    session.location.directory === ctx.location.directory &&
    session.location.workspaceID === ctx.location.workspaceID &&
    (!session.metadata?.ralph || session.agent === "orchestrator")
  );
}

function delegatedChild(part) {
  if (
    part.type === "tool" &&
    part.name === "subagent" &&
    part.state.status === "completed" &&
    part.state.metadata?.status === "running"
  )
    return part.state.metadata.sessionID;
}

function admitted(item, sessionID, ralph) {
  return (
    !item.metadata?.ralphInternal &&
    !/^msg_[a-f0-9]{64}$/.test(item.id) &&
    (!ralph || item.metadata?.ralphInput?.sessionID === sessionID)
  );
}

// Several requests can be waiting in the same chat. Only the matching
// child report can resume an earlier request across an idle boundary.
function replay(messages, sessionID, ralph, seed) {
  const pending = new Map(seed?.pending);
  let prompt = seed?.prompt;
  let direct = seed?.direct;
  for (const item of messages) {
    if (item.type === "user") {
      prompt = admitted(item, sessionID, ralph) ? item : undefined;
      direct = true;
    } else if (item.type === "idle") {
      if (item.outcome === "interrupted") pending.clear();
      else if (item.outcome === "failed")
        for (const [child, owner] of pending)
          if (owner?.id === prompt?.id) pending.delete(child);
      prompt = undefined;
      direct = false;
    } else if (item.type === "synthetic") {
      const child =
        item.metadata?.source === "subagent" && item.metadata.childID;
      const owner = pending.get(child);
      pending.delete(child);
      // An internal prompt or a different request in this execution
      // cannot borrow a one-shot address from a background report.
      prompt = direct && prompt?.id !== owner?.id ? undefined : owner;
    } else if (item.type === "assistant") {
      for (const part of item.content ?? []) {
        const child = delegatedChild(part);
        if (child) pending.set(child, prompt);
      }
    }
  }
  return { prompt, direct, pending };
}

// A handler may run after an unrelated child has already resumed the chat.
// Only a known report can extend a completed reply's notification window.
function resumedByChild(messages, end, pending) {
  const next = messages[end + 1];
  if (
    next.type !== "synthetic" ||
    next.metadata?.source !== "subagent" ||
    !pending.has(next.metadata.childID)
  )
    return false;
  for (let i = end + 2; i < messages.length; i++) {
    const item = messages[i];
    if (
      item.type === "user" ||
      (item.type === "idle" && item.outcome === "interrupted")
    )
      return false;
  }
  return true;
}

export function replyContext(
  messages,
  sessionID,
  ralph,
  idleID,
  { seed, outcome } = {},
) {
  const end = idleID
    ? messages.findLastIndex((item) => item.id === idleID)
    : messages.length;
  const idle = messages[end];
  if (
    idleID &&
    (idle?.type !== "idle" || (outcome && idle.outcome !== outcome))
  )
    return {};
  const { prompt, pending } = replay(
    idleID ? messages.slice(0, end) : messages,
    sessionID,
    ralph,
    seed,
  );
  if (!prompt) return {};
  if (!idle) return { prompt };
  const latest = end === messages.length - 1;
  if (idle.outcome !== "succeeded" || !pending.size)
    return latest ? { prompt } : {};
  for (const owner of pending.values()) {
    if (owner?.id === prompt.id) return {};
  }
  if (!latest && !resumedByChild(messages, end, pending)) return {};
  return { prompt, separate: true };
}

// session.context starts at the last completed compaction. Carry only the
// outstanding assignments across it, never message text, files or titles.
// The native plugin needs only IDs. Only the callback plugin keeps a valid
// single-use address in its own private store.
function snapshot({ prompt, direct, pending }, accept) {
  const reference = (item) => {
    if (!item) return null;
    const callbackURL = accept?.(item.metadata?.notification?.callbackURL);
    if (!callbackURL) return { id: item.id };
    return { id: item.id, metadata: { notification: { callbackURL } } };
  };
  return {
    prompt: reference(prompt),
    direct: Boolean(direct),
    pending: Array.from(pending, ([child, owner]) => [child, reference(owner)]),
  };
}

export async function trackReplies(ctx, signal, accept) {
  const key = (id) => `replies:${id}`;
  const restore = async (session, [first]) => {
    if (first?.type !== "compaction" || first.status !== "completed") return;
    const saved = await ctx.storage.get(key(session.id));
    if (saved?.ralphKey === (session.metadata?.ralph?.key ?? null))
      return saved.windows[first.id];
  };
  const save = ({ sessionID }) =>
    serialize(key(sessionID), async () => {
      const session = await ctx.session.get({ sessionID });
      if (!ownsChat(ctx, sessionID, session)) return;
      const messages = await ctx.session.context({ sessionID });
      const boundary = messages.at(-1);
      if (boundary?.type !== "compaction" || boundary.status !== "running")
        return;
      const seed = await restore(session, messages);
      const state = replay(messages, sessionID, session.metadata?.ralph, seed);
      // If this summary fails, the previous window must still work.
      const windows = seed ? { [messages[0].id]: seed } : {};
      if (state.prompt || state.pending.size)
        windows[boundary.id] = snapshot(state, accept);
      await ctx.storage.set(key(sessionID), {
        ralphKey: session.metadata?.ralph?.key ?? null,
        windows,
      });
    });
  // The hook runs before summary generation. A precomputed summary can
  // skip generation, so also observe the start of the actual compaction.
  await ctx.session.hook("compaction", (event) => save(event).catch(() => {}));
  void (async () => {
    for await (const event of ctx.event.subscribe({
      types: ["session.compaction.started", "session.deleted"],
      signal,
    })) {
      if (event.location && event.location.directory !== ctx.location.directory)
        continue;
      if (event.type === "session.compaction.started")
        await save(event.data).catch(() => {});
      else {
        const name = key(event.data.sessionID);
        await serialize(name, () => ctx.storage.remove(name)).catch(() => {});
      }
    }
  })().catch(() => {});
  return async (session, idleID, outcome) => {
    const messages = await ctx.session.context({ sessionID: session.id });
    return replyContext(messages, session.id, session.metadata?.ralph, idleID, {
      seed: await restore(session, messages),
      outcome,
    });
  };
}
