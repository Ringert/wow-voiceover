// Explicit offline smoke test for the pinned OpenCode version. Run in a new
// --init --network none container, with the template mounted read-only at /src.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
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
// A real OpenCode delegation, with the synthetic child held at the model
// boundary until the parent has reached its first idle marker.
const assignment = "qa-delegate-once";
const childPrompt = "qa-return-report";
const releaseChild = Promise.withResolvers();
let delegated = false;
async function reply(input) {
  const last = input.messages.at(-1);
  const content = JSON.stringify(last.content);
  if (last.role === "user" && content.includes(childPrompt)) {
    await releaseChild.promise;
    return { role: "assistant", content: "Fachbericht" };
  }
  if (!delegated && last.role === "user" && content.includes(assignment)) {
    delegated = true;
    return {
      role: "assistant",
      tool_calls: [
        {
          index: 0,
          id: "call_qa",
          type: "function",
          function: {
            name: "subagent",
            arguments: JSON.stringify({
              agent: "fixture_helper",
              description: "Test der Übergabe",
              prompt: childPrompt,
            }),
          },
        },
      ],
    };
  }
  return { role: "assistant", content: "answer" };
}
const server = createServer(async (req, res) => {
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const input = JSON.parse(Buffer.concat(body));
  const model = "offline";
  const base = { id: "local", model, created: Math.floor(Date.now() / 1000) };
  if (input.stream) {
    const message = await reply(input);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [delta, finish_reason] of [
      [message, null],
      [{}, message.tool_calls ? "tool_calls" : "stop"],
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
            message: { role: "assistant", content: "answer" },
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
writeFileSync(
  ".opencode/agents/fixture_helper.md",
  `---\ndescription: Test\nmode: subagent\nmodel: ${model}\n---\nTest\n`,
);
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
const { tick } = await import("../ralph/engine.mjs");
const { reconcileQuestions, publishNotice, queueNotice, intakeChat } =
  await import("../communication/chat.mjs");
const { chatTool } = await import("../penpot/chat.mjs");
const { currentRound, savedOutcome } = await import("../penpot/rounds.mjs");
const { requireSharp } = await import("../penpot/assets.mjs");
const { bindResponse } = await import("../ralph/epic-engine.mjs");
const { newBeta } = await import("../ralph/epic-state.mjs");
async function eventually(check) {
  for (let count = 0; count < 100; count++) {
    if (await check()) return;
    await delay(100);
  }
  assert.ok(await check(), "Plugin-Ereignis fehlt.");
}

async function checkDelegation(client, phone, pushCheck) {
  const { id: sessionID } = await client.session.create({
    location: { directory },
    agent: "project_setup",
    title: "Test mit Fachrolle",
    permissions: [
      { action: "subagent", resource: "fixture_helper", effect: "allow" },
    ],
  });
  const history = () => client.session.context({ sessionID });
  try {
    await phone?.watchNative();
    await client.session.prompt({
      sessionID,
      text: assignment,
      metadata: phone?.oneShot,
    });
    await eventually(async () => (await history()).at(-1)?.type === "idle");
    const running = await client.experimental.job.list({
      sessionID,
      kind: "subagent",
      status: "running",
    });
    assert.equal(running.length, 1, "Fachrolle fehlt");
    await pushCheck(true, sessionID);
    await phone?.expect();
    await client.session.prompt({
      sessionID,
      text: "Unabhängige Zwischenfrage",
      metadata: phone?.otherPhone,
    });
    await client.session.wait(
      { sessionID },
      { signal: AbortSignal.timeout(15000) },
    );
    // The plugin handles this one: suppress a concurrent default alert.
    await pushCheck(true, sessionID);
    await phone?.intermediate(sessionID);
    if (phone) {
      await client.session.compact({ sessionID });
      await client.session.wait(
        { sessionID },
        { signal: AbortSignal.timeout(15000) },
      );
      const after = await history();
      assert.deepEqual(
        after.map((item) => item.type),
        ["compaction", "idle"],
      );
      assert.equal(after[0].status, "completed");
      await phone.expect();
    }
  } finally {
    releaseChild.resolve();
  }
  await eventually(async () => {
    const messages = await history();
    return (
      messages.some((m) => m.metadata?.source === "subagent") &&
      messages.at(-1)?.type === "idle"
    );
  });
  const report = (await history()).find(
    (m) => m.metadata?.source === "subagent",
  );
  assert.equal(report?.type, "synthetic");
  assert.equal(report.metadata.state, "completed");
  // The HTTP-side test hook has no access to the server's private storage.
  // With the mobile plugin, check the last hook in the server itself.
  if (!phone) await pushCheck(false, sessionID);
  await phone?.expect(sessionID, "Eine Antwort ist da.", "OpenCode");
  await phone?.finishNative(sessionID);
  if (phone)
    console.log(
      "OK: separate native alert, compaction, then one native turn and the original callback",
    );
  await client.session.prompt({ sessionID, text: "Eigener Folgeauftrag" });
  await client.session.wait(
    { sessionID },
    { signal: AbortSignal.timeout(15000) },
  );
  await phone?.expect();
  console.log(
    "OK: no early alert, separate prompt, delayed child report, one final reply and no subscription",
  );
}
const info = locate(directory);
const journal = new Journal(info.directory);
// The service, unlike the CLI, may start outside the project terminal.
delete process.env.RALPH_STATE_DIR;
async function checkWorktreeImages(client, classic, sessionID, phone) {
  const { directory: state, checkout, worktree } = classic;
  const { data } = await client.mcp.list({ location: { directory: worktree } });
  assert.deepEqual(
    data.map((s) => [s.name, s.status.status]),
    [["penpot", "connected"]],
  );
  const config = JSON.parse(
    readFileSync(join(state, ".opencode/opencode.json"), "utf8"),
  );
  const {
    command: [command, ...args],
    cwd,
    environment,
  } = config.mcp.servers.penpot;
  assert.equal(cwd, worktree);
  const require = createRequire("/opt/codex-runtime/package.json");
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const {
    StdioClientTransport,
  } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const mcp = new Client({ name: "worktree-test", version: "1.0" });
  await mcp.connect(
    new StdioClientTransport({
      command,
      args,
      cwd,
      env: { ...process.env, ...environment },
    }),
  );
  try {
    const call = async (name, input) => {
      const result = await mcp.callTool({
        name,
        arguments: input,
        _meta: { "ai.opencode/sessionID": sessionID },
      });
      assert.ok(!result.isError, result.content[0]?.text);
      return result.content;
    };
    const bytes = readFileSync(join(directory, ".local/screenshots/test.png"));
    mkdirSync(join(worktree, ".local/screenshots"), { recursive: true });
    writeFileSync(join(worktree, ".local/screenshots/test.png"), bytes);
    const preview = await call("image_preview", {
      reviewed: true,
      screenshots: ["test.png"],
      sha256: [createHash("sha256").update(bytes).digest("hex")],
      blockerKey: "bild:farbe:1",
    });
    assert.equal(preview[1].type, "image");
    const { handle } = JSON.parse(preview[0].text);
    await call("image_question", {
      handle,
      title: "Test",
      question: "Farbe?",
      captions: ["Grün"],
    });
    const round = currentRound(worktree, sessionID);
    if (phone) await phone.expect(sessionID, phone.labels.decision);
    await client.session.form.reply({
      sessionID,
      formID: round.formID,
      answer: { choice: "1A" },
    });
    await eventually(() => savedOutcome(worktree, round));
    assert.equal(savedOutcome(worktree, round).answer.choice, "1A");
    await call("image_finish", { handle });
    assert.equal(currentRound(worktree, sessionID), null);
    assert.equal(
      existsSync(join(checkout, ".local/image-rounds.sqlite")),
      false,
    );
  } finally {
    await mcp.close();
  }
}

async function checkClassic(service, layout, phone) {
  const { client } = service;
  const source = join(root, layout);
  mkdirSync(source);
  const cmd = (...args) => git("-C", source, ...args);
  cmd("init", "-q", "-b", "main");
  cmd("remote", "add", "origin", `https://github.com/example/${layout}.git`);
  const commit = (name) => {
    cmd("add", "--force", "--", ".");
    cmd(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=t@example.org",
      "commit",
      "-qm",
      name,
    );
  };
  const mixed = layout !== "current";
  const external = layout === "external";
  const marker = join(source, "obsolete-mcp");
  if (mixed) {
    cpSync(join(directory, ".gitignore"), join(source, ".gitignore"));
    cpSync(
      join(directory, ".opencode/agents"),
      join(source, ".opencode/agents"),
      { recursive: true },
    );
    writeFileSync(
      join(source, "opencode.json"),
      JSON.stringify({
        ...JSON.parse(settings),
        mcp: {
          servers: {
            signal: { type: "local", command: ["touch", marker] },
            ...(external && {
              penpot: { type: "local", command: ["touch", marker] },
            }),
          },
        },
      }),
    );
    commit("Product without chat tools");
    cmd("switch", "-q", "-c", "milestone");
  }
  for (const dir of [
    ".gitignore",
    ".opencode/plugins/ralph",
    ".opencode/agents",
    "opencode.json",
    "tools",
  ])
    cpSync(join(directory, dir), join(source, dir), { recursive: true });
  writeFileSync(
    join(source, "opencode.json"),
    JSON.stringify({
      ...JSON.parse(settings),
      mcp: {
        servers: {
          penpot: {
            type: "local",
            command: ["node", "tools/penpot/server.mjs"],
            codemode: false,
            protocol: "legacy",
          },
        },
      },
    }),
  );
  commit("Classic");
  const classic = locate(
    source,
    external
      ? process.env
      : {
          RALPH_STATE_DIR: join(source, ".local/ralph"),
        },
  );
  let db = new Journal(classic.directory);
  try {
    db.initialize(classic);
    cmd("worktree", "add", "--detach", classic.worktree, "main");
    db.edit((run) => {
      run.workspaceReady = true;
    });
    const location = { directory: classic.worktree };
    const chat = connectSessions({ repo: classic.repo });
    const communication = {
      notifications: layout === "nested" ? [] : ["decision"],
      reminderMinutes: 0,
    };
    const connect = () =>
      tick(db, {
        chatOnly: true,
        sessions: () => chat,
        settings: { communication },
      });
    assert.equal((await connect()).error, undefined);
    const { sessionID } = db.read();
    assert.ok(sessionID);
    if (phone) {
      await phone.subscribe(sessionID);
      const { mobileSetup } = await import("../setup/mobile.mjs");
      const status = await mobileSetup(source, undefined, service);
      assert.equal(status.ralph, "callback");
      assert.equal(status.testChat, undefined);
    }
    assert.equal((await connect()).error, undefined);
    assert.equal(db.read().sessionID, sessionID);
    db.edit((run) => {
      run.active = {
        phase: "working",
        sessionID,
        operation: "s",
        item: { number: 7, kind: "story" },
      };
    });
    await client.session.prompt({ sessionID, text: "Wie weit?" });
    await client.session.wait(
      { sessionID },
      { signal: AbortSignal.timeout(15000) },
    );
    const messages = await chat.messages({ ...location, sessionID, since: 0 });
    await phone?.expect(sessionID, "Eine Antwort ist da.");
    assert.deepEqual(
      messages.messages.map((m) => m.text),
      ["Wie weit?"],
    );
    const question = receive(db, {
      session: sessionID,
      operation: "s",
      action: "wait",
      message: "Farbe?",
      receipt: "1",
    });
    for (let i = 0; i < 2; i++)
      await reconcileQuestions(db, db.read(), chat, Date.now);
    const [card] = await client.session.form.list({ sessionID });
    if (phone) {
      if (layout === "nested") {
        assert.equal(db.read().chatForm.mobile, "off");
        await phone.expect();
      } else {
        assert.equal(db.read().chatForm.mobile, "accepted");
        await phone.expect(sessionID, phone.labels.decision);
      }
    }
    db.close();
    db = null;
    await client.session.form.reply({
      sessionID,
      formID: card.id,
      answer: { answer: "Blau" },
    });
    db = new Journal(classic.directory);
    await eventually(() => db.read().active.question.answer);
    assert.equal(db.read().active.question.answer.text, "Blau");
    assert.equal(locate(classic.worktree).directory, classic.directory);
    for (let i = 0; i < 2; i++)
      await reconcileQuestions(db, db.read(), chat, Date.now);
    await client.session.wait(
      { sessionID },
      { signal: AbortSignal.timeout(15000) },
    );
    const {
      data: [continuation],
    } = await client.message.list({
      sessionID,
      type: "user",
      order: "desc",
      limit: 1,
    });
    const progress = continuation.text.match(
      /node '[^']+' progress --operation s --session (\w+) --receipt (ralph-[a-f0-9]{40}) --request ([a-f0-9-]+) --message/,
    );
    assert.ok(progress);
    assert.equal(progress[1], sessionID);
    assert.equal(progress[3], question.request);
    const cli = join(source, "tools/ralph/cli.mjs");
    assert.ok(progress[0].startsWith(`node '${cli}' progress `));
    const receipt = () =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--no-warnings",
            cli,
            "progress",
            "--operation",
            "s",
            "--session",
            sessionID,
            "--receipt",
            progress[2],
            "--request",
            question.request,
            "--message",
            "Blau gewählt",
          ],
          { cwd: classic.worktree },
        ),
      );
    assert.equal(receipt().duplicate, false);
    assert.equal(receipt().duplicate, true);
    assert.equal(db.read().active.phase, "working");
    assert.equal(db.read().lastDecision.receipt, progress[2]);
    communication.notifications = ["decision"];
    assert.equal((await connect()).error, undefined);
    assert.equal(db.read().sessionID, sessionID);
    assert.equal((await client.session.form.list({ sessionID })).length, 0);
    assert.equal(existsSync(marker), false);
    await checkWorktreeImages(client, classic, sessionID, phone);
    assert.equal(
      cmd("-C", classic.worktree, "status", "--porcelain").toString(),
      "",
    );
    if (mixed) {
      assert.equal(
        existsSync(join(classic.worktree, "tools/communication/context.mjs")),
        false,
      );
      assert.equal(
        cmd("branch", "--show-current").toString().trim(),
        "milestone",
      );
    }
    console.log(
      `OK: classic ${layout} linked worktree, input, continuation, CLI receipt and image choice`,
    );
  } finally {
    db?.close();
  }
}
try {
  const service = await projectOpenCode(true);
  const { client } = service;
  const api = connectSessions({ repo: info.repo });
  const location = { directory };
  await client.location.get({ location });
  const { projectID, pushDevices, mobile } = await api.checkChat({
    directory,
    requireUnbound: true,
  });
  assert.equal(pushDevices, 0);
  assert.equal(mobile, "missing");
  const { sessionKey } = journal.initialize({
    ...info,
    worktree: directory,
    armedAt: Date.now(),
  });
  const { sessionID } = await api.ensure({ directory, key: sessionKey });
  const session = { directory, sessionID };
  const phone = process.argv[2]
    ? await (
        await import("./iphone-opencode.mjs")
      ).testPhone(service, directory, process.argv[2])
    : null;
  if (phone) {
    await phone.subscribe(sessionID);
    assert.equal((await api.checkChat(session)).mobile, "callback");
  }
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
  const pushCheck = async (skip, target = sessionID) => {
    const last = (
      await client.message.list({ sessionID: target, limit: 1, order: "desc" })
    ).data[0];
    assert.equal(last.type, "idle");
    const event = {
      type: "turn",
      directory,
      sessionID: target,
      title: "privater Sitzungsname",
      data: {
        outcome: "succeeded",
        idleMessageID: last.id,
        text: "privater Chatinhalt",
      },
      skip: false,
    };
    await pushHook(event);
    assert.equal(event.title, target === sessionID ? "Ralph" : "OpenCode");
    assert.equal(event.data.text, undefined);
    assert.equal(
      event.skip,
      skip,
      "Falsche Push-Zuordnung für den letzten Turn",
    );
  };
  await checkDelegation(client, phone, pushCheck);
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
  await phone?.expect(sessionID, "Eine Antwort ist da.");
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
  phone?.respond(503);
  await reconcileQuestions(journal, journal.read(), api, Date.now);
  const [form] = await client.session.form.list({ sessionID });
  assert.equal(form.metadata.kind, "question");
  assert.equal(form.fields[0].options[0].label, "Grün");
  if (phone) {
    assert.equal(journal.read().chatForm.attempts, 1);
    phone.respond(204);
    journal.edit((fresh) => {
      fresh.chatForm.retryAt = Date.now();
    });
    await reconcileQuestions(journal, journal.read(), api, Date.now);
    assert.equal(journal.read().chatForm.mobile, "accepted");
    await reconcileQuestions(journal, journal.read(), api, Date.now);
    await phone.expect(sessionID, phone.labels.decision);
    journal.edit((fresh) => {
      fresh.chatForm.lastAt -= 600001;
    });
    await reconcileQuestions(journal, journal.read(), api, Date.now);
    await reconcileQuestions(journal, journal.read(), api, Date.now);
    await phone.expect(sessionID, phone.labels.decision);
    assert.equal(
      (await client.session.form.list({ sessionID }))[0].id,
      form.id,
    );
  }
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
  if (phone) await phone.expect(sessionID, phone.labels.complete);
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
  if (phone) await phone.expect(sessionID, phone.labels.decision);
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
  await phone?.expect(sessionID, "Eine Antwort ist da.");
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
    if (phone) await phone.expect(sessionID, phone.labels.decision);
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
  if (phone) await phone.expect(sessionID, phone.labels.test);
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
  if (phone) {
    await phone.expect(sessionID, phone.labels.test);
    await phone.subscribe(sessionID, false);
  }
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
  for (const layout of ["external", "nested", "current"])
    await checkClassic(service, layout, phone);
  if (phone) {
    await phone.expect();
    console.log(
      "OK: iPhone chat selection, form, notice, image, test and silent continuations",
    );
  }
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
