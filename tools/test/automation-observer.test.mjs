import assert from "node:assert/strict";
import test from "node:test";
import { observeAutomation } from "../ralph/automation.mjs";

const repo = "Example/App";
const sha = "a".repeat(40);
const ci = {
  kind: "ci",
  name: "checks",
  required: true,
  trigger: "push",
  state: "active",
  branch: "dev",
  workflow: "checks.yml",
};

const build = {
  ...ci,
  kind: "builds",
  name: "mobile",
  required: false,
  workflow: "mobile.yml",
};

const pr = { ...ci, trigger: "pull_request" };

function run(entry, number, overrides = {}) {
  return {
    id: 100 + number,
    run_number: number,
    path: `.github/workflows/${entry.workflow}`,
    event: entry.trigger,
    head_sha: sha,
    head_branch: "dev",
    repository: { id: 5, full_name: repo.toLowerCase() },
    status: "completed",
    conclusion: "success",
    ...overrides,
  };
}

function linked(number) {
  return {
    number,
    base: { ref: "dev", repo: { id: 5 } },
    head: { sha, ref: `feature/${number}`, repo: { id: 5 } },
  };
}

function response(...runs) {
  return JSON.stringify({ total_count: runs.length, workflow_runs: runs });
}

function observe(automation, pull, runGitHub, changes = {}) {
  return observeAutomation({
    settings: { automation },
    repo,
    sha,
    pull,
    runGitHub,
    ...changes,
  });
}

test("Zwei PRs mit gleicher SHA behalten ihren eigenen jüngsten CI-Lauf", async () => {
  const first = run(pr, 2, {
    head_branch: "feature/10",
    pull_requests: [linked(10)],
    conclusion: "failure",
  });

  const second = run(pr, 3, {
    head_branch: "feature/11",
    pull_requests: [linked(11)],
  });

  const older = { ...first, id: 101, run_number: 1, conclusion: "success" };
  const calls = [];
  const read = async (command, args) => {
    calls.push([command, ...args]);

    return response(older, second, first);
  };

  const settings = [pr, ci, build];
  const [[a], [b]] = await Promise.all([
    observe(settings, 10, read),
    observe(settings, 11, read),
  ]);

  assert.deepEqual(a, {
    kind: "ci",
    name: "checks",
    required: true,
    workflow: "checks.yml",
    state: "failed",
    runId: 102,
  });
  assert.deepEqual(b, { ...a, state: "success", runId: 103 });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.deepEqual(call, [
      "gh",
      "api",
      "--method",
      "GET",
      `repos/${repo}/actions/workflows/checks.yml/runs?event=pull_request&head_sha=${sha}&per_page=100`,
    ]);
  }
});

test("PR-Nummer, Base, Repository, Branch und verknüpfter Head müssen passen", async () => {
  const link = linked(10);
  for (const links of [
    [],
    [link, linked(11)],
    [linked(11)],
    [{ ...link, base: { ref: "main", repo: { id: 5 } } }],
    [{ ...link, base: { ref: "dev", repo: { id: 6 } } }],
    [{ ...link, head: { ...link.head, sha: "b".repeat(40) } }],
    [{ ...link, head: { ...link.head, repo: { id: 6 } } }],
    [{ ...link, head: { ...link.head, ref: "other" } }],
  ]) {
    const item = run(pr, 2, {
      head_branch: "feature/10",
      pull_requests: links,
    });

    const [result] = await observe([pr], 10, async () => response(item));
    assert.equal(result.state, "unknown");
    assert.equal(result.runId, undefined);
  }
});

test("dev liest Pflicht-CI und optionale Push-Ziele, isoliert Fehler und gibt keine Rohdaten zurück", async () => {
  const backend = {
    ...build,
    kind: "deployments",
    name: "api",
    workflow: "api.yaml",
  };

  const entries = [
    build,
    backend,
    ci,
    pr,
    { ...build, required: true, workflow: "adapter.yml" },
    { ...ci, state: "deferred" },
    { ...ci, branch: "staging" },
    { ...ci, branch: "main" },
    { ...build, workflow: undefined },
    { ...build, kind: "releases", trigger: "manual" },
  ];

  const calls = [];
  const results = await observe(entries, null, async (_command, args) => {
    const path = args.at(-1);
    calls.push(path);
    if (path.includes("/mobile.yml/")) {
      throw new Error("private diagnostic");
    }
    if (path.includes("/api.yaml/")) {
      return response(
        run(backend, 2, {
          conclusion: "cancelled",
          html_url: "https://example.invalid",
        }),
      );
    }

    return response(
      run(ci, 3, { status: "queued", conclusion: null }),
      run(ci, 1),
    );
  });

  assert.equal(calls.length, 3);
  assert.ok(
    calls.every((path) =>
      path.endsWith(`?event=push&head_sha=${sha}&branch=dev&per_page=100`),
    ),
  );
  assert.deepEqual(results, [
    {
      kind: "builds",
      name: "mobile",
      required: false,
      workflow: "mobile.yml",
      state: "unknown",
    },
    {
      kind: "deployments",
      name: "api",
      required: false,
      workflow: "api.yaml",
      state: "failed",
      runId: 102,
    },
    {
      kind: "ci",
      name: "checks",
      required: true,
      workflow: "checks.yml",
      state: "pending",
      runId: 103,
    },
  ]);
});

test("Keine Erfolgsmeldung bei fremden, unvollständigen oder unklaren Daten", async () => {
  const good = run(ci, 1);
  const invalid = [
    "broken",
    response(),
    JSON.stringify({ total_count: 101, workflow_runs: [good] }),
    response(good, good),
    ...[
      { id: 0 },
      { head_branch: "main" },
      { event: "workflow_dispatch" },
      { path: "other.yml" },
      { head_sha: "b".repeat(40) },
      { repository: { id: 5, full_name: "foreign/app" } },
      { repository: null },
      { status: "other" },
      { conclusion: null },
    ].map((change) => response({ ...good, ...change })),
  ];

  for (const data of invalid) {
    const [result] = await observe([ci], null, async () => data);
    assert.equal(result.state, "unknown");
  }
});

test("Ungültige Parameter und inaktive Ziele führen zu keiner Anfrage", async () => {
  let calls = 0;
  const read = async () => {
    calls++;
  };

  for (const changes of [
    { repo: "../app" },
    { sha: "bad" },
    { pull: 0 },
    { pull: undefined },
  ]) {
    const [result] = await observe([ci, pr], null, read, changes);
    assert.equal(result.state, "unknown");
  }
  assert.deepEqual(
    await observe(
      [
        { ...ci, state: "disabled" },
        { ...ci, trigger: "manual" },
      ],
      null,
      read,
    ),
    [],
  );
  assert.equal(calls, 0);
});
