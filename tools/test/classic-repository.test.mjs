import assert from "node:assert/strict";
import test from "node:test";
import { createGitHub } from "../ralph/github.mjs";
import { stepClassic } from "../ralph/classic-engine.mjs";

const repo = "example/app";
const sha = "a".repeat(40);
const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
const claimId = "11b4ca35-4381-4daf-a35d-9f4bcae8c1d9";

function fixture(cycle = 0, epicMode = false) {
  const repository = {
    id: "R",
    nameWithOwner: repo,
    defaultBranchRef: { name: "main", target: { oid: sha } },
  };
  const item = { id: "I", number: 7, kind: "bug", cycle, claimId };
  const issue = {
    ...item,
    repository,
    parent: null,
    author: { login: "worker" },
    state: "CLOSED",
    stateReason: "COMPLETED",
    milestone: null,
    issueDependenciesSummary: { blockedBy: 0 },
    labels: page([{ name: "type:bug" }, { name: "implementation-ready" }]),
    reopenings: { totalCount: cycle },
  };
  const pr = {
    number: 18,
    state: "MERGED",
    headRefName: "issue/FOREIGN-7",
    baseRefName: "main",
    headRepository: repository,
    baseRepository: repository,
    headRefOid: "c".repeat(40),
    mergeCommit: { oid: sha },
    body: "Closes #7",
    closingIssuesReferences: page([{ id: item.id }]),
  };
  const data = {
    comments: [],
    variables: [{ name: "PROJECT_KEY", value: "APP" }],
  };
  const run = async (command, args) => {
    if (command === "git") return `https://github.com/${repo}.git`;
    const path = args[3];
    if (path === "graphql") {
      const request = args[5];
      if (request.includes("query IssueState"))
        return JSON.stringify({
          data: {
            repository: { ...repository, issue },
            viewer: { login: "worker" },
          },
        });
      assert.match(request, /query Deliveries/);
      return JSON.stringify({
        data: { node: { closedByPullRequestsReferences: page([pr]) } },
      });
    }
    assert.ok(!args.includes("-f"), "Keine Schreibaktion");
    if (path.includes("/compare/"))
      return JSON.stringify({
        status: "identical",
        merge_base_commit: { sha },
      });
    if (path.endsWith("/actions/variables?per_page=100")) {
      assert.deepEqual(args.slice(4), ["--paginate", "--jq", "tojson"]);
      if (data.denied) throw new Error("Variables denied");
      if (data.versions)
        return JSON.stringify({
          variables: data.versions.shift(),
          total_count: 1,
        });
      return JSON.stringify({
        variables: data.variables,
        total_count: data.count ?? data.variables.length,
      });
    }
    if (path.endsWith("/issues/7/comments?per_page=100"))
      return JSON.stringify(data.comments);
    if (path.endsWith("/collaborators/worker/permission"))
      return '{"permission":"write"}';
    assert.fail(path);
  };
  const hub = createGitHub({ directory: "/checkout", repo, run, epicMode });
  return { hub, item, issue, pr, data };
}

test("Klassische Abnahme prüft Projektkürzel und Wiedereröffnungszyklus am nativen PR", async () => {
  for (const cycle of [0, 2]) {
    const { hub, item, pr } = fixture(cycle);
    const suffix = cycle ? "-r2" : "";
    pr.headRefName = `issue/FOREIGN-7${suffix}`;
    assert.equal(await hub.completion(item), null);
    pr.headRefName = "issue/APP-7-r1";
    assert.equal(await hub.completion(item), null);
    pr.headRefName = `issue/APP-7${suffix}`;
    assert.equal((await hub.completion(item)).sha, sha);
  }
});

test("PROJECT gilt nur bei nachweislich fehlender Repository-Variable", async () => {
  const { hub, item, data, pr } = fixture();
  pr.headRefName = "issue/PROJECT-7";
  data.variables = [];
  data.denied = true;
  await assert.rejects(hub.completion(item), /denied/);
  data.denied = false;
  data.count = 1;
  await assert.rejects(hub.completion(item), /Incomplete/);
  data.count = 0;
  assert.equal((await hub.completion(item)).sha, sha);
});

test("Während der Abnahme geänderte Projektkennung verhindert die Lieferung", async () => {
  const { hub, item, data, pr } = fixture();
  pr.headRefName = "issue/APP-7";
  data.versions = [data.variables, [{ name: "PROJECT_KEY", value: "OTHER" }]];
  assert.equal(await hub.completion(item), null);
  assert.equal(data.versions.length, 0);
});

test("Ungeeignete Auswahl wird verworfen, eine bereits geschriebene Reservierung bleibt zur Klärung erhalten", async () => {
  const { hub, item, data, issue } = fixture();
  issue.state = "OPEN";
  issue.issueDependenciesSummary.blockedBy = 1;
  assert.equal(await hub.claim(item), false);
  data.comments.push({
    body: `<!-- ralph:claim ${claimId} cycle=0 -->`,
    user: { login: "worker" },
  });
  await assert.rejects(hub.claim(item), /reservation/);
});

for (const [change, update] of [
  [
    "neuer Parent",
    (issue) => {
      issue.parent = { id: "parent" };
    },
  ],
  [
    "fehlendes Typ-Label",
    (issue) => {
      issue.labels.nodes.shift();
    },
  ],
  [
    "anderer zulässiger Typ",
    (issue) => {
      issue.labels.nodes[0].name = "type:epic";
    },
  ],
]) {
  test(`Geänderte Auswahl: ${change} vor und nach der Reservierung`, async () => {
    const { hub, item, data, issue } = fixture();
    issue.state = "OPEN";
    update(issue);
    const run = { active: { phase: "reserve", item } };
    const reserve = () =>
      stepClassic(null, run, { github: hub }, (change) => change(run));
    await reserve();
    assert.equal(run.active, null);
    data.comments.push({
      body: `<!-- ralph:claim ${claimId} cycle=0 -->`,
      user: { login: "worker" },
    });
    run.active = { phase: "reserve", item };
    await assert.rejects(reserve(), /reservation/);
    assert.equal(run.active.item, item);
    await assert.rejects(hub.owns(item), /identity, parent or type/);
    const epic = fixture(0, true);
    update(epic.issue);
    await assert.rejects(epic.hub.claim(epic.item), /identity, parent or type/);
  });
}

test("Bei geänderter Ticketidentität bleibt die Reservierung gesperrt", async () => {
  const { hub, item, issue } = fixture();
  issue.id = "anderes Ticket";
  await assert.rejects(hub.claim(item), /identity/);
});

test("Der klassische Auftrag nennt beim Link-Check den vollständigen geprüften PR-Head", async () => {
  const run = {
    checkout: "/source",
    worktree: "/worktree",
    repo,
    sessionID: "ses_classic",
    active: { item: fixture().item, phase: "session", operation: "op" },
  };
  await stepClassic(null, run, {}, (change) => change(run));
  assert.ok(
    run.active.dispatch.text.includes(
      "node '/source/tools/story-link/cli.mjs' check <Nummer> --head <vollständige PR-Head-SHA>",
    ),
  );
});
