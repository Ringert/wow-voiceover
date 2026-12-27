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
        if (remote.denied) {
          throw Object.assign(new Error(), {
            stderr: "gh: blocked (HTTP 405)",
          });
        }
        Object.assign(remote.pr, {
          merged: true,
          state: "closed",
          merge_commit_sha: integrated,
          merged_at: "2026-01-02T03:04:05Z",
        });
        if (remote.lost) {
          throw new Error("lost response");
        }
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
      signalReady: true,
      signalConnection: "ready",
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
  return { github, remote, journal, step, review, policy };
}

test("Epic setup and recovery stay disabled on the public fork", async (t) => {
  for (const merge of ["owner", "ralph"]) {
    const { github, remote } = fixture(t, merge);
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
