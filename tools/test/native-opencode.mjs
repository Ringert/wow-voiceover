// Explicit offline smoke test for the pinned OpenCode version. Run in a new
// --init --network none container, with the template mounted read-only at /src.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

assert.deepEqual(
  Object.keys(networkInterfaces()),
  ["lo"],
  "Use a fresh offline test container",
);
assert.equal(import.meta.dirname, "/src/tools/test");
const root = mkdtempSync("/tmp/opencode-test-");
const directory = join(root, "project");
process.umask(0o077);
for (const name of [
  "HOME",
  "XDG_STATE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
]) {
  process.env[name] = join(root, name);
  mkdirSync(process.env[name]);
}
mkdirSync(directory);
process.chdir(directory);
process.env.RALPH_STATE_DIR = join(directory, ".local/ralph");
const git = (...args) => execFileSync("git", args, { stdio: "pipe" });
git("init", "-q", "-b", "dev");
git("remote", "add", "origin", "https://github.com/example/sample.git");
git(
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.com",
  "commit",
  "-qm",
  "Offline",
  "--allow-empty",
);
for (const file of [
  ".gitignore",
  ".opencode/plugins/ralph",
  "tools/communication",
  "tools/ralph",
  "tools/story-link",
  "tools/setup",
  "tools/runtime",
  "tools/penpot",
  "project.config.json",
]) {
  cpSync(join("/src", file), join(directory, file), {
    recursive: true,
    filter: (path) => !path.endsWith("node_modules"),
  });
}
const server = createServer(async (req, res) => {
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const input = JSON.parse(Buffer.concat(body));
  const model = "offline";
  const token = "answer";
  const base = { id: "local", model, created: Math.floor(Date.now() / 1000) };
  if (input.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [delta, finish_reason] of [
      [{ role: "assistant", content: token }, null],
      [{}, "stop"],
    ])
      res.write(
        "data: " +
          JSON.stringify({
            ...base,
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n",
      );
    res.end("data: [DONE]\n\n");
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: token },
          },
        ],
      }),
    );
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const model = "fixture/offline";
process.env.FIXTURE_LOCAL_KEY = "fixture";
mkdirSync(".opencode/agents", { recursive: true });
for (const name of ["orchestrator", "project_setup"]) {
  writeFileSync(
    `.opencode/agents/${name}.md`,
    `---\ndescription: Test\nmode: primary\nmodel: ${model}\n---\nTest\n`,
  );
}
const settings = JSON.stringify({
  $schema: "https://opencode.ai/config.json",
  providers: {
    fixture: {
      name: "Local fixture",
      env: ["FIXTURE_LOCAL_KEY"],
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1` },
      models: { offline: { name: "Test" } },
    },
  },
  default_agent: "orchestrator",
  model,
});
mkdirSync(join(process.env.XDG_CONFIG_HOME, "opencode"), { recursive: true });
writeFileSync(
  join(process.env.XDG_CONFIG_HOME, "opencode", "opencode.json"),
  settings,
);
writeFileSync("opencode.json", settings);
const { projectOpenCode } = await import("../runtime/opencode.mjs");
const { Journal, receive, control } = await import("../ralph/state.mjs");
const { locate } = await import("../ralph/project-profile.mjs");
const { connectSessions } = await import("../ralph/session.mjs");
const { reconcileQuestions, publishNotice, queueNotice, intakeChat } =
  await import("../communication/chat.mjs");
const { chatTool } = await import("../penpot/chat.mjs");
const { currentRound, savedOutcome } = await import("../penpot/rounds.mjs");
const { requireSharp } = await import("../penpot/assets.mjs");
const { bindResponse } = await import("../ralph/epic-engine.mjs");
const { newBeta } = await import("../ralph/epic-state.mjs");
async function eventually(check) {
  for (let count = 0; count < 100; count++) {
    if (check()) return;
    await delay(100);
  }
  assert.ok(check(), "Plugin-Ereignis fehlt.");
}
const info = locate(directory);
const journal = new Journal(info.directory);
// The service, unlike the CLI, may start outside the project terminal.
delete process.env.RALPH_STATE_DIR;
async function checkClassic(client) {
  const source = join(root, "classic");
  mkdirSync(source);
  const cmd = (...args) => git("-C", source, ...args);
  cmd("init", "-q", "-b", "main");
  cmd("remote", "add", "origin", "https://github.com/example/classic.git");
  for (const dir of [
    ".gitignore",
    ".opencode/plugins/ralph",
    ".opencode/agents",
    "opencode.json",
    "tools",
  ])
    cpSync(join(directory, dir), join(source, dir), { recursive: true });
  cmd("add", "--force", "--", ".");
  cmd(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=t@example.org",
    "commit",
    "-qm",
    "Classic",
  );
  const classic = locate(source, {
    RALPH_STATE_DIR: join(source, ".local/ralph"),
  });
  const db = new Journal(classic.directory);
  try {
    const { sessionKey } = db.initialize(classic);
    cmd("worktree", "add", "--detach", classic.worktree, "HEAD");
    const location = { directory: classic.worktree };
    await client.location.get({ location });
    const chat = connectSessions({ repo: classic.repo });
    await chat.checkChat(location);
    const { sessionID } = await chat.ensure({
      ...location,
      sourceDirectory: source,
      key: sessionKey,
    });
    db.edit((run) => {
      run.sessionID = sessionID;
      run.chatReady = true;
      run.active = {
        phase: "working",
        sessionID,
        operation: "s",
        item: { number: 7, kind: "story" },
      };
      run.communication = { notifications: [], reminderMinutes: 0 };
    });
    await client.session.prompt({ sessionID, text: "Wie weit?" });
    await client.session.wait(
      { sessionID },
      { signal: AbortSignal.timeout(15000) },
    );
    const messages = await chat.messages({ ...location, sessionID, since: 0 });
    assert.deepEqual(
      messages.messages.map((m) => m.text),
      ["Wie weit?"],
    );
    receive(db, {
      session: sessionID,
      operation: "s",
      action: "wait",
      message: "Farbe?",
      receipt: "1",
    });
    for (let i = 0; i < 2; i++)
      await reconcileQuestions(db, db.read(), chat, Date.now);
    const [card] = await client.session.form.list({ sessionID });
    await client.session.form.reply({
      sessionID,
      formID: card.id,
      answer: { answer: "Blau" },
    });
    await eventually(() => db.read().active.question.answer);
    assert.equal(db.read().active.question.answer.text, "Blau");
    assert.equal(locate(classic.worktree).directory, classic.directory);
    console.log(
      "OK: classic linked worktree, admitted input and durable answer",
    );
  } finally {
    db.close();
  }
}
try {
  const service = await projectOpenCode(true);
  const { client } = service;
  const api = connectSessions({ repo: info.repo });
  const location = { directory };
  await client.location.get({ location });
  const { projectID, pushDevices } = await api.checkChat({
    directory,
    requireUnbound: true,
  });
  assert.equal(pushDevices, 0);
  const { sessionKey } = journal.initialize({
    ...info,
    worktree: directory,
    armedAt: Date.now(),
  });
  const { sessionID } = await api.ensure({ directory, key: sessionKey });
  const session = { directory, sessionID };
  // The pinned plugin context is a subset of the HTTP client. Exercise the
  // hook with real context/idle messages even when no device is registered.
  const { default: plugin } =
    await import("../../.opencode/plugins/ralph/index.js");
  let pushHook;
  const hooks = {};
  const dispose = await plugin.setup({
    location: { directory, project: { id: projectID } },
    session: {
      get: (input) => client.session.get(input),
      context: (input) => client.session.context(input),
      hook: (name, hook) => {
        hooks[name] = hook;
      },
    },
    rpc: { register() {} },
    experimental: {
      push: {
        hook: (name, hook) => {
          assert.equal(name, "send");
          pushHook = hook;
        },
      },
    },
    event: { async *subscribe() {} },
  });
  const pushCheck = async (skip) => {
    const last = (
      await client.message.list({ sessionID, limit: 1, order: "desc" })
    ).data[0];
    assert.equal(last.type, "idle");
    const event = {
      type: "turn",
      directory,
      sessionID,
      data: { outcome: "succeeded", idleMessageID: last.id },
      skip: false,
    };
    await pushHook(event);
    assert.equal(
      event.skip,
      skip,
      "Falsche Push-Zuordnung für den letzten Turn",
    );
  };
  const tools = { question: {}, penpot_image_question: {}, read: {} };
  await hooks.context({ sessionID, tools });
  assert.ok(tools.question);
  const wait = async () => {
    await client.session.wait(
      { sessionID },
      { signal: AbortSignal.timeout(15000) },
    );
    const state = await client.session.get({ sessionID });
    if (state.outcome !== "succeeded")
      console.log(
        (await client.message.list({ sessionID, limit: 1, order: "desc" }))
          .data[0],
      );
    assert.equal(state.outcome, "succeeded");
  };
  assert.deepEqual(await api.ensure({ ...session, key: sessionKey }), {
    sessionID,
    projectID,
  });
  assert.deepEqual(await api.findChat({ directory }), {
    sessionID,
    key: sessionKey,
    projectID,
  });
  await assert.rejects(
    api.checkChat({ directory, requireUnbound: true }),
    /Vorhandenen/,
  );
  journal.edit((fresh) => {
    fresh.sessionID = sessionID;
    fresh.chatReady = true;
    fresh.pushDevices = 0;
    fresh.active = {
      operation: "op",
      sessionID,
      phase: "working",
      item: { number: 12, kind: "epic" },
    };
  });
  const prompt = { ...session, key: "qa", text: "Stopp" };
  const receipt = await api.prompt(prompt);
  await wait();
  await pushCheck(true);
  assert.deepEqual(await api.prompt(prompt), receipt);
  const typed = await client.session.prompt({ sessionID, text: "Status?" });
  await wait();
  await pushCheck(false);
  const input = await api.messages({ ...session, since: 0 });
  assert.deepEqual(
    input.messages.map((msg) => msg.text),
    ["Status?"],
  );
  assert.equal(input.latest, typed.id);
  assert.equal(
    (await api.messages({ ...session, since: 0, after: typed.id })).messages
      .length,
    0,
  );
  assert.equal(await api.classify(session, "Prüfung"), "answer");
  console.log(
    "OK: session, marker, human input, queue replay and text classification",
  );
  const log = { session: sessionID, operation: "op" };
  const question = receive(journal, {
    ...log,
    action: "wait",
    message: "Farbe?",
    choice: ["Grün", "Blau"],
    receipt: "1",
  });
  await reconcileQuestions(journal, journal.read(), api, Date.now);
  await reconcileQuestions(journal, journal.read(), api, Date.now);
  const [form] = await client.session.form.list({ sessionID });
  assert.equal(form.metadata.kind, "question");
  assert.equal(form.fields[0].options[0].label, "Grün");
  await client.session.form.reply({
    sessionID,
    formID: form.id,
    answer: { answer: "Grün" },
  });
  // The event subscriber must save the answer without a foreground worker.
  await eventually(() => journal.read().active.question.answer);
  assert.equal(journal.read().active.question.answer?.text, "Grün");
  await reconcileQuestions(journal, journal.read(), api, Date.now);
  await reconcileQuestions(journal, journal.read(), api, Date.now);
  await wait();
  receive(journal, {
    ...log,
    action: "progress",
    message: "Auswahl übernommen",
    request: question.request,
    receipt: "2",
  });
  assert.equal(journal.read().active.phase, "working");
  console.log(
    "OK: native question, durable event, automatic continuation and receipt",
  );
  journal.edit((fresh) =>
    queueNotice(journal, fresh, "status", "Lokaler Test", Date.now, "complete"),
  );
  assert.equal(
    await publishNotice(journal, journal.read(), api, Date.now),
    true,
  );
  await wait();
  await pushCheck(true);
  dispose();
  await intakeChat(journal, journal.read(), api, {}, Date.now);
  assert.equal(journal.read().mode, "running");
  assert.equal(
    journal.db.prepare("SELECT COUNT(*) AS n FROM chat_receipts").get().n,
    1,
  );
  assert.equal(journal.read().pendingNotifications, 0);
  console.log(
    "OK: synthetic notice, push RPC without phone, no internal feedback",
  );
  const cancelled = receive(journal, {
    ...log,
    action: "wait",
    message: "Freie Antwort?",
    receipt: "3",
  });
  const sync = () => reconcileQuestions(journal, journal.read(), api, Date.now);
  const intake = () =>
    intakeChat(journal, journal.read(), api, { bindResponse }, Date.now);
  await sync();
  await sync();
  const [second] = await client.session.form.list({ sessionID });
  await client.session.form.cancel({ sessionID, formID: second.id });
  await eventually(() => journal.read().active.question.cancelledAt);
  await sync();
  await sync();
  assert.equal((await client.session.form.list({ sessionID })).length, 0);
  assert.equal(journal.read().active.question.answer, undefined);
  await client.session.prompt({
    sessionID,
    text: "Meine Entscheidung ist Blau.",
  });
  await wait();
  await intake();
  assert.equal(
    journal.read().active.question.answer.text,
    "Meine Entscheidung ist Blau.",
  );
  await sync();
  await wait();
  receive(journal, {
    ...log,
    action: "progress",
    message: "Blau übernommen",
    request: cancelled.request,
    receipt: "4",
  });
  console.log(
    "OK: cancellation persisted, no duplicate card, free-text answer",
  );

  const bytes = await requireSharp()({
    create: { width: 20, height: 20, channels: 3, background: "green" },
  })
    .png()
    .toBuffer();
  const digest = createHash("sha256").update(bytes).digest("hex");
  mkdirSync(".local/screenshots", { recursive: true });
  writeFileSync(".local/screenshots/test.png", bytes);
  const call = (name, args) =>
    chatTool(
      directory,
      sessionID,
      name,
      args,
      service,
      AbortSignal.timeout(15000),
    );
  for (const n of [1, 2]) {
    const preview = await call("image_preview", {
      reviewed: true,
      screenshots: ["test.png"],
      sha256: [digest],
      blockerKey: `bild:farbe:${n}`,
    });
    assert.equal(preview.content[1].type, "image");
    const { handle } = JSON.parse(preview.content[0].text);
    await call("image_question", {
      handle,
      title: "Test",
      question: "Welches Bild?",
      captions: ["Grün"],
    });
    const round = currentRound(directory, sessionID);
    const [image] = await client.session.form.list({ sessionID });
    assert.equal(image.id, round.formID);
    assert.equal(image.fields[0].options[0].value, `${n}A`);
    const ref = { sessionID, formID: image.id };
    if (n === 1)
      await client.session.form.reply({ ...ref, answer: { choice: "1A" } });
    else await client.session.form.cancel(ref);
    await eventually(() => savedOutcome(directory, round));
    const status = JSON.parse((await call("image_status", {})).content[0].text);
    assert.equal(status.status, n === 1 ? "answered" : "cancelled");
    assert.equal(status.answer?.choice, n === 1 ? "1A" : undefined);
    await call("image_finish", { handle });
    assert.equal(currentRound(directory, sessionID), null);
  }
  console.log(
    "OK: preview, native image choice and cancellation saved without worker",
  );
  journal.edit((fresh) => {
    fresh.active = null;
    const flow = fresh.epicLifecycle;
    flow.policy = { feedback: "required" };
    flow.beta = {
      ...newBeta({
        issue: 12,
        sha: "c".repeat(64),
        build: "dev-123",
        localTest: "Öffnen",
      }),
      operation: "op",
      mergedAt: Date.now() - 1000,
    };
  });
  await sync();
  await sync();
  const [oldTest] = await client.session.form.list({ sessionID });
  control(journal, "pause");
  await client.session.form.reply({
    sessionID,
    formID: oldTest.id,
    answer: { answer: "Passt, weiter" },
  });
  await sync();
  assert.equal(journal.read().chatForm, undefined);
  control(journal, "resume");
  await intake();
  await sync();
  await sync();
  const [test] = await client.session.form.list({ sessionID });
  assert.notEqual(test.id, oldTest.id);
  assert.equal(journal.read().epicLifecycle.beta.answer, undefined);
  assert.equal(journal.read().epicLifecycle.beta.approvalId, undefined);
  await client.session.form.reply({
    sessionID,
    formID: test.id,
    answer: { answer: "Passt, weiter" },
  });
  await eventually(() => journal.read().epicLifecycle.beta.answer);
  await intake();
  await sync();
  assert.equal(journal.read().epicLifecycle.beta.approvalId, test.id);
  assert.equal(await intake(), false);
  for (const [text, mode] of [
    ["Pause", "paused"],
    ["Weiter", "running"],
    ["Stopp", "stopped"],
  ]) {
    await client.session.prompt({ sessionID, text });
    await wait();
    await intake();
    assert.equal(journal.read().mode, mode);
    assert.equal(journal.read().epicLifecycle.beta.approvalId, test.id);
  }
  console.log("OK: native test approval, control messages, replay protection");
  await checkClassic(client);
} catch (error) {
  console.error(error.message, error._tag, error.reason);
  throw error;
} finally {
  journal.close();
  server.close();
  execFileSync("opencode", ["service", "stop"], {
    stdio: "pipe",
    timeout: 45000,
  });
  process.chdir("/tmp");
  rmSync(root, { recursive: true, force: true });
}
