import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stepEpic } from "../ralph/epic-engine.mjs";
import { createEpicGitHub, epicBranch } from "../ralph/epic-github.mjs";
import { checkPolicy, epicPolicy } from "../ralph/epic-policy.mjs";
import { projectAccess } from "../ralph/github-app-token.mjs";
import { Journal, receive } from "../ralph/state.mjs";
import { mergeReminder, publishNotice } from "../communication/chat.mjs";

const repo = "example/app";
const root = `repos/${repo}`;
const item = { kind: "epic", number: 12, title: "Workflow aktualisieren" };
const head = "a".repeat(40);
const integrated = "b".repeat(40);
const project = { full_name: repo, id: 33, owner: { login: "example", id: 7 } };
const app = {
  branch: "dev",
  appLogin: "project[bot]",
  appId: 42,
  ownerId: 7,
  owner: "example",
};

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "ralph-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("GitHub determines installation rights, including workflow writes", async (t) => {
  const checkout = temporary(t);
  const secrets = join(checkout, ".secrets");
  mkdirSync(secrets);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  writeFileSync(
    join(secrets, "ralph-github-app.pem"),
    privateKey.export({ type: "pkcs8", format: "pem" }),
    { mode: 0o600 },
  );
  writeFileSync(
    join(secrets, "ralph-github-app.json"),
    JSON.stringify({
      appId: app.appId,
      repositories: { [repo]: { installationId: 21 } },
    }),
    { mode: 0o600 },
  );
  const permissions = {
    contents: "write",
    pull_requests: "write",
    issues: "write",
    variables: "read",
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const installation = "https://api.github.com/app/installations/21";
    if (url === installation) {
      return Response.json({
        id: 21,
        app_id: 42,
        repository_selection: "selected",
        app_slug: "project",
        permissions,
      });
    }
    assert.equal(url, installation + "/access_tokens");
    assert.deepEqual(JSON.parse(options.body), { repositories: ["app"] });
    return Response.json({
      token: "test-token",
      repositories: [project],
      permissions,
    });
  });
  assert.deepEqual(await projectAccess(checkout, repo, { check: true }), app);
  permissions.workflows = "write";
  permissions.actions = "write";
  assert.deepEqual(await projectAccess(checkout, repo, { check: true }), app);
  assert.equal(await projectAccess(checkout, repo), "test-token");
  await assert.rejects(projectAccess(checkout, "example/other"), /App-JSON/);
});

function fixture(t, merge = "ralph") {
  const policy = epicPolicy(repo, {
    repo,
    merge,
    git: "app",
    feedback: "required",
    builds: [],
    releases: [],
    deployments: [],
  });
  const config = { ...app, policy };
  const checkout = temporary(t);
  const remote = {
    repository: {
      private: true,
      default_branch: "main",
      allow_squash_merge: true,
    },
    merges: [],
    reviews: [],
    checks: [],
    created: 0,
    pr: {
      number: 24,
      node_id: "PR_24",
      state: "open",
      draft: false,
      merged: false,
      html_url: `https://github.com/${repo}/pull/24`,
      head: { ref: epicBranch(item), sha: head, repo: project },
      base: { ref: "dev", repo: project },
      mergeable: true,
      mergeable_state: "clean",
    },
  };
  // Only the ordinary repository, pull, review, merge and compare endpoints
  // exist here. No admin API, status, file scan or App reviewer is available.
  function respond(endpoint, args) {
    switch (endpoint) {
      case root:
        return remote.repository;
      case `${root}/branches/dev`:
        return { commit: { sha: integrated } };
      case `${root}/pulls?per_page=100`:
        return remote.created ? [remote.pr] : [];
      case `${root}/git/matching-refs/heads/${epicBranch(item)}`:
        return [{ ref: "refs/heads/" + epicBranch(item) }];
      case `${root}/pulls`:
        assert.ok(args.includes("base=dev"));
        assert.ok(args.includes("head=" + epicBranch(item)));
        remote.created++;
        remote.pr.body = args
          .find((field) => field.startsWith("body="))
          .slice(5);
        return remote.pr;
      case `${root}/pulls/24`:
        return remote.pr;
      case `${root}/pulls/24/reviews?per_page=100`:
        return remote.reviews;
      case `${root}/pulls/24/reviews/17/comments?per_page=100`:
        return [];
      case "graphql":
        return {
          data: {
            node: {
              headRefOid: head,
              statusCheckRollup: {
                contexts: {
                  nodes: remote.checks,
                  pageInfo: { hasNextPage: false },
                },
              },
            },
          },
        };
      case `${root}/pulls/24/merge`:
        remote.merges.push(args);
        if (remote.denied)
          throw Object.assign(new Error(), {
            stderr: "gh: blocked (HTTP 405)",
          });
        Object.assign(remote.pr, {
          merged: true,
          state: "closed",
          merge_commit_sha: integrated,
          merged_at: "2026-01-02T03:04:05Z",
        });
        if (remote.lost) throw new Error("lost response");
        return { merged: true, sha: integrated };
      case `${root}/compare/${integrated}...dev`:
        return { status: "identical", merge_base_commit: { sha: integrated } };
      default:
        assert.fail(`Unexpected call: ${endpoint}`);
    }
  }
  const github = createEpicGitHub({
    directory: checkout,
    repo,
    config,
    workspace: () => ({ repo, checkout, token: async () => "test-token" }),
    execute: async (_name, args, options) => {
      assert.equal(options.env.GH_TOKEN, "test-token");
      const json = JSON.stringify(respond(args[3], args.slice(4)));
      return {
        stdout: args.includes("--paginate")
          ? Buffer.from(json).toString("base64")
          : json,
      };
    },
  });
  const journal = new Journal(checkout);
  t.after(() => journal.db.close());
  journal.initialize({
    checkout,
    worktree: checkout,
    repo,
    policy,
    armedAt: 1,
    recovery: {
      active: {
        item,
        operation: "op",
        sessionID: "ses_main",
        phase: "working",
        handledReviewIds: [],
      },
    },
  });
  journal.edit((run) =>
    Object.assign(run, {
      sessionID: "ses_main",
      channel: "opencode",
      chatReady: true,
    }),
  );
  const deps = {
    now: Date.now,
    github: { verifyEpic: async () => true },
    epic: { github, config, currentProfile: () => "profile" },
    profile: "profile",
    sessions: async () => ({ inspect: async () => ({ state: "idle" }) }),
  };
  const step = () => stepEpic(journal, journal.read(), deps);
  const review = (sha = head) =>
    receive(journal, {
      action: "progress",
      operation: "op",
      session: "ses_main",
      receipt: "review-" + sha,
      message: "Reviewed",
      review: [`24:${sha}`],
    });
  return { github, remote, journal, step, review, policy, deps };
}

function workflows(f, ...entries) {
  const requests = [];
  const statuses = {};
  const automation = entries.map(
    ([name, trigger, required = true, state = "active"]) => ({
      kind: "ci",
      name,
      workflow: `${name}.yml`,
      branch: "dev",
      trigger,
      required,
      state,
    }),
  );
  f.deps.settings = { automation };
  f.github.runGitHub = async (command, args) => {
    assert.equal(command, "gh");
    assert.deepEqual(args.slice(0, 3), ["api", "--method", "GET"]);
    const url = new URL(args[3], "https://api.github.com/");
    const match = url.pathname.match(
      /^\/repos\/example\/app\/actions\/workflows\/(\w+)\.yml\/runs$/,
    );
    const name = match[1];
    const sha = url.searchParams.get("head_sha");
    const event = url.searchParams.get("event");
    const isPR = event === "pull_request";
    requests.push({ name, sha });
    const result =
      typeof statuses[name] === "function" ? statuses[name]() : statuses[name];
    if (!result) return JSON.stringify({ total_count: 0, workflow_runs: [] });
    const run = {
      id: 8,
      run_number: 1,
      path: `.github/workflows/${name}.yml`,
      head_branch: isPR ? epicBranch(item) : "dev",
      head_sha: sha,
      event,
      repository: project,
      status: result === "pending" ? "in_progress" : "completed",
      conclusion: result === "pending" ? null : result,
      pull_requests: isPR
        ? [
            {
              number: 24,
              base: { ref: "dev", repo: project },
              head: { sha, repo: project },
            },
          ]
        : [],
    };
    return JSON.stringify({ total_count: 1, workflow_runs: [run] });
  };
  return { requests, statuses };
}

test("PR-CI bindet den aktuellen Head und prüft direkt vor dem Merge erneut", async (t) => {
  const f = fixture(t);
  const { requests, statuses } = workflows(
    f,
    ["pr", "pull_request"],
    ["dev", "push"],
  );
  f.review();
  await f.step();
  assert.equal(
    f.journal.read().epicLifecycle.workflows.pr.rows[0].state,
    "unknown",
  );
  assert.equal(f.journal.read().active.phase, "working");
  statuses.pr = "pending";
  await f.step();
  assert.equal(f.remote.merges.length, 0);
  statuses.pr = "success";
  await f.step();
  assert.equal(f.journal.read().active.phase, "merge");
  let count = 0;
  statuses.pr = () => (++count === 1 ? "success" : "pending");
  await f.step();
  assert.equal(count, 2);
  assert.equal(f.remote.merges.length, 0);
  const next = "c".repeat(40);
  f.remote.pr.head.sha = next;
  await f.step();
  assert.equal(f.journal.read().active.mergeHead, undefined);
  assert.equal(f.journal.read().epicLifecycle.workflows.pr.sha, next);
  statuses.pr = "success";
  await f.step();
  assert.match(f.journal.read().active.dispatch.text, new RegExp(next));
  assert.equal(f.remote.merges.length, 0);
  f.review(next);
  await f.step();
  await f.step();
  assert.ok(f.remote.merges[0].includes(`sha=${next}`));
  assert.ok(requests.every(({ name }) => name === "pr"));
});

test("Fehlgeschlagene oder ausbleibende Pflicht-CI führt zur Nacharbeit am selben PR", async (t) => {
  for (const failed of [false, true]) {
    const f = fixture(t);
    let time = Date.now();
    f.deps.now = () => time;
    const { statuses } = workflows(f, ["verify", "pull_request"]);
    f.review();
    if (!failed) {
      await f.step();
      time += 1_800_000;
      statuses.verify = "pending";
      await f.step();
      time += 1_800_000;
    } else statuses.verify = "failure";
    await f.step();
    const { active } = f.journal.read();
    assert.equal(active.phase, "dispatch");
    assert.equal(active.reviews[24], undefined);
    assert.match(active.dispatch.text, /verify\.yml/);
    assert.equal(f.remote.merges.length, 0);
    assert.equal(f.remote.created, 1);
  }
});

test("Die CI auf dev gilt für die Merge-Revision und sperrt Abnahme bei Fehler", async (t) => {
  const f = fixture(t);
  const { requests, statuses } = workflows(f, ["verify", "push"]);
  let submitted = 0;
  f.deps.delivery = {
    deploy: async () => {
      submitted++;
    },
  };
  f.review();
  await f.step();
  await f.step();
  await f.step();
  assert.equal(f.journal.read().active.phase, "deploy");
  assert.equal(requests.length, 0);
  await f.step();
  assert.equal(f.journal.read().active.phase, "deploy");
  statuses.verify = "failure";
  await f.step();
  assert.equal(f.journal.read().active.phase, "diagnosis");
  assert.match(f.journal.read().active.diagnosis.reason, /Pflicht-CI/);
  assert.deepEqual(
    requests,
    Array(2).fill({ name: "verify", sha: integrated }),
  );
  assert.equal(submitted, 0);
});

test("Optionale Fehler werden einmal gemeldet, manuelle und verschobene Module bleiben unberührt", async (t) => {
  const f = fixture(t);
  const { requests, statuses } = workflows(
    f,
    ["optional", "pull_request", false],
    ["manual", "manual", false],
    ["later", "push", true, "deferred"],
  );
  let time = Date.now();
  f.deps.now = () => time;
  f.review();
  statuses.optional = "pending";
  await f.step();
  await f.step();
  await f.step();
  assert.equal(f.remote.merges.length, 1);
  assert.equal(f.journal.read().epicLifecycle.observations.length, 1);
  time += 61_000;
  statuses.optional = "failure";
  f.deps.delivery = { deploy: async () => ({ status: "processing" }) };
  await f.step();
  const run = f.journal.read();
  assert.deepEqual(run.epicLifecycle.observations, []);
  assert.equal(run.pendingNotifications, 1);
  assert.equal(f.journal.dueNotice(time).event, "automation");
  await f.step();
  assert.equal(f.journal.read().pendingNotifications, 1);
  assert.ok(
    requests.every(({ name, sha }) => name === "optional" && sha === head),
  );
});

test("Nachprüfung eines geschlossenen Tickets liest den integrierten Stand ohne Checkout", async (t) => {
  const f = fixture(t, "owner");
  f.review();
  await f.step();
  const next = "d".repeat(40);
  Object.assign(f.remote.pr, {
    merged: true,
    state: "closed",
    merge_commit_sha: integrated,
    merged_at: "2026-01-02T03:04:05Z",
  });
  f.remote.pr.head.sha = next;
  f.deps.github.verifyEpic = () =>
    assert.fail("Kein offenes Ticket für ein nachträgliches Review anfordern");
  f.deps.epic.prepareCheckout = () => assert.fail("Kein Branchwechsel");
  const prompts = [];
  f.deps.sessions = async () => ({
    inspect: () => ({ state: "idle" }),
    prompt: async ({ text, stillCurrent }) => {
      assert.ok(await stillCurrent());
      prompts.push(text);
    },
  });
  await f.step();
  f.remote.pr.head.sha = head;
  await assert.rejects(f.step(), /Integrierter Stand/);
  assert.equal(prompts.length, 0);
  f.remote.pr.head.sha = next;
  await f.step();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /nur lesend/);
  assert.match(prompts[0], new RegExp(integrated));
  assert.doesNotMatch(prompts[0], /Pushe nur/);
  f.review(next);
  await f.step();
  assert.equal(f.journal.read().active.phase, "deploy");
  assert.equal(f.remote.merges.length, 0);
});

test("Ohne Merge geschlossener PR bleibt zugeordnet und benötigt nach neuem Push ein neues Review", async (t) => {
  const f = fixture(t, "owner");
  f.review();
  await f.step();
  f.remote.pr.state = "closed";
  await f.step();
  assert.equal(f.journal.read().active.phase, "closed-pr");
  assert.equal(await f.step(), false);
  assert.equal(f.remote.created, 1);
  assert.deepEqual(f.remote.merges, []);
  assert.equal(f.journal.read().lastDelivery, null);
  f.remote.pr.state = "open";
  f.remote.pr.head.sha = "d".repeat(40);
  await f.step();
  await f.step();
  assert.equal(f.journal.read().active.phase, "dispatch");
  assert.match(f.journal.read().active.dispatch.text, /code_reviewer/);
  assert.equal(f.journal.read().active.mergeHead, undefined);
  assert.equal(f.remote.created, 1);
});

test("Manueller Merge erinnert nur nach erneutem PR-Abgleich und löscht veraltete Hinweise", async (t) => {
  const f = fixture(t, "owner");
  let time = Date.now();
  f.deps.now = () => time;
  const calls = [];
  const api = {
    announce: async () => true,
    notify: async (_session, id, type, clear) =>
      calls.push({ id, type, clear: !!clear }),
    inspect: async () => ({ state: "idle" }),
  };
  f.deps.sessions = async () => api;
  f.review();
  await f.step();
  const run = () => f.journal.read();
  await publishNotice(f.journal, run(), api, f.deps.now);
  await f.step();
  assert.equal(calls.length, 1);
  time += 600_000;
  await mergeReminder(f.journal, run(), api, f.deps.now);
  assert.equal(calls.length, 1);
  await f.step();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  time += 600_000;
  f.remote.pr.head.sha = "d".repeat(40);
  await f.step();
  await mergeReminder(f.journal, run(), api, f.deps.now);
  assert.deepEqual(calls[2], { ...calls[0], clear: true });
  assert.equal(run().mergeReminder, undefined);
});

test("Ralph requests an independent review and merges only its reported head", async (t) => {
  const { remote, step, review, journal } = fixture(t);
  await step();
  assert.match(journal.read().active.dispatch.text, /code_reviewer/);
  assert.equal(remote.merges.length, 0);
  review();
  await step();
  assert.equal(journal.read().active.phase, "merge");
  await step();
  assert.deepEqual(remote.merges, [
    ["-X", "PUT", "-f", `sha=${head}`, "-f", "merge_method=squash"],
  ]);
  await step();
  assert.equal(journal.read().active.completion.sha, integrated);
  assert.equal(remote.created, 1);
});

test("Owner profile waits; a change to automatic merge requires a profile decision", async (t) => {
  const { remote, step, review, journal, policy } = fixture(t, "owner");
  review();
  await step();
  await step();
  assert.equal(journal.read().active.phase, "owner-merge");
  assert.equal(remote.merges.length, 0);
  assert.throws(() => checkPolicy({ policy }, { ...policy, merge: "ralph" }));
});

test("A push or pause before merge stops the PUT", async (t) => {
  const { github, remote } = fixture(t);
  const pr = await github.snapshot(item, { create: true });
  const attempt = (current) =>
    github.merge(item, pr, { reviewedHead: head }, () => current);
  assert.equal(await attempt(false), "waiting");
  remote.pr.head.sha = "c".repeat(40);
  assert.equal(await attempt(true), "waiting");
  assert.equal(remote.merges.length, 0);
});

test("A different head merged by the owner goes back to review before delivery", async (t) => {
  const { remote, step, review, journal } = fixture(t, "owner");
  review();
  await step();
  const next = "c".repeat(40);
  remote.pr.head.sha = next;
  Object.assign(remote.pr, {
    merged: true,
    state: "closed",
    merge_commit_sha: integrated,
    merged_at: "2026-01-02T03:04:05Z",
  });
  await step();
  const pending = journal.read().active;
  assert.equal(pending.phase, "dispatch");
  assert.equal(pending.completion, undefined);
  assert.match(pending.dispatch.text, new RegExp(`24:${next}`));
  review(next);
  await step();
  assert.equal(journal.read().active.phase, "deploy");
  assert.equal(journal.read().active.completion.pulls[0].head, next);
  assert.equal(remote.merges.length, 0);
});

test("A restart keeps the delivery target and adapter, independent of timeout", (t) => {
  const { journal } = fixture(t);
  const setup = {
    repo,
    git: "app",
    merge: "ralph",
    feedback: "required",
    builds: ["ios"],
    releases: [],
    deployments: [],
  };
  const policy = (changes) =>
    epicPolicy(repo, setup, {
      environment: "test",
      target: "beta",
      adapter: "/tools/test",
      ...changes,
    });
  journal.edit((run) => {
    run.epicLifecycle.policy = policy();
    run.active.phase = "deploy";
  });
  const flow = journal.read().epicLifecycle;
  checkPolicy(flow, policy({ timeoutMs: 20000 }));
  assert.throws(() => checkPolicy(flow, policy({ target: "other" })));
  assert.throws(() => checkPolicy(flow, policy({ adapter: "/tools/other" })));
});

test("New feedback goes to the agent; answered comments need no extra approval", async (t) => {
  const { github, remote } = fixture(t);
  const pr = await github.snapshot(item, { create: true });
  remote.reviews.push({
    id: 17,
    state: "COMMENTED",
    user: project.owner,
    commit_id: head,
    body: "Why?",
  });
  assert.equal((await github.review(item, pr)).batch.body, "Why?");
  assert.equal(
    await github.merge(item, pr, { reviewedHead: head }, () => true),
    "waiting",
  );
  assert.equal(
    (await github.review(item, pr, { handled: ["17"] })).state,
    "ready",
  );
  assert.equal(remote.merges.length, 0);
});

test("GitHub blocked: wait for approval and send failed required checks for repair", async (t) => {
  const { github, remote } = fixture(t);
  remote.pr.mergeable_state = "blocked";
  const pr = await github.snapshot(item, { create: true });
  const attempt = () =>
    github.merge(item, pr, { reviewedHead: head }, () => true);
  remote.checks.push({ isRequired: false, state: "FAILURE" });
  assert.equal(await attempt(), "waiting");
  remote.checks.push({
    isRequired: true,
    status: "COMPLETED",
    conclusion: "FAILURE",
  });
  assert.equal(await attempt(), "failed");
  assert.equal(remote.merges.length, 0);
});

test("A GitHub refusal never falls back to another merge path", async (t) => {
  const { remote, step, review, journal } = fixture(t);
  remote.denied = true;
  review();
  await step();
  await assert.rejects(step(), /HTTP 405/);
  assert.equal(remote.merges.length, 1);
  assert.equal(journal.read().active.phase, "merge");
});

test("A lost merge response is reconciled from the integrated dev commit", async (t) => {
  const { remote, step, review, journal } = fixture(t);
  remote.lost = true;
  review();
  await step();
  await assert.rejects(step(), /GitHub-App/);
  await step();
  assert.equal(journal.read().active.phase, "deploy");
  assert.equal(journal.read().active.completion.sha, integrated);
  assert.equal(remote.merges.length, 1);
});

test("Epic setup and recovery stay disabled on the public fork", async (t) => {
  for (const merge of ["owner", "ralph"]) {
    const { github, remote } = fixture(t, merge);
    delete remote.repository.private;
    await assert.rejects(github.preflight(), /privates Repo/);
    remote.repository.private = false;
    await assert.rejects(github.preflight(), /privates Repo/);
    remote.repository.default_branch = "master";
    await assert.rejects(github.recoveryEvidence("master"), /privates Repo/);
    remote.repository.private = true;
    await assert.rejects(github.preflight(), /main oder dev/);
    remote.repository.default_branch = "dev";
    assert.equal(await github.preflight(), true);
    assert.equal(remote.created, 0);
    assert.deepEqual(remote.merges, []);
  }
});
