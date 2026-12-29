import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createGitHub } from "../ralph/github.mjs";
import { createEpicGitHub, epicBranch } from "../ralph/epic-github.mjs";
import { branchPolicy, recoverRemote } from "../ralph/remote-recovery.mjs";

const repo = "example/app";
const root = `repos/${repo}`;
const sha = "a".repeat(40);
const head = "b".repeat(40);
const repository = {
  id: "R",
  nameWithOwner: repo,
  defaultBranchRef: { name: "dev", target: { oid: sha } },
};
const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
const labels = (...names) => page(names.map((name) => ({ name })));
const current = () => true;
const completion = { sha, pulls: [{ number: 42, head }] };
const result = {
  status: "available",
  sha,
  build: "dev-123",
  acceptance: { sha, verifiedAt: "2026-01-02T03:04:05Z" },
};

function fixture(
  t,
  { merge = "owner", feedback = "required", cycle = 1 } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "ralph-bug-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = {
    branch: "dev",
    appLogin: "test[bot]",
    appId: 7,
    policy: { repo, merge, feedback, git: "app", targets: [] },
  };
  const issue = {
    id: "I",
    number: 12,
    repository,
    title: "Speichern",
    body: "Die Eingabe geht verloren. Sie soll erhalten bleiben.",
    state: "OPEN",
    locked: false,
    parent: null,
    subIssues: { totalCount: 0 },
    author: { login: "author" },
    labels: labels("type:bug"),
    reopenings: { totalCount: cycle },
    assignedActors: { totalCount: 0 },
    linkedBranches: { totalCount: 0 },
    closedByPullRequestsReferences: { totalCount: 0 },
    issueDependenciesSummary: { blockedBy: 0 },
  };
  const github = createGitHub({
    directory,
    repo,
    epicMode: true,
    run: async (name, args) => {
      if (name === "git") return `https://github.com/${repo}.git`;
      if (args[3] === `${root}/collaborators/author/permission`)
        return '{"permission":"write"}';
      assert.equal(args[3], "graphql");
      const issues = page(args.includes("label=type:bug") ? [issue] : []);
      return JSON.stringify({
        data: {
          viewer: { login: "test" },
          repository: { ...repository, issues, issue },
        },
      });
    },
  });
  const item = { kind: "bug", number: 12, cycle, id: "I", title: issue.title };
  const branch = epicBranch(item);
  const project = { full_name: repo };
  const pr = {
    number: 42,
    state: "open",
    merged: false,
    draft: false,
    base: { ref: "dev", repo: project },
    head: { ref: branch, repo: project, sha: head },
    mergeable: true,
    mergeable_state: "clean",
  };
  const writes = [];
  const integrate = () =>
    Object.assign(pr, {
      state: "closed",
      merged: true,
      merge_commit_sha: sha,
      merged_at: "2026-01-02T03:04:05Z",
    });
  function respond(endpoint, args) {
    switch (endpoint) {
      case root:
        return {
          private: true,
          default_branch: "dev",
          allow_squash_merge: true,
        };
      case `${root}/branches/dev`:
        return { commit: { sha } };
      case "graphql":
        return { data: { node: issue } };
      case `${root}/pulls?per_page=100`:
        return pr.body ? [pr] : [];
      case `${root}/git/matching-refs/heads/feature/`:
      case `${root}/git/matching-refs/heads/${branch}`:
        return [{ ref: `refs/heads/${branch}`, object: { sha: head } }];
      case `${root}/pulls`:
        assert.ok(args.includes("head=" + branch));
        assert.ok(args.includes("base=dev"));
        pr.body = args.find((field) => field.startsWith("body=")).slice(5);
        return pr;
      case `${root}/pulls/42`:
        return pr;
      case `${root}/pulls/42/reviews?per_page=100`:
        return [];
      case `${root}/pulls/42/merge`:
        assert.ok(args.includes("sha=" + head));
        writes.push("merge");
        integrate();
        return { merged: true, sha };
      case `${root}/compare/${sha}...dev`:
        return { status: "identical", merge_base_commit: { sha } };
      case `${root}/issues?state=all&labels=type%3Aepic&per_page=100`:
        return [];
      case `${root}/issues/12/comments?per_page=100`:
        return [];
      case `${root}/issues/12/comments`:
        writes.push("comment");
        return {
          body: args.find((field) => field.startsWith("body=")).slice(5),
          user: { type: "Bot", login: config.appLogin },
          performed_via_github_app: { id: config.appId },
        };
      case `${root}/issues/12`:
        if (args.includes("PATCH")) {
          writes.push("close");
          issue.state = "CLOSED";
        }
        return {
          number: 12,
          node_id: "I",
          state: issue.state.toLowerCase(),
          state_reason: "completed",
          labels: issue.labels.nodes,
          title: issue.title,
          body: issue.body,
          issue_dependencies_summary: {
            blocked_by: issue.issueDependenciesSummary?.blockedBy,
          },
          sub_issues_summary: { total: issue.subIssues.totalCount },
        };
      default:
        assert.fail(endpoint);
    }
  }
  const api = createEpicGitHub({
    directory,
    repo,
    config,
    workspace: () => ({
      repo,
      checkout: directory,
      token: async () => "synthetic",
    }),
    execute: async (_name, args) => {
      const json = JSON.stringify(respond(args[3], args.slice(4)));
      return {
        stdout: args.includes("--paginate")
          ? Buffer.from(json).toString("base64")
          : json,
      };
    },
  });
  return {
    api,
    github,
    issue,
    item,
    pr,
    writes,
    integrate,
    config,
    directory,
    create: () => api.snapshot(item, { create: true }),
    recover: () =>
      recoverRemote(
        { github, epic: { github: api, config } },
        branch,
        directory,
      ),
  };
}

test("Epic queue selects a free reopened Bug without Story claims", async (t) => {
  const { github, item, issue } = fixture(t);
  assert.equal(await github.select({ epicOnly: true }), null);
  const selected = await github.select({
    completed: [{ number: 12, cycle: 0 }],
  });
  assert.equal(selected.kind, "bug");
  assert.equal(selected.cycle, 1);
  assert.equal(selected.claimId, undefined);
  assert.equal(await github.verifyEpic(selected), true);
  assert.equal(await github.select({ completed: [item] }), null);
  issue.linkedBranches = {
    ...page([{ ref: { name: "feature/bug-12", repository } }]),
    totalCount: 1,
  };
  assert.equal(await github.verifyEpic(selected), true);
  issue.linkedBranches.nodes[0].ref.name = "feature/bug-12-r1";
  assert.equal(await github.verifyEpic(selected), false);
  issue.linkedBranches = { totalCount: 0 };
  issue.reopenings.totalCount++;
  assert.equal(await github.verifyEpic(selected), false);
});

test("Erststart mit eigenständigem Bug ohne Milestone, kein überholter oder geschlossener Stand", async (t) => {
  const { github, issue } = fixture(t);
  const selected = await github.select({ setup: true });
  assert.ok(selected.setupRevision);
  assert.equal(await github.verifyEpic(selected), true);
  issue.body = "Der Fehler betrifft auch den zweiten Nutzerweg.";
  assert.equal(await github.verifyEpic(selected), false);
  issue.milestone = { id: "M", state: "CLOSED" };
  assert.equal(await github.select({ setup: true }), null);
});

test("Sub-issues, holds, incomplete reports and unknown or open blockers stay out", async (t) => {
  const { github, issue, item } = fixture(t);
  for (const patch of [
    { parent: { id: "P" } },
    { subIssues: { totalCount: 1 } },
    { locked: true },
    { labels: labels("type:bug", "execution:manual") },
    { labels: labels("type:bug", "type:epic") },
    { body: "<!-- ralph:manual -->\nProblem" },
    { body: "<!-- note -->" },
    { body: "### Wie lässt sich der Fehler auslösen?\nKlick" },
    {
      body: "### Was passiert?\nVerlust\n### Was sollte passieren?\n_No response_",
    },
    { issueDependenciesSummary: null },
    { issueDependenciesSummary: { blockedBy: 1 } },
    { assignedActors: { totalCount: 1 } },
    { closedByPullRequestsReferences: { totalCount: 1 } },
  ]) {
    const original = { ...issue };
    Object.assign(issue, patch);
    assert.equal(await github.select(), null);
    if (
      patch.parent ||
      patch.labels?.nodes.some((label) => label.name === "type:epic")
    )
      await assert.rejects(github.verifyEpic(item), /parent or type/);
    else assert.equal(await github.verifyEpic(item), false);
    Object.assign(issue, original);
  }
});

test("Bug PR binds kind, cycle, project, branch and policy", async (t) => {
  const { create, api, item, pr } = fixture(t);
  await create();
  assert.equal(pr.head.ref, "feature/bug-12-r1");
  assert.match(pr.body, /ralph-bug:12:1/);
  const body = pr.body;
  for (const invalid of [
    body.replace("12:1", "12:0"),
    body.replace("bug:12:1", "epic:12"),
    body + "\n<!-- ralph-epic:12 -->",
    body.replace("policy:", "policy:0"),
  ]) {
    pr.body = invalid;
    await assert.rejects(api.snapshot(item));
  }
  pr.body = body;
  pr.head.ref = "feature/bug-12";
  await assert.rejects(api.snapshot(item));
  pr.head.ref = epicBranch(item);
  pr.head.repo = { full_name: "other/app" };
  await assert.rejects(api.snapshot(item));
});

test("Owner merge needs current PR proof and a fresh unblocked Bug", async (t) => {
  const { create, api, item, issue, integrate, writes } = fixture(t, {
    cycle: 0,
  });
  const pr = await create();
  assert.equal(pr.head.ref, "feature/bug-12");
  await assert.rejects(api.merge(item, pr, { reviewedHead: head }, current));
  integrate();
  await assert.rejects(api.finish(item, sha, current));
  await assert.rejects(
    api.finish(item, sha, current, { sha, pulls: [{ number: 42, head: sha }] }),
  );
  const finish = () => api.finish(item, sha, current, completion, result);
  await assert.rejects(
    api.finish(item, sha, current, completion, { ...result, acceptance: null }),
    /Testbeleg/,
  );
  issue.reopenings.totalCount = 1;
  await assert.rejects(finish());
  issue.reopenings.totalCount = 0;
  issue.parent = { id: "parent" };
  await assert.rejects(finish());
  issue.parent = null;
  issue.issueDependenciesSummary.blockedBy = 1;
  await assert.rejects(finish());
  issue.issueDependenciesSummary.blockedBy = 0;
  issue.labels = labels("type:bug", "release:manual");
  await assert.rejects(finish());
  assert.deepEqual(writes, []);
  issue.labels = labels("type:bug");
  await finish();
  await finish();
  assert.deepEqual(writes, ["close"]);
});

test("App merge needs the reviewed head; automatic closure needs acceptance on dev", async (t) => {
  const { create, api, item, writes, issue, config } = fixture(t, {
    merge: "ralph",
    feedback: "continue",
  });
  const pr = await create();
  await assert.rejects(api.merge(item, pr, { reviewedHead: sha }, current));
  issue.reopenings.totalCount++;
  await assert.rejects(api.merge(item, pr, { reviewedHead: head }, current));
  await assert.rejects(api.snapshot(item));
  issue.reopenings.totalCount--;
  assert.equal(
    await api.merge(item, pr, { reviewedHead: head }, current),
    "submitted",
  );
  const active = { item, completion };
  await assert.rejects(
    api.completeAutomatic(active, { ...result, acceptance: null }, current),
  );
  await assert.rejects(api.finish(item, sha, current, completion));
  config.policy.targets = ["builds/android"];
  await assert.rejects(
    api.completeAutomatic(active, result, current),
    /Testbeleg/,
  );
  config.policy.targets = [];
  assert.deepEqual(writes, ["merge"]);
  await api.completeAutomatic(active, result, current);
  assert.deepEqual(writes, ["merge", "comment", "close"]);
});

test("Recovery binds unpublished work and PR to this Bug cycle and rechecks merged heads", async (t) => {
  const { create, item, issue, config, recover, directory, integrate } =
    fixture(t);
  await assert.rejects(recover());
  branchPolicy(directory, item, config.policy, true);
  assert.equal((await recover()).phase, "dispatch");
  await create();
  const active = await recover();
  assert.equal(active.pr.number, 42);
  assert.equal(active.item.cycle, 1);
  issue.reopenings.totalCount = 2;
  assert.equal(await recover(), null);
  issue.reopenings.totalCount = 1;
  integrate();
  const merged = await recover();
  assert.equal(merged.phase, "working");
  assert.equal(merged.pr.head, head);
  issue.reopenings.totalCount = 2;
  assert.equal(await recover(), null);
});

test("Geschlossener Bug-PR bleibt am belegten Head ohne Schreibauftrag, veraltete Zyklen entfallen", async (t) => {
  const { create, pr, issue, writes, recover } = fixture(t);
  await create();
  pr.state = "closed";
  const active = await recover();
  assert.equal(active.phase, "closed-pr");
  assert.equal(active.pr.number, 42);
  assert.equal(active.pr.head, head);
  assert.equal(active.recoveryReason, undefined);
  assert.equal(active.dispatch, undefined);
  issue.reopenings.totalCount++;
  assert.equal(await recover(), null);
  assert.deepEqual(writes, []);
});
