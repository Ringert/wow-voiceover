import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(
  new URL("../../../.github/workflows/link-issue-pr.yml", import.meta.url),
  "utf8",
);
const script = workflow
  .split("          script: |\n")[1]
  .split("\n")
  .map((line) => line.replace(/^ {12}/, ""))
  .join("\n");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = new AsyncFunction(
  "github",
  "context",
  "core",
  "process",
  "setTimeout",
  script,
);

function fixture() {
  return {
    repository: {
      defaultBranchRef: { name: "master" },
      issue: {
        milestone: { title: "Release 1" },
        parent: { number: 7, milestone: { title: "Release 1" }, parent: null },
        closedByPullRequestsReferences: { nodes: [{ number: 23 }] },
      },
      pullRequest: { headRefName: "issue/WOWVO-11", baseRefName: "master" },
    },
  };
}

async function run({
  body = "Closes #11\nRefs #7",
  branch = "issue/WOWVO-11",
  projectKey = "WOWVO",
  state,
}) {
  const failures = [];
  const messages = [];
  const requests = [];
  const context = {
    repo: { owner: "example", repo: "wow-voiceover" },
    payload: { pull_request: { number: 23, head: { ref: branch }, body } },
  };

  await execute(
    {
      graphql: async (query, variables) => {
        requests.push({ query, variables });
        if (!state) {
          throw new Error("Unexpected GitHub query");
        }

        return state;
      },
    },
    context,
    {
      setFailed: (message) => failures.push(message),
      info: (message) => messages.push(message),
    },
    { env: { PROJECT_KEY: projectKey } },
    (callback) => callback(),
  );

  return { failures, messages, requests };
}

test("maintenance outside the Story flow needs no issue or GitHub query", async () => {
  assert.match(
    workflow,
    /github\.base_ref == github\.event\.repository\.default_branch/,
  );
  const result = await run({
    branch: "chore/update-tools",
    body: "Template #48 and #49",
  });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.requests, []);
});

for (const [name, options, expected] of [
  ["empty Story body", { body: "" }, /close exactly its Story/],
  [
    "invalid issue branch",
    { branch: "issue/draft", body: "" },
    /Invalid Story branch/,
  ],
  [
    "closure on a different branch",
    { branch: "fix/bug", body: "Closes #11" },
    /Invalid Story branch/,
  ],
  [
    "Epic reference on a different branch",
    { branch: "chore/update", body: "Refs #7" },
    /Invalid Story branch/,
  ],
  [
    "compact Epic reference",
    { branch: "fix/bug", body: "Refs:#7" },
    /Invalid Story branch/,
  ],
  [
    "compact closure",
    { branch: "fix/bug", body: "Closes:#11" },
    /Invalid Story branch/,
  ],
  [
    "qualified reference",
    { branch: "fix/bug", body: "Refs example/product#7" },
    /Invalid Story branch/,
  ],
]) {
  test(name + " is rejected", async () => {
    const result = await run(options);
    assert.equal(result.failures.length, 1);
    assert.match(result.failures[0], expected);
    assert.deepEqual(result.messages, []);
  });
}

test("missing default branch remains protected", async () => {
  const state = fixture();
  state.repository.defaultBranchRef = null;

  const result = await run({ state });

  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /existing default branch/);
  assert.deepEqual(result.messages, []);
});

for (const defaultBranch of ["master", "main", "develop"]) {
  test(
    "a linked Story PR can target the actual default branch " + defaultBranch,
    async () => {
      const state = fixture();
      state.repository.defaultBranchRef.name = defaultBranch;
      state.repository.pullRequest.baseRefName = defaultBranch;
      const result = await run({ state });
      assert.deepEqual(result.failures, []);
      assert.match(result.messages[0], new RegExp("targets " + defaultBranch));
    },
  );
}

test("an explicit project key is used consistently", async () => {
  const state = fixture();
  state.repository.pullRequest.headRefName = "issue/CUSTOM-11";
  const result = await run({
    state,
    branch: "issue/CUSTOM-11",
    projectKey: "CUSTOM",
  });
  assert.deepEqual(result.failures, []);
  assert.equal(result.messages.length, 1);
});
