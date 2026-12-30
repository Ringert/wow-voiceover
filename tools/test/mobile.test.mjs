import assert from "node:assert/strict";
import { EventEmitter, on } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import projectPlugin from "../../.opencode/plugins/ralph/index.js";
import {
  followRenewals,
  mobileChannel,
} from "../communication/iphone/channel.js";
import { installMobile, mobilePath } from "../communication/iphone/install.mjs";
import {
  probe,
  testKey,
  testPermissions,
} from "../communication/iphone/probe.js";
import {
  nativeRoute,
  openQuestion,
  privatePreview,
  sendOnce,
} from "../communication/iphone/protocol.js";
import { replyContext, trackReplies } from "../communication/iphone/replies.js";
import { phoneNotice, phoneStatus } from "../communication/mobile.mjs";
import { connectSessions } from "../ralph/session.mjs";
import { ralphSessionId } from "../runtime/contracts.mjs";
import { provision } from "../setup/mobile.mjs";

const humanInput = (...args) => replyContext(...args).prompt;

function memory() {
  const rows = new Map();
  return {
    get: async (key) => structuredClone(rows.get(key)),
    set: async (key, value) => rows.set(key, structuredClone(value)),
    remove: async (key) => rows.delete(key),
    scan: async ({ prefix, after, limit }) => {
      const keys = [...rows.keys()]
        .sort()
        .filter((key) => key.startsWith(prefix) && (!after || key > after));
      const entries = keys
        .slice(0, limit)
        .map((key) => ({ key, value: structuredClone(rows.get(key)) }));
      return {
        entries,
        next: keys.length > limit ? entries.at(-1).key : undefined,
      };
    },
  };
}

test("Die iPhone-Erweiterung erhält fremde Dateien und verwirft ungeprüfte Archive", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "opencode-install-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const base = join(home, "config");
  const destination = join(base, "opencode/plugins/project-mobile");
  let downloads = 0;
  const attempt = () =>
    installMobile({
      destination,
      load: () => {
        downloads++;
        return Buffer.from("kein Paket");
      },
    });
  await assert.rejects(attempt(), /Prüfsumme/);
  assert.equal(existsSync(destination), false);
  mkdirSync(destination);
  const original = join(destination, "index.js");
  writeFileSync(original, "bestehende Erweiterung");
  await assert.rejects(attempt(), /vorhandene/);
  assert.equal(readFileSync(original, "utf8"), "bestehende Erweiterung");
  rmSync(destination, { recursive: true });
  symlinkSync(home, destination);
  await assert.rejects(attempt(), /vorhandene/);
  unlinkSync(destination);
  chmodSync(base, 0o777);
  await assert.rejects(attempt(), /vorhandene/);
  assert.equal(downloads, 1);
});

test("Paket in wirksamer Konfiguration oder am Standardstandort verhindert Doppelinstallation", async () => {
  const configured = [];
  const loaded = [];
  const client = {
    config: {
      get: ({ location }) =>
        location.directory === "/project"
          ? [{ info: { plugins: configured } }]
          : [],
    },
    agent: { list: () => [] },
    plugin: {
      list: ({ location }) => ({
        data: location.directory === "/home" ? loaded : [],
      }),
    },
  };
  const install = () =>
    provision(client, ["/project", "/home"], () =>
      assert.fail("Konflikt übergangen"),
    );
  for (const entry of [
    "opencode-mobile-notifications@0.1.2",
    {
      package:
        "github:anomalyco/opencode-ios#main::path:packages/notify-plugin",
    },
  ]) {
    configured.push(entry);
    await assert.rejects(install(), /zweite Installation/);
    configured.pop();
  }
  const plugin = {
    id: "opencode-notify-callback",
    source: { type: "local", path: "/other" },
  };
  loaded.push(plugin);
  await assert.rejects(install(), /zweite Installation/);
  plugin.source.path = mobilePath();
  loaded.push(plugin);
  await assert.rejects(install(), /zweite Installation/);
});

test("Eigene iOS-Regeln und Pausen gehen dem Callback vor, Android bleibt unabhängig", () => {
  const ios = {
    platform: "ios",
    settings: { default: "attention" },
    sessions: {},
  };
  const info = {
    settings: { paused: false },
    sessions: {},
    devices: [{ platform: "android" }],
  };
  const route = (attention = true) => nativeRoute(info, "s", attention);
  assert.equal(route(false), "callback");
  info.sessions.s = { level: "attention" };
  assert.equal(route(false), "muted");
  assert.equal(route(), "callback");
  info.devices.push(ios);
  assert.equal(route(), "native");
  assert.equal(route(false), "muted");
  info.sessions.s.level = "all";
  assert.equal(route(false), "native");
  ios.sessions.s = { level: "none" };
  assert.equal(route(), "muted");
  info.sessions.s.level = "none";
  ios.sessions.s.level = "all";
  assert.equal(route(), "native");
  ios.paused = true;
  assert.equal(route(), "muted");
  info.devices.push({ ...ios, paused: false });
  assert.equal(route(), "native");
  info.settings.paused = true;
  assert.equal(route(), "muted");
});

test("Nur die letzte zugelassene Eingabe vor genau diesem Abschluss zählt", () => {
  const prompt = {
    type: "user",
    id: "msg_iOS",
    metadata: { ralphInput: { sessionID: "s" } },
  };
  const idle = { type: "idle", id: "msg_done" };
  const history = [prompt, { type: "assistant" }, idle];
  assert.equal(humanInput(history, "s", true, idle.id), prompt);
  assert.equal(humanInput(history, "other", true, idle.id), undefined);
  assert.equal(humanInput(history, "s", true, "missing"), undefined);
  assert.equal(humanInput([...history, prompt], "s", true, idle.id), undefined);
  assert.equal(humanInput([prompt, idle], "s", true), undefined);
  for (const internal of [
    { type: "synthetic" },
    { ...prompt, id: "msg_" + "f".repeat(64) },
    { ...prompt, metadata: { ...prompt.metadata, ralphInternal: true } },
  ]) {
    assert.equal(
      humanInput([prompt, internal, idle], "s", true, idle.id),
      undefined,
    );
    assert.equal(humanInput([prompt, internal], "s", false), undefined);
  }
  const event = {
    type: "form",
    title: "privat",
    body: "privat",
    data: {
      formID: "id",
      replySessionID: "s",
      fields: [{ title: "privat" }],
      inlineReply: true,
    },
  };
  privatePreview(event, "Ralph", "decision");
  assert.equal(JSON.stringify(event).includes("privat"), false);
  assert.deepEqual(event.data, {
    formID: "id",
    replySessionID: "s",
    kind: "question",
    truncated: true,
  });
});

test("Erst die Antwort nach dem letzten zugehörigen Fachbericht schließt den Nutzerauftrag ab", () => {
  const prompt = {
    type: "user",
    id: "msg_user",
    metadata: {
      notification: { callbackURL: "only-this-request" },
      ralphInput: { sessionID: "s" },
    },
  };
  const delegate = (childID) => ({
    type: "assistant",
    content: [
      {
        type: "tool",
        name: "subagent",
        state: {
          status: "completed",
          metadata: { sessionID: childID, status: "running" },
        },
      },
    ],
  });
  const report = (childID) => ({
    type: "synthetic",
    metadata: { source: "subagent", childID, state: "completed" },
  });
  const idle = (id, outcome = "succeeded") => ({ type: "idle", id, outcome });
  const result = (messages) =>
    humanInput(messages, "s", true, messages.at(-1).id);
  const started = [prompt, delegate("ses_A"), delegate("ses_B")];
  const waiting = [...started, idle("first")];
  assert.equal(result(waiting), undefined);
  assert.equal(result([...started, idle("failed", "failed")]), prompt);
  const partial = [...waiting, report("ses_B"), idle("second")];
  assert.equal(result(partial), undefined);
  const final = [
    ...partial,
    report("ses_A"),
    { type: "assistant" },
    idle("final"),
  ];
  assert.equal(result(final), prompt);
  assert.equal(result([...final, report("ses_A"), idle("later")]), undefined);
  assert.equal(result([...partial, report("other"), idle("wrong")]), undefined);
  assert.equal(
    result([...partial, { type: "synthetic" }, idle("unrelated")]),
    undefined,
  );
  assert.equal(
    result([
      ...partial,
      { type: "user", id: "msg_internal" },
      report("ses_A"),
      idle("auto"),
    ]),
    undefined,
  );
  assert.equal(
    result([prompt, delegate("ses_A"), report("ses_A"), idle("fast")]),
    prompt,
  );
  assert.equal(humanInput([...partial, report("ses_A")], "s", true), prompt);
});

test("Eine Zwischenfrage übernimmt weder die Fachaufträge noch die einmalige Adresse eines früheren Auftrags", () => {
  const prompt = (id) => ({
    type: "user",
    id: `msg_${id}`,
    metadata: {
      notification: { callbackURL: `address-${id}` },
      ralphInput: { sessionID: "s" },
    },
  });
  const history = [];
  const start = (id) =>
    history.push({
      type: "assistant",
      content: [
        {
          type: "tool",
          name: "subagent",
          state: {
            status: "completed",
            metadata: { status: "running", sessionID: id },
          },
        },
      ],
    });
  const report = (childID) =>
    history.push({
      type: "synthetic",
      metadata: { source: "subagent", childID, state: "completed" },
    });
  const finish = (expected, outcome = "succeeded") => {
    const id = `msg_end${history.length}`;
    history.push({ type: "assistant" }, { type: "idle", id, outcome });
    for (const ralph of [true, false])
      assert.equal(humanInput(history, "s", ralph, id), expected);
  };
  const a = prompt("A");
  const b = prompt("B");
  const c = prompt("C");
  history.push(a);
  start("ses_A");
  finish();
  history.push(b);
  finish(b);
  history.push(c);
  start("ses_C");
  finish();
  history.push({ ...prompt("internal"), metadata: { ralphInternal: true } });
  finish();
  report("ses_A");
  assert.equal(humanInput(history, "s", true), a);
  start("ses_A2");
  finish();
  report("ses_C");
  finish(c);
  report("ses_A2");
  finish(a);
  report("ses_A2");
  finish();
  history.push(prompt("stopped"));
  start("ses_stop");
  finish(history.at(-2), "interrupted");
  report("ses_stop");
  finish();
});

// The service can append A's report before B's notification handler reads
// the history, or while it is checking forms or device preferences.
function reportFixture(when) {
  const sessionID = "s";
  const location = { directory: "/project", project: { id: "p" } };
  const session = { id: sessionID, projectID: "p", location, time: {} };
  const url = "https://example.invalid/v2/notify/";
  const input = (id) => ({
    type: "user",
    id: "msg_" + id,
    metadata: { notification: { callbackURL: url + id } },
  });
  const idle = (id) => ({
    type: "idle",
    id: "msg_" + id,
    outcome: "succeeded",
  });
  const history = [
    input("A"),
    {
      type: "assistant",
      content: [
        {
          type: "tool",
          name: "subagent",
          state: {
            status: "completed",
            metadata: { status: "running", sessionID: "child" },
          },
        },
      ],
    },
    idle("waiting"),
    input("B"),
    { type: "assistant" },
    idle("answerB"),
  ];
  const report = {
    type: "synthetic",
    metadata: { source: "subagent", childID: "child" },
  };
  const complete = () => history.push({ type: "assistant" }, idle("answerA"));
  const advance = () => {
    if (history.at(-1)?.id !== "msg_answerB") return;
    if (when === "during") history.push(report);
    if (when === "archived") session.time.archived = 1;
    if (when === "superseded") history.push(input("C"));
    if (when === "unknown")
      history.push({
        ...report,
        metadata: { source: "subagent", childID: "different" },
      });
    if (when === "interrupted")
      history.push(report, { ...idle("stop"), outcome: "interrupted" });
  };
  if (when === "before") {
    history.push(report);
    complete();
  }
  return { session, location, url, advance, complete, history };
}

async function concurrentReport(lane, when) {
  const { session, location, url, advance, complete, history } =
    reportFixture(when);
  const sessionID = session.id;
  const bus = new EventEmitter();
  const emit = (id) =>
    bus.emit("event", {
      type: "session.execution.succeeded",
      id: "evt_" + id,
      data: { sessionID },
    });
  const deliveries = [];
  let hook;
  const ctx = {
    location,
    storage: memory(),
    rpc: { register() {} },
    event: {
      async *subscribe({ types, signal }) {
        for await (const [event] of on(bus, "event", { signal }))
          if (types.includes(event.type)) yield event;
      },
    },
    session: {
      hook() {},
      get: async () => structuredClone(session),
      context: async () => [...history],
      form: {
        list: async () => {
          if (lane === "native") advance();
          return [];
        },
      },
    },
    experimental: {
      push: {
        hook: (_, handler) => {
          hook = handler;
        },
        send: async ({ sessionID, body }) => deliveries.push([sessionID, body]),
      },
    },
  };
  const controller = new AbortController();
  const sender = {
    accept: (address) => address?.startsWith(url),
    current: async (address) => address,
    post: async (address) => {
      deliveries.push(address.slice(url.length));
      return { status: 204, sent: true, preview: true };
    },
  };
  const preferences = async () => {
    advance();
    return { settings: {}, devices: [], sessions: {} };
  };
  const stop =
    lane === "native"
      ? await projectPlugin.setup(ctx)
      : await mobileChannel(ctx, sender, preferences, controller.signal);
  const skipped = async (id) => {
    const event = {
      type: "turn",
      directory: location.directory,
      sessionID,
      data: { outcome: "succeeded", idleMessageID: "msg_" + id },
      skip: false,
    };
    await hook(event);
    return event.skip;
  };
  try {
    emit("answerB");
    // Let the in-memory handler drain, then replay the same event.
    await setImmediate();
    const first = [...deliveries];
    emit("answerB");
    await setImmediate();
    assert.deepEqual(deliveries, first);
    if (hook) assert.equal(await skipped("answerB"), true);
    if (when === "during") complete();
    if (when === "during" || when === "before") {
      emit("answerA");
      await setImmediate();
      if (hook) assert.equal(await skipped("answerA"), false);
    }
    return deliveries;
  } finally {
    controller.abort();
    stop?.();
  }
}

for (const lane of ["native", "callback"])
  test(`Auch bei gleichzeitigem Fachbericht kommt die Meldung zur Zwischenantwort genau einmal (${lane})`, async () => {
    for (const when of ["during", "before"])
      assert.deepEqual(
        await concurrentReport(lane, when),
        lane === "native" ? [["s", "Eine Antwort ist da."]] : ["B", "A"],
        when,
      );
    for (const when of ["superseded", "archived", "unknown", "interrupted"])
      assert.deepEqual(await concurrentReport(lane, when), [], when);
  });

test("Offene Fachaufträge überstehen Kürzung, Fehlversuch und Neuladen ohne Chatinhalt im Pluginspeicher", async () => {
  for (const mobile of [false, true]) {
    const sessionID = "s";
    const location = { directory: "/project", project: { id: "p" } };
    const session = {
      id: sessionID,
      projectID: "p",
      location,
      time: {},
      agent: "orchestrator",
      metadata: { ralph: { key: "current" } },
    };
    const original = {
      type: "user",
      id: "msg_A",
      text: "privat",
      files: ["privat"],
      metadata: {
        ralphInput: { sessionID, other: "privat" },
        notification: { callbackURL: "phone-A", other: "privat" },
      },
    };
    const delegate = (childID) => ({
      type: "tool",
      name: "subagent",
      state: {
        status: "completed",
        metadata: { status: "running", sessionID: childID },
      },
    });
    const report = (childID) => ({
      type: "synthetic",
      metadata: { source: "subagent", childID },
    });
    const compact = (id, status = "running") => ({
      type: "compaction",
      id,
      status,
    });
    const idle = { type: "idle", id: "msg_idle", outcome: "succeeded" };
    let history = [
      original,
      { type: "assistant", content: [delegate("one"), delegate("two")] },
      compact("first"),
    ];
    let save;
    const ctx = {
      location,
      storage: memory(),
      event: { async *subscribe() {} },
      session: {
        get: async () => session,
        context: async () => history,
        hook: (name, fn) => {
          assert.equal(name, "compaction");
          save = fn;
        },
      },
    };
    const connect = () =>
      trackReplies(
        ctx,
        new AbortController().signal,
        mobile ? (url) => url === "phone-A" && url : undefined,
      );
    await connect();
    await save({ sessionID });
    const bytes = JSON.stringify(await ctx.storage.get("replies:s"));
    assert.equal(bytes.includes("privat"), false);
    assert.equal(bytes.includes("phone-A"), mobile);
    history = [compact("first", "completed"), idle, report("one"), idle];
    const reply = await connect();
    assert.deepEqual(await reply(session, idle.id), {});
    history.push(compact("failed"));
    await save({ sessionID });
    history.at(-1).status = "failed";
    history.push(compact("second"));
    await save({ sessionID });
    history = [
      compact("second", "completed"),
      report("two"),
      { type: "assistant" },
      idle,
    ];
    const reload = await connect();
    const { prompt } = await reload(session, idle.id);
    assert.equal(prompt.id, original.id);
    assert.equal(
      prompt.metadata?.notification?.callbackURL,
      mobile ? "phone-A" : undefined,
    );
    history[0].id = "unknown";
    assert.deepEqual(await reload(session, idle.id), {});
    history[0].id = "second";
    session.metadata.ralph.key = "other";
    assert.deepEqual(await reload(session, idle.id), {});
  }
});

test("Ein fehlender Versandbeleg darf die Übergabe nach einem Neustart nicht verdoppeln", async () => {
  for (const [lane, status] of [
    ["native:s", "submitted"],
    ["mobile:s", "accepted"],
  ]) {
    const storage = memory();
    let deliveries = 0;
    const send = async () => {
      deliveries++;
      return status;
    };
    const broken = {
      ...storage,
      set: async (...args) => {
        if (deliveries) throw new Error("Beleg verloren");
        return storage.set(...args);
      },
    };
    assert.equal(await sendOnce(broken, lane, "first", send), "uncertain");
    assert.equal(await sendOnce(storage, lane, "first", send), "uncertain");
    assert.equal(deliveries, 1);
    await assert.rejects(sendOnce(broken, lane, "next", send), /Beleg/);
    assert.equal(deliveries, 1);
    assert.equal(await sendOnce(storage, lane, "next", send), status);
    assert.equal(deliveries, 2);
  }
});

test("Andere Meldungen verdrängen weder offene noch erfolgreiche Versandbelege", async () => {
  const storage = memory();
  for (const status of ["submitted", "accepted", "generic", "uncertain"]) {
    const lane = "test:" + status;
    let attempts = 0;
    const send = () =>
      sendOnce(storage, lane, "original", async () => {
        attempts++;
        return status;
      });
    assert.equal(await send(), status);
    for (let i = 0; i < 80; i++)
      await sendOnce(storage, lane, `other:${i}`, async () => "accepted");
    assert.equal(await send(), status);
    assert.equal(attempts, 1);
  }
});

test("Langfristige Erneuerung folgt nur dem vom Sender zugeordneten Gerät", async () => {
  const storage = memory();
  for (let n = 0; n < 107; n++)
    await storage.set("renewal:" + n, { original: "one", url: "a" });
  await storage.set("renewal:other", { original: "other", url: "x" });
  const sender = {
    accept: (url) => url,
    current: (url) => ({ a: "b", b: "c" })[url] ?? url,
  };
  await followRenewals(storage, sender, "b");
  await followRenewals(storage, sender, "c");
  for (let n = 0; n < 107; n++)
    assert.deepEqual(await storage.get("renewal:" + n), {
      original: "one",
      url: "c",
    });
  assert.equal((await storage.get("renewal:other")).url, "x");
});

test("Parallele Übergaben, Wiederanlauf und Fehler wiederholen nur den fehlenden Weg", async () => {
  const directory = import.meta.dirname;
  const key = "test";
  const sessionID = ralphSessionId(directory, key);
  const session = {
    id: sessionID,
    location: { directory },
    projectID: "p",
    metadata: { ralph: { key }, notification: { always: true } },
  };
  const api = { getSession: () => session, getProjectId: () => "p" };
  const storage = memory();
  const counts = { "ralph.chat": 0, "project.mobile": 0 };
  let failed = "project.mobile";
  let lost;
  const client = {
    rpc: {
      call: async ({ rpcID, input }) => {
        assert.equal(input.sessionID, sessionID);
        const status = await sendOnce(
          storage,
          rpcID,
          `${input.id}:${input.reminder}`,
          async () => {
            counts[rpcID]++;
            if (failed === rpcID) throw new Error("offline");
            if (lost === rpcID) return "uncertain";
            return rpcID === "ralph.chat" ? "submitted" : "accepted";
          },
        );
        return { output: { status } };
      },
    },
  };
  const send = (reminder) =>
    connectSessions({ connect: async () => ({ api, client }) }).notify(
      { directory, sessionID },
      "id",
      "merge",
      false,
      { reminder },
    );
  await assert.rejects(send(10), /iPhone/);
  failed = null;
  await Promise.all([send(10), send(10), send(10)]);
  assert.deepEqual(counts, { "ralph.chat": 1, "project.mobile": 2 });
  failed = "ralph.chat";
  await assert.rejects(send(11), /offline/);
  failed = null;
  assert.equal(await send(11), "accepted");
  assert.deepEqual(counts, { "ralph.chat": 3, "project.mobile": 3 });
  lost = "ralph.chat";
  failed = "project.mobile";
  await assert.rejects(send(12), /iPhone/);
  failed = null;
  assert.equal(await send(12), "uncertain");
  assert.deepEqual(counts, { "ralph.chat": 4, "project.mobile": 5 });
  lost = "project.mobile";
  assert.equal(await send(13), "uncertain");
  assert.equal(await send(13), "uncertain");
  assert.deepEqual(counts, { "ralph.chat": 5, "project.mobile": 6 });
  client.rpc.call = async () => {
    throw Object.assign(new Error(), { type: "rpc.unavailable" });
  };
  client.experimental = {
    push: { get: async () => ({ settings: { paused: true } }) },
  };
  assert.equal(await phoneStatus(client, directory), "missing");
  assert.equal(await phoneNotice(client, session, "id", "merge"), "muted");
  delete session.metadata.notification;
  assert.equal(await phoneNotice(client, session, "id", "merge"), "off");
});

function fixture() {
  const location = { project: { id: "p" }, directory: "/example" };
  const key = testKey(location.project.id, location.directory);
  const sessionID = `ses_${key}`;
  const session = {
    id: sessionID,
    agent: "project_setup",
    permissions: testPermissions,
    metadata: { mobileTest: key },
  };
  let card;
  const history = [];
  const sent = [];
  const ctx = {
    location,
    storage: memory(),
    session: {
      context: async () => history,
      prompt: async (input) => {
        history.push({ ...input, type: "user" });
        return { sessionID, id: input.id };
      },
      form: {
        list: () => (card?.state.status === "pending" ? [card] : []),
        create: (info) => {
          card = { ...info, state: { status: "pending" } };
        },
        get: async ({ formID }) => {
          if (card?.id !== formID)
            throw { _tag: "Form.NotFoundError", id: formID };
          return card;
        },
      },
    },
  };
  const deliver = async (_, { formID }) => {
    assert.ok(await openQuestion(ctx, sessionID, formID, false));
    sent.push(formID);
    return "accepted";
  };
  return {
    history,
    sent,
    ctx,
    session,
    sessionID,
    action: (action = "status", eventID) =>
      probe(ctx, () => session, deliver, { sessionID, action }, eventID),
    answer: (received) => {
      card.state = { status: "answered", answer: { received } };
    },
    forget: () => {
      card = undefined;
    },
  };
}

test("Mobilstatus erzeugt keine Karte, verlorene Historie braucht eine eigene neue Runde", async () => {
  const f = fixture();
  assert.equal((await f.action()).round, 0);
  await assert.rejects(f.action("repeat"), /Zuerst/);
  const first = await Promise.all([f.action("test"), f.action("test")]);
  assert.deepEqual(first[0], first[1]);
  assert.equal(f.sent.length, 1);
  assert.equal(await openQuestion(f.ctx, f.sessionID, f.sent[0], true), false);
  f.forget();
  assert.equal(await openQuestion(f.ctx, f.sessionID, f.sent[0], false), false);
  assert.equal((await f.action()).testCard, "uncertain");
  assert.equal((await f.action("test")).round, 1);
  assert.equal(f.sent.length, 1);
  assert.equal((await f.action("repeat")).round, 2);
  assert.notEqual(f.sent[0], f.sent[1]);
  f.answer("yes");
  assert.equal((await f.action()).testCard, "answered");
  f.forget();
  assert.equal((await f.action("test")).testCard, "answered");
  assert.equal(f.history.length, 0);
  assert.equal(f.sent.length, 2);
});

test("Verlorene Antwort beim Anlegen öffnet auch nach einem Neustart keine zweite Frage", async () => {
  const f = fixture();
  f.ctx.session.form.create = () => {
    throw new Error("Verbindung weg");
  };
  await assert.rejects(f.action("test"), /Verbindung/);
  assert.equal((await f.action("test")).testCard, "uncertain");
  assert.equal(f.sent.length, 0);
});

test("Nur die Bildwahl im richtigen Testchat löst eine einzige Fortsetzung aus", async () => {
  const f = fixture();
  await f.action("test");
  f.answer("preview");
  assert.equal((await f.action()).testImage, "requested");
  f.forget();
  assert.equal((await f.action("status", "frm_old")).testImage, "requested");
  assert.equal(f.history.length, 0);
  await Promise.all([f.action("status", f.sent[0]), f.action("test")]);
  assert.equal(f.history.length, 1);
  assert.match(f.history[0].files[0].uri, /^data:image\/png;base64,/);
  f.history.push({ type: "idle", outcome: "succeeded" });
  assert.equal((await f.action()).testImage, "succeeded");
  await f.action("repeat");
  f.answer("preview");
  f.session.permissions = [];
  assert.equal((await f.action("status", f.sent[1])).testImage, "blocked");
  assert.equal(f.history.length, 2);
  f.session.metadata.ralph = { key: "wrong" };
  await assert.rejects(f.action("repeat"), /Zuordnung/);
});
