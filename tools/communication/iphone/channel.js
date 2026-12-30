import { setTimeout as delay } from "node:timers/promises";
import {
  allows,
  attention,
  digest,
  labels,
  nativeRoute,
  object,
  openQuestion,
  outcomes,
  request,
  sendOnce,
  serialize,
  string,
} from "./protocol.js";
import { probe, probeMethod, testKey } from "./probe.js";
import { ownsChat, trackReplies } from "./replies.js";
const output = object({ status: string });
const rpc = {
  id: "project.mobile",
  events: {},
  methods: {
    status: { input: object({ sessionID: string }, []), output },
    probe: probeMethod,
    notify: {
      input: object(request.properties, ["sessionID", "id", "event"]),
      output,
    },
  },
};
const policy = {
  id: "ralph.chat",
  events: {},
  methods: { allows },
};

// A quiet chat can outlive several callback renewals. Only the official
// sender decides if a replacement belongs to the same paired phone.
export async function followRenewals(storage, sender, callbackURL) {
  let after;
  do {
    const page = await storage.scan({ prefix: "renewal:", after, limit: 100 });
    for (const { key, value } of page.entries) {
      if (value?.url === callbackURL || !sender.accept(value?.url)) continue;
      await serialize(key, async () => {
        const saved = await storage.get(key);
        if (
          saved?.url === value.url &&
          (await sender.current(saved.url)) === callbackURL
        )
          await storage.set(key, {
            original: saved.original,
            url: callbackURL,
          });
      });
    }
    after = page.next;
  } while (after);
}

export async function mobileChannel(ctx, sender, preferences, signal) {
  const testID =
    "ses_" + testKey(ctx.location.project.id, ctx.location.directory);
  await ctx.session.hook("context", ({ sessionID, tools }) => {
    if (sessionID === testID)
      for (const name of Object.keys(tools)) delete tools[name];
  });
  const owned = async (sessionID) => {
    const s = await ctx.session.get({ sessionID });
    if (ownsChat(ctx, sessionID, s)) return s;
  };
  const accept = (url) =>
    sender.accept(url) && new URL(url).pathname.startsWith("/v2/") ? url : null;
  const reply = await trackReplies(ctx, signal, accept);
  const always = (s) => {
    const n = s?.metadata?.notification;
    return n?.always === true ? accept(n.callbackURL) : null;
  };
  // Follow renewals only through the upstream sender's same-device lookup.
  // Keep the renewed address in its private plugin storage. A server-side
  // session.update would race the phone's toggle and other metadata edits.
  const renewed = async (s, url) => {
    const name = `renewal:${s.id}`;
    const saved = await ctx.storage.get(name);
    const original = digest(url);
    const known = saved?.original === original && accept(saved.url);
    return accept(await sender.current(known || url));
  };
  const remember = (sessionID, expectedURL) => {
    const name = `renewal:${sessionID}`;
    return serialize(name, async () => {
      const session = await owned(sessionID);
      if (!session) return;
      const url = always(session);
      if (!url) return ctx.storage.remove(name);
      if (expectedURL && expectedURL !== url) return;
      const latest = await renewed(session, url);
      const saved = await ctx.storage.get(name);
      const original = digest(url);
      if (latest && (saved?.url !== latest || saved.original !== original))
        await ctx.storage.set(name, { original, url: latest });
      return latest;
    });
  };
  const relay = async (
    s,
    { event, formID, prompt, outcome, idleID, notice },
  ) => {
    const sessionID = s.id;
    const once = accept(prompt?.metadata?.notification?.callbackURL);
    const url = once || always(s);
    if (!url) return "off";
    const route = nativeRoute(
      await preferences(signal),
      sessionID,
      !outcome && attention(event),
    );
    if (route !== "callback") return route;
    const latest = once
      ? accept(await sender.current(url))
      : await remember(sessionID, url);
    if (!latest) return "off";
    if ((await ctx.storage.get(`expired:${sessionID}`)) === digest(latest))
      return "expired";
    if (s.metadata?.ralph && !outcome) {
      const { allowed } = await ctx.rpc(policy).allows({
        sessionID,
        event,
        ...(formID && { formID }),
        ...notice,
      });
      if (!allowed) return "off";
    }
    if (formID && !(await openQuestion(ctx, sessionID, formID, notice)))
      return "off";
    const current = await owned(sessionID);
    if (
      !current ||
      current.metadata?.ralph?.key !== s.metadata?.ralph?.key ||
      (!once && always(current) !== url)
    )
      return "off";
    if (outcome) {
      const active = await reply(current, idleID, outcome);
      if (
        active.prompt?.id !== prompt.id ||
        accept(active.prompt.metadata?.notification?.callbackURL) !== once
      )
        return "off";
    }
    if (signal.aborted) return "off";
    const result = await sender.post(latest, {
      title: current.metadata?.ralph ? "Ralph" : "OpenCode",
      body: outcome ? outcomes[outcome] : labels[event],
      sessionID,
      status: outcome ?? "succeeded",
    });
    if (result.status === 410) {
      await ctx.storage.set(`expired:${sessionID}`, digest(latest));
      return "expired";
    }
    // A disconnected request may already have reached the relay. The
    // upstream sender returns no HTTP status in that case.
    if (!result.sent && !result.status) return "uncertain";
    if (!result.sent)
      throw new Error("OpenCode: Push-Übergabe fehlgeschlagen.");
    return result.preview ? "accepted" : "generic";
  };
  const deliver = (s, notification) =>
    sendOnce(ctx.storage, `mobile:${s.id}`, notification.id, () =>
      relay(s, notification),
    );
  await ctx.rpc.register(rpc, {
    probe: (input) => probe(ctx, owned, deliver, input),
    status: async ({ sessionID }) => {
      if (!sessionID) return { status: "ready" };
      const s = await owned(sessionID);
      if (!s) return { status: "unassigned" };
      const url = always(s);
      if (!url) return { status: "off" };
      const latest = await renewed(s, url);
      if (!latest) return { status: "off" };
      const expired = await ctx.storage.get(`expired:${sessionID}`);
      return { status: expired === digest(latest) ? "expired" : "callback" };
    },
    notify: async ({ sessionID, id, event, formID, reminder }) => {
      const session = await owned(sessionID);
      if (
        !session?.metadata?.ralph ||
        !Object.hasOwn(labels, event) ||
        !/^ralph-[a-f0-9]{40}$/.test(id) ||
        (formID !== undefined &&
          (!/^frm_ralph[a-f0-9]{36}$/.test(formID) ||
            id !== `ralph-${digest(formID).slice(0, 40)}`))
      )
        return { status: "off" };
      const status = await deliver(session, {
        event,
        id: `${id}:${reminder ?? ""}`,
        formID,
        notice: { id, ...(reminder !== undefined && { reminder }) },
      });
      return { status };
    },
  });

  const handle = async ({ type, data, location, id }) => {
    // Durable execution events may omit the location. The session itself
    // always has to match this plugin's project, workspace and directory.
    if (location && location.directory !== ctx.location.directory) return;
    if (type === "session.created") {
      if (data.metadata?.notification?.always) await remember(data.sessionID);
      return;
    }
    if (type === "session.metadata.updated") return remember(data.sessionID);
    if (type === "session.deleted") {
      const key = `renewal:${data.sessionID}`;
      await serialize(key, () => ctx.storage.remove(key));
      return;
    }
    if (type === "form.replied" || type === "form.cancelled") {
      if (data.id?.startsWith("frm_mobile"))
        await probe(
          ctx,
          owned,
          deliver,
          { sessionID: data.sessionID, action: "status" },
          data.id,
        );
      return;
    }
    const form = data.form;
    // Ralph's own initial alert and reminders have durable journal receipts.
    if (
      form &&
      (form.metadata?.kind !== "question" ||
        form.metadata.ralph ||
        form.metadata.mobileTest)
    )
      return;
    if (data.reason === "shutdown") return;
    const sessionID = form?.sessionID ?? data.sessionID;
    if (!sessionID || sessionID === "global") return;
    const s = await owned(sessionID);
    if (!s) return;
    const outcome = form ? undefined : type.split(".").at(-1);
    // The pinned service uses SessionMessage.ID.fromEvent for idle markers.
    const idleID = outcome && id.replace(/^evt_/, "msg_");
    const { prompt } = await reply(s, idleID, outcome);
    if (
      outcome &&
      (!prompt || (await ctx.session.form.list({ sessionID })).length)
    )
      return;
    if (!always(s) && !accept(prompt?.metadata?.notification?.callbackURL))
      return;
    const notice = {
      event: "decision",
      id: form?.id ?? prompt.id,
      formID: form?.id,
      prompt,
      outcome,
      idleID,
    };
    // Ralph-owned cards and notices retry in the worker. For a live image
    // or a human reply retry transient failures only while it is current.
    for (const wait of [0, 10000, 30000]) {
      if (wait) await delay(wait, undefined, { signal });
      try {
        await deliver(s, notice);
        return;
      } catch {
        if (signal.aborted) return;
      }
    }
  };
  void (async () => {
    for await (const event of ctx.event.subscribe({
      types: [
        "session.created",
        "session.metadata.updated",
        "session.deleted",
        "form.created",
        "form.replied",
        "form.cancelled",
        ...Object.keys(outcomes).map((name) => `session.execution.${name}`),
      ],
      signal,
    })) {
      // Neither a slow relay nor an unrelated archived session can stop
      // subsequent events or the durable reply handler in the project plugin.
      void handle(event).catch(() => {});
    }
  })().catch(() => {});
}
