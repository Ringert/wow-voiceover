import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createEpicGitHub } from "../ralph/epic-github.mjs";
import { policyId } from "../ralph/epic-policy.mjs";
import { devRevision } from "../ralph/project-profile.mjs";
import { branchPolicy } from "../ralph/remote-recovery.mjs";
import { configuredProfile, snapshot } from "../ralph/settings.mjs";
import { Journal, lock } from "../ralph/state.mjs";
import { ralphSessionId } from "../runtime/contracts.mjs";
import { recoverProject } from "../setup/recover.mjs";

const repo = "example/app";
const item = { kind: "epic", id: "I_7", number: 7, cycle: 0 };
const branch = "feature/epic-7";
const pull = {
  number: 31,
  head: { ref: branch, sha: "a".repeat(40) },
  html_url: "https://github.com/example/app/pull/31",
  merged: false,
  state: "open",
};

function fixture(t, format = "sha1") {
  const checkout = mkdtempSync(join(tmpdir(), "recover-"));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const directory = join(checkout, ".local", "ralph", repo);
  const stateDir = join(checkout, "bridge");
  const info = { checkout, directory, repo };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  mkdirSync(stateDir, { mode: 0o700 });
  const git = (...args) =>
    execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "feature/other", `--object-format=${format}`);
  // A local tree object suffices for git show <revision>:project.config.json.
  const settings = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../project.config.json"),
      "utf8",
    ),
  );

  settings.ralph = { merge: "owner", feedback: "required" };
  settings.automation = [];
  writeFileSync(
    join(checkout, "project.config.json"),
    JSON.stringify(settings),
  );
  git("add", "project.config.json");
  const sha = git("write-tree");
  writeFileSync(join(checkout, "project.config.json"), "work in progress");
  writeFileSync(join(directory, "config.json"), '{"signal":true}');
  const config = configuredProfile(
    repo,
    { epicFlow: { branch: "dev" } },
    settings,
  );

  const { policy, profile } = snapshot(config, sha);
  const key = "old-key";
  const chat = {
    key,
    sessionID: ralphSessionId(checkout, key),
    projectID: "project",
  };

  const api = {
    checkChat: async () => ({ projectID: chat.projectID }),
    findChat: async () => ({ ...chat }),
    inspect: async () => ({ state: "idle" }),
  };

  const gh = {
    preflight: async ({ access }) => access,
    snapshot: async (_item, { create }) => {
      assert.equal(create, false);

      return pull;
    },
    recoveryEvidence: async () => ({
      active: [{ item, branch, pull }],
      merged: null,
    }),
  };

  const deps = {
    config,
    profile,
    epic: { config: { policy }, github: gh, currentProfile: () => profile },
    github: {
      resolveTarget: async (target) =>
        target === `https://github.com/${repo}` ? repo : null,
      verifyEpic: async () => true,
    },
    sessions: async () => api,
  };

  const options = {
    stateDir,
    head: () => sha,
    adapters: async (_info, project) => {
      assert.deepEqual(project, settings);

      return deps;
    },
  };

  const path = join(directory, "journal.sqlite");
  const invoke = (stage) => recoverProject(info, stage, options);

  return { info, api, chat, gh, policy, path, sha, options, git, invoke };
}

for (const format of ["sha1", "sha256"]) {
  test(`Vollständige dev-Referenz im Git-Format ${format}`, (t) => {
    const { info, sha } = fixture(t, format);
    const parse = (value) => devRevision(info.checkout, value);
    const line = `${sha}\trefs/heads/dev`;
    assert.equal(parse(line), sha);
    for (const other of [
      sha.slice(0, -1),
      sha + "b",
      "a".repeat(format === "sha1" ? 64 : 40),
      "x".repeat(sha.length),
    ]) {
      assert.throws(() => parse(`${other}\trefs/heads/dev`), /Revision/);
    }
    assert.throws(() => parse(line + "\n" + line), /Revision/);
    assert.throws(() => parse(`${sha}\trefs/heads/main`), /Revision/);
  });
}

function legacy(t, f) {
  const journal = new Journal(f.info.directory);
  t.after(() => journal.close());
  journal.db.exec("DROP TABLE chat_receipts");
  journal.initialize({
    ...f.info,
    worktree: f.info.checkout,
    armedAt: 10,
    target: `https://github.com/${repo}`,
    policy: f.policy,
  });
  journal.edit((run) => {
    delete run.channel;
    delete run.epicLifecycle.setupPending;
    Object.assign(run, {
      signal: true,
      signalRequested: true,
      mode: "paused",
      sessionKey: f.chat.key,
      sessionID: f.chat.sessionID,
      workspaceReady: true,
    });
    Object.assign(run.epicLifecycle, {
      started: true,
      holds: { merge: true },
      signalCursor: 4,
      approved: { issue: 3, signalId: "receipt" },
    });
    journal.delivered(run, {
      item: { number: 3 },
      completion: { sha: "b".repeat(40) },
    });
    run.active = {
      item,
      operation: "original",
      sessionID: run.sessionID,
      phase: "owner-merge",
      pr: { number: 31, head: pull.head.sha },
      reviews: { 31: { number: 31, head: pull.head.sha } },
      handledReviewIds: [2],
      mergeHead: pull.head.sha,
    };
  });
  journal.db
    .prepare("INSERT INTO receipts VALUES (?,?,?,?)")
    .run("original", "progress", "[]", "{}");

  return journal;
}

function read(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return JSON.parse(db.prepare("SELECT data FROM run WHERE id=1").get().data);
  } finally {
    db.close();
  }
}

function merged(f) {
  const pr = {
    ...pull,
    merged: true,
    state: "closed",
    merge_commit_sha: "b".repeat(40),
    merged_at: "2026-10-10T10:00:00Z",
  };

  const proof = {
    branch,
    sha: pr.merge_commit_sha,
    head: pull.head.sha,
    number: pull.number,
    policy: policyId(f.policy),
  };

  return { item, branch, pull: pr, proof };
}

test("adopt sichert das laufende WAL-Journal und erhält Auftrag, Sperren, Reviews und Lieferungen", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  const original = journal.read();
  const before = Date.now();
  const result = await f.invoke("adopt");
  const saved = join(f.info.directory, result.backup);
  const current = journal.read();

  assert.equal(statSync(saved).mode & 0o777, 0o600);
  assert.deepEqual(read(saved), original);
  const copy = new DatabaseSync(saved, { readOnly: true });
  try {
    assert.equal(copy.prepare("SELECT count(*) AS n FROM receipts").get().n, 1);
    assert.equal(copy.prepare("SELECT number FROM deliveries").get().number, 3);
  } finally {
    copy.close();
  }
  assert.equal(current.channel, "opencode");
  assert.equal(current.mode, "paused");
  assert.ok(current.chatSince > before);
  assert.equal(current.sessionID, f.chat.sessionID);
  assert.equal(current.sessionKey, f.chat.key);
  assert.equal(current.epicLifecycle.settings.sha, f.sha);
  assert.deepEqual(current.epicLifecycle.holds, original.epicLifecycle.holds);
  assert.deepEqual(
    current.epicLifecycle.approved,
    original.epicLifecycle.approved,
  );
  assert.deepEqual(current.active, original.active);
  assert.deepEqual(current.lastDelivery, original.lastDelivery);
  assert.equal(f.git("branch", "--show-current"), "feature/other");
  assert.equal(
    readFileSync(join(f.info.checkout, "project.config.json"), "utf8"),
    "work in progress",
  );
  assert.equal(
    readFileSync(join(f.info.directory, "config.json"), "utf8"),
    '{"signal":true}',
  );
  await assert.rejects(f.invoke("adopt"));
  await assert.rejects(f.invoke("recover"));
});

test("adopt erhält Stopp und offenes Testfeedback einschließlich Halt", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  journal.edit((run) => {
    run.mode = "stopped";
    run.active = null;
    run.epicLifecycle.beta = {
      phase: "waiting",
      issue: 3,
      sha: "b".repeat(40),
      operation: "earlier",
      feedback: [{ id: "f", text: "Hinweis" }],
      hold: true,
    };
  });
  const before = journal.read();

  await f.invoke("adopt");
  assert.equal(journal.read().mode, "stopped");
  assert.deepEqual(
    journal.read().epicLifecycle.beta,
    before.epicLifecycle.beta,
  );
});

test("adopt sperrt offene Aktionen, Nachrichten und abweichende Zuordnungen", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  const initial = journal.read();
  for (const change of [
    { sessionKey: "wrong" },
    { repo: "other/app" },
    { checkout: "elsewhere" },
    { worktree: "elsewhere" },
    { pendingNotifications: 1 },
    { control: { command: "stop" } },
    { restartRecovery: {} },
    { active: { ...initial.active, phase: "dispatch" } },
    { active: { ...initial.active, question: { requestId: "q" } } },
    { active: { ...initial.active, sessionID: "other" } },
    ...[
      { signalReceipt: {} },
      { policy: { ...f.policy, merge: "ralph" } },
      { beta: { phase: "triage" } },
      { beta: { phase: "waiting", clarification: "?" } },
    ].map((value) => ({
      epicLifecycle: { ...initial.epicLifecycle, ...value },
    })),
  ]) {
    journal.edit((run) => {
      for (const key of Object.keys(run)) {
        delete run[key];
      }
      Object.assign(run, initial, change);
    });
    const before = journal.read();
    await assert.rejects(f.invoke("adopt"));
    assert.deepEqual(journal.read(), before);
  }
  journal.edit((run) => {
    delete run.restartRecovery;
    Object.assign(run, initial, { pendingNotifications: 0 });
  });
  journal.saveNotice({ messageKey: "undelivered" }, 1);
  await assert.rejects(f.invoke("adopt"), /Meldung/);
});

test("Offene Signal-Frage und unsichere Zustellung sperren nur die betroffene Kopplung", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  journal.edit((run) => {
    run.signalReady = true;
  });
  const db = new DatabaseSync(join(f.options.stateDir, "bridge.sqlite"));
  t.after(() => db.close());
  db.exec(`CREATE TABLE bindings(id,cwd,thread_id,active);
    CREATE TABLE ralph_bindings(binding_id);
    CREATE TABLE requests(id,binding_id,state);
    CREATE TABLE attempts(request_id,state);
    CREATE TABLE outbox(binding_id,state);
    INSERT INTO ralph_bindings VALUES (1);
    INSERT INTO requests VALUES (1,1,'open'),(2,2,'open');`);
  db.prepare("INSERT INTO bindings VALUES (1,?,?,1)").run(
    f.info.checkout,
    f.chat.sessionID,
  );
  await assert.rejects(f.invoke("adopt"), /Signal-Frage/);
  db.exec(
    "UPDATE requests SET state='continued' WHERE id=1; INSERT INTO outbox VALUES (1,'uncertain')",
  );
  await assert.rejects(f.invoke("adopt"), /Zustellung/);
  const before = journal.read();
  db.exec(`UPDATE outbox SET state='sent';
    UPDATE requests SET state='received' WHERE id=1;
    INSERT INTO attempts VALUES (1,'queued')`);
  // Delivery to the old inbox does not prove that the decision was applied.
  await assert.rejects(f.invoke("adopt"), /Signal-Frage/);
  assert.deepEqual(journal.read(), before);
  db.exec("UPDATE requests SET state='continued' WHERE id=1");
  await f.invoke("adopt");
  assert.equal(journal.read().channel, "opencode");
});

test("Parallele Steuerung gewinnt gegen Übernahme", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  f.api.inspect = async () => {
    journal.edit((run) => {
      run.mode = "stopped";
      run.epoch++;
    });

    return { state: "idle" };
  };
  await assert.rejects(f.invoke("adopt"), /Journal während/);
  assert.equal(journal.read().mode, "stopped");
  assert.equal(journal.read().channel, undefined);
});

test("adopt erhält pausierten Auftrag und geschlossenen PR ohne Merge nur am gespeicherten Head", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  const closed = { ...pull, state: "closed" };
  f.gh.snapshot = async (_item, options) => {
    assert.deepEqual(options, { create: false, prNumber: 31 });
    return closed;
  };
  journal.edit((run) => {
    run.mode = "running";
  });
  await assert.rejects(f.invoke("adopt"), /PR-Zuordnung/);
  journal.edit((run) => {
    run.mode = "paused";
  });
  closed.head = { ...pull.head, sha: "4".repeat(40) };
  await assert.rejects(f.invoke("adopt"), /Head/);
  closed.head = pull.head;
  const before = journal.read();
  await f.invoke("adopt");
  const after = journal.read();
  assert.equal(after.mode, "paused");
  assert.equal(after.active.phase, "closed-pr");
  assert.equal(after.active.mergeHead, undefined);
  assert.deepEqual(after.active.pr, before.active.pr);
  assert.deepEqual(after.active.reviews, before.active.reviews);
  assert.deepEqual(after.lastDelivery, before.lastDelivery);
});

test("adopt übernimmt einen Merge ohne Head-Review nur zur Nachprüfung", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  const evidence = merged(f);
  f.gh.snapshot = async () => evidence.pull;
  f.gh.verifyMerge = async () => {};
  journal.edit(({ active }) => {
    active.phase = "deploy";
    active.completion = { sha: evidence.proof.sha, pulls: [active.pr] };
    active.reviews[31].head = "c".repeat(40);
  });

  await f.invoke("adopt");
  const { active } = journal.read();
  assert.equal(active.phase, "working");
  assert.equal(active.pr.head, pull.head.sha);
  assert.equal(active.reviews[31].head, "c".repeat(40));
  assert.equal(active.completion.sha, evidence.proof.sha);
});

test("Profilwechsel, fehlender App-Zugriff und kurz vor Übernahme belegter Chat sperren den Übergang", async (t) => {
  const f = fixture(t);
  const journal = legacy(t, f);
  const before = journal.read();
  f.gh.preflight = async () => false;
  await assert.rejects(f.invoke("adopt"), /Projekt-App/);
  f.gh.preflight = async () => true;
  f.options.head = (_info, fetch) => (fetch ? f.sha : "d".repeat(40));
  await assert.rejects(f.invoke("adopt"), /geändert/);
  f.options.head = () => f.sha;
  let idle = true;
  f.api.inspect = async () => {
    const state = idle ? "idle" : "busy";
    idle = false;

    return { state };
  };
  await assert.rejects(f.invoke("adopt"), /beschäftigt/);
  assert.deepEqual(journal.read(), before);
});

test("recover bindet offenen PR an den vorhandenen Chat und pausiert mit beiden Sperren", async (t) => {
  const f = fixture(t);
  await assert.rejects(f.invoke("adopt"), /fehlt/);
  const result = await f.invoke("recover");
  const run = read(f.path);
  assert.equal(result.mode, "paused");
  assert.equal(run.mode, "paused");
  assert.equal(run.sessionID, f.chat.sessionID);
  assert.equal(run.active.sessionID, f.chat.sessionID);
  assert.equal(run.active.pr.number, pull.number);
  assert.equal(run.active.phase, "dispatch");
  assert.deepEqual(run.epicLifecycle.holds, { merge: true, delivery: true });
  assert.equal(run.epicLifecycle.beta, null);
  assert.equal(run.epicLifecycle.approved, undefined);
  assert.equal(statSync(f.path).mode & 0o777, 0o600);
});

test("recover rekonstruiert einen einzelnen geschlossenen Epic-PR ohne Merge nur aus eindeutigen GitHub-Belegen", async (t) => {
  const f = fixture(t);
  f.git("symbolic-ref", "HEAD", `refs/heads/${branch}`);
  const project = { full_name: repo };
  const closed = {
    ...pull,
    head: { ...pull.head, repo: project },
    base: { ref: "dev", repo: project },
    state: "closed",
    merged_at: null,
    body: `<!-- ralph-epic:7 -->\n<!-- ralph-policy:${policyId(f.policy)} -->`,
  };
  const list = [closed];
  const responses = {
    "": { private: true, default_branch: "dev" },
    "/branches/dev": { commit: { sha: f.sha } },
    "/git/matching-refs/heads/feature/": [
      { ref: `refs/heads/${branch}`, object: { sha: closed.head.sha } },
    ],
    "/pulls?per_page=100": list,
    "/pulls/31": closed,
    "/issues/7": {
      number: 7,
      node_id: item.id,
      labels: [{ name: "type:epic" }],
      state: "open",
    },
  };
  const github = createEpicGitHub({
    repo,
    directory: f.info.checkout,
    config: { branch: "dev", policy: f.policy },
    workspace: () => ({
      repo,
      checkout: f.info.checkout,
      token: async () => "test",
    }),
    execute: async (_, args) => {
      if (args.includes("-X"))
        assert.equal(args[args.indexOf("-X") + 1], "GET");
      const path = args[3].slice(`repos/${repo}`.length);
      assert.ok(Object.hasOwn(responses, path), path);
      const json = JSON.stringify(responses[path]);
      return {
        stdout: args.includes("--paginate")
          ? Buffer.from(json).toString("base64")
          : json,
      };
    },
  });
  f.gh.recoveryEvidence = (local) => github.recoveryEvidence(local);
  list.push({ ...closed, number: 32 });
  await assert.rejects(f.invoke("recover"));
  list.pop();
  for (const change of [
    { body: "" },
    { state: "open" },
    { head: { ...closed.head, sha: "c".repeat(40) } },
    { merged: true },
  ]) {
    responses["/pulls/31"] = { ...closed, ...change };
    await assert.rejects(f.invoke("recover"));
    assert.equal(existsSync(f.path), false);
  }
  responses["/pulls/31"] = closed;
  await f.invoke("recover");
  const run = read(f.path);
  assert.equal(run.mode, "paused");
  assert.equal(run.active.phase, "closed-pr");
  assert.equal(run.active.item.id, item.id);
  assert.equal(run.active.sessionID, f.chat.sessionID);
  assert.deepEqual(run.active.pr, {
    number: 31,
    head: pull.head.sha,
    url: pull.html_url,
  });
  assert.equal(run.active.dispatch, undefined);
  assert.equal(run.active.completion, undefined);
  assert.deepEqual(run.epicLifecycle.holds, { merge: true, delivery: true });
});

test("Integriertes Epic geht vor lookup zurück in die unabhängige Prüfung", async (t) => {
  const f = fixture(t);
  const evidence = merged(f);
  f.gh.recoveryEvidence = async () => ({ active: [], merged: evidence });
  await f.invoke("recover");
  const { active } = read(f.path);
  assert.equal(active.phase, "working");
  assert.equal(active.reviews, undefined);
  assert.equal(active.pr.head, pull.head.sha);
  assert.equal(active.recoveredDeployment, true);
  assert.deepEqual(active.recoveredProof, evidence.proof);
});

test("Ohne Projekt, Originalchat, freie Sitzung oder eindeutige Arbeit fehlt die Freigabe zur Rekonstruktion", async (t) => {
  const f = fixture(t);
  const original = { ...f.api };
  for (const overrides of [
    { findChat: async () => null },
    {
      findChat: async () => {
        throw new Error("private diagnostic");
      },
    },
    { findChat: async () => ({ ...f.chat, key: "another" }) },
    { checkChat: async () => ({ projectID: "foreign" }) },
    { inspect: async () => ({ state: "busy" }) },
    { inspect: async () => ({ state: "paused" }) },
  ]) {
    Object.assign(f.api, original, overrides);
    await assert.rejects(
      f.invoke("recover"),
      (error) => !error.message.includes("private diagnostic"),
    );
    assert.equal(existsSync(f.path), false);
  }
  Object.assign(f.api, original);
  const candidate = { item, branch, pull };
  for (const evidence of [
    { active: [] },
    { active: [candidate, candidate] },
    { active: [candidate], merged: merged(f) },
    { active: [], merged: { ...merged(f), proof: {} } },
    { active: [{ item, branch }] },
  ]) {
    f.gh.recoveryEvidence = async () => evidence;
    await assert.rejects(f.invoke("recover"));
    assert.equal(existsSync(f.path), false);
  }
  branchPolicy(f.info.directory, item, f.policy, true);
  await f.invoke("recover");
  assert.equal(read(f.path).active.item.number, 7);
});

test("Beide Locks und fremde SQLite-Dateien sperren den Übergang", async (t) => {
  const f = fixture(t);
  for (const name of ["supervisor", "worker"]) {
    const unlock = lock(f.info.directory, name);
    try {
      await assert.rejects(f.invoke("recover"), /läuft/);
    } finally {
      unlock();
    }
  }
  writeFileSync(f.path + "-wal", "keep");
  await assert.rejects(f.invoke("recover"), /Restdateien/);
  assert.equal(readFileSync(f.path + "-wal", "utf8"), "keep");
  symlinkSync(f.path + "-wal", f.path);
  await assert.rejects(f.invoke("adopt"), /Links/);
});
