export class LinkError extends Error {}

export function requireValue(condition, message) {
  if (!condition) {
    throw new LinkError(message);
  }
}

export function positiveNumber(value, label) {
  const number = Number(value);
  requireValue(
    /^[1-9]\d*$/.test(String(value)) &&
      Number.isSafeInteger(number) &&
      number <= 2147483647,
    `${label} must be a positive GraphQL integer.`,
  );

  return number;
}

export function connection(value, label) {
  requireValue(
    value &&
      Array.isArray(value.nodes) &&
      value.pageInfo?.hasNextPage === false &&
      value.nodes.every((node) => node !== null && typeof node === "object"),
    `Incomplete ${label} connection; refusing to decide.`,
  );

  return value.nodes;
}

export function textField(value, label) {
  requireValue(
    typeof value === "string" && value.length > 0,
    `Missing ${label}.`,
  );

  return value;
}

// Git supports two full object formats. Abbreviated IDs are never evidence.
export function isOid(value) {
  return (
    typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
  );
}

export function oid(value) {
  requireValue(isOid(value), "Missing or invalid Git commit OID.");

  return value;
}

export function bugCycle(issue) {
  const isBug = connection(issue.labels, "issue labels").some(
    (label) => label.name?.toLowerCase() === "type:bug",
  );

  if (!isBug) {
    return 0;
  }
  const count = issue.reopenings?.totalCount;
  requireValue(
    Number.isSafeInteger(count) && count >= 0,
    "Missing native bug reopening count.",
  );

  return count;
}

export function issueBranch(key, number, cycle = 0) {
  return `issue/${key}-${number}${cycle ? "-r" + cycle : ""}`;
}

export function priorBugBranch(branch, number, cycle) {
  const match = new RegExp(
    `^issue/[A-Z][A-Z0-9]*-${positiveNumber(number, "Issue number")}(?:-r([1-9]\\d*))?$`,
  ).exec(branch);

  return Boolean(match && Number(match[1] ?? 0) < cycle);
}

export function priorBugPR(pr, issue, repoId, cycle) {
  return (
    pr.state === "MERGED" &&
    pr.baseRefName === "main" &&
    pr.headRepository?.id === repoId &&
    pr.baseRepository?.id === repoId &&
    priorBugBranch(pr.headRefName, issue.number, cycle) &&
    connection(pr.closingIssuesReferences, "previous PR closing issues")
      .length === 1 &&
    pr.closingIssuesReferences.nodes[0].id === issue.id
  );
}

export function repositoryIdentity(value, expected, expectedId) {
  requireValue(
    typeof value?.nameWithOwner === "string" &&
      value.nameWithOwner.toLowerCase() === expected.toLowerCase(),
    "Repository identity mismatch or missing repository.",
  );
  textField(value.id, "repository ID");
  requireValue(
    expectedId === undefined || value.id === expectedId,
    "Contradictory repository IDs.",
  );
}

export function validateReferences(
  body,
  story,
  epic,
  { allowMissing = false } = {},
) {
  requireValue(typeof body === "string", "Missing PR body.");
  const expected = { closing: `Closes #${story}` };
  if (epic !== null) {
    expected.epic = `Refs #${epic}`;
  }
  const found = Object.fromEntries(
    Object.keys(expected).map((key) => [key, 0]),
  );

  for (const line of body.split(/\r?\n/)) {
    const assignments = [
      ...line.matchAll(
        /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs|implements|documents)\s*:?\s*(?=(?:[\w.-]+\/[\w.-]+)?#|https?:\/\/)/gi,
      ),
    ];

    for (const match of assignments) {
      const keyword = match[1].toLowerCase();
      requireValue(
        !["implements", "documents"].includes(keyword),
        "Implements/Documents assignments are not allowed; resolve the conflict explicitly.",
      );
      const kind = keyword === "refs" ? "epic" : "closing";
      requireValue(
        Object.hasOwn(expected, kind),
        "Standalone bugs have no Epic reference.",
      );
      requireValue(
        line.trim() === expected[kind],
        `Ambiguous or competing reference; expected exactly '${expected[kind]}' on its own line.`,
      );
      found[kind] += 1;
    }
  }

  for (const kind of Object.keys(found)) {
    requireValue(
      found[kind] <= 1 && (allowMissing || found[kind] === 1),
      `PR must contain exactly one '${expected[kind]}'.`,
    );
  }

  return { expected, found };
}

export function completeBody(body, story, epic) {
  const { expected, found } = validateReferences(body, story, epic, {
    allowMissing: true,
  });

  const missing = Object.keys(found)
    .filter((kind) => found[kind] === 0)
    .map((kind) => expected[kind]);

  if (missing.length === 0) {
    return body;
  }

  return `${body}${body ? "\n\n" : ""}${missing.join("\n")}\n`;
}

function validateIssue(issue, story) {
  requireValue(
    issue?.number === story && issue.state === "OPEN",
    `Story #${story} must exist and be open.`,
  );
  textField(issue.id, "Story ID");
  const labels = connection(issue.labels, "Story labels").map((label) =>
    textField(label.name, "label name").toLowerCase(),
  );

  requireValue(
    (labels.includes("type:story") || labels.includes("type:bug")) &&
      labels.includes("implementation-ready") &&
      labels.filter((name) => name.startsWith("type:")).length === 1,
    "An issue requires type:story or type:bug and implementation-ready without competing type labels.",
  );

  const parent = issue.parent;
  if (labels.includes("type:bug")) {
    requireValue(
      parent === null,
      "A standalone bug must be a top-level issue.",
    );

    return null;
  }
  requireValue(
    parent &&
      Number.isSafeInteger(parent.number) &&
      parent.number > 0 &&
      parent.parent === null,
    "Story must have a direct top-level Epic parent.",
  );
  const parentLabels = connection(parent.labels, "Epic labels").map((label) =>
    textField(label.name, "Epic label name").toLowerCase(),
  );

  requireValue(
    parentLabels.includes("type:epic") &&
      parentLabels.filter((name) => name.startsWith("type:")).length === 1,
    "Parent requires type:epic without competing type labels.",
  );
  textField(issue.milestone?.id, "Story milestone ID");
  textField(parent.milestone?.id, "Epic milestone ID");
  requireValue(
    issue.milestone?.id && parent.milestone?.id === issue.milestone.id,
    "Story and Epic must share one existing milestone ID.",
  );
  textField(issue.milestone.title, "milestone title");

  return parent.number;
}

export function validatePullRequest(
  pr,
  context,
  epic,
  { references = false } = {},
) {
  requireValue(
    Number.isSafeInteger(pr.number),
    "Missing or invalid numeric PR number.",
  );
  positiveNumber(pr.number, "PR number");
  textField(pr.id, "PR ID");
  textField(pr.title, "PR title");
  requireValue(typeof pr.body === "string", "Missing PR body.");
  requireValue(
    pr.state === "OPEN",
    "Existing Story PR is not open; do not create another PR.",
  );
  repositoryIdentity(pr.headRepository, context.repo, context.repoId);
  repositoryIdentity(pr.baseRepository, context.repo, context.repoId);
  requireValue(
    pr.headRefName === context.branch && pr.baseRefName === "main",
    "PR must merge the expected same-repository Story branch into main.",
  );
  oid(pr.headRefOid);
  requireValue(
    typeof pr.url === "string" &&
      pr.url.toLowerCase() ===
        `https://github.com/${context.repo}/pull/${pr.number}`.toLowerCase(),
    "Unexpected or missing PR URL.",
  );
  const closing = connection(pr.closingIssuesReferences, "PR closing issues");
  requireValue(
    closing.length <= 1,
    "PR is natively assigned to more than one issue.",
  );
  for (const issue of closing) {
    repositoryIdentity(issue.repository, context.repo, context.repoId);
    requireValue(
      issue.number === context.story,
      "PR is natively assigned to a different issue.",
    );
  }
  if (references) {
    validateReferences(pr.body, context.story, epic);
    requireValue(
      closing.length === 1,
      "PR has no confirmed native closing-issue assignment.",
    );
  }
}

export function validateSnapshot(
  state,
  context,
  { allowUnlinkedBranch = false } = {},
) {
  repositoryIdentity(state, context.repo);
  requireValue(
    state.defaultBranchRef?.name === "main",
    "Repository default branch must be main.",
  );
  const base = oid(state.defaultBranchRef.target?.oid);
  const epic = validateIssue(state.issue, context.story);
  const cycle = bugCycle(state.issue);
  requireValue(
    cycle === (context.cycle ?? 0),
    "Bug was reopened during preparation; reload the current branch.",
  );
  const nativePRs = connection(
    state.issue.closedByPullRequestsReferences,
    "native Story PRs",
  );

  const historical = nativePRs.filter(
    (pr) => cycle > 0 && priorBugPR(pr, state.issue, state.id, cycle),
  );

  requireValue(Object.hasOwn(state, "branch"), "Missing branch state.");
  if (state.branch !== null) {
    oid(state.branch?.target?.oid);
  }

  const branches = connection(
    state.issue.linkedBranches,
    "native linked branches",
  ).filter(
    (linked) =>
      !historical.some(
        (pr) =>
          pr.headRefName === linked.ref?.name &&
          pr.headRefOid === linked.ref?.target?.oid &&
          linked.ref?.repository?.id === state.id,
      ),
  );

  for (const linked of branches) {
    requireValue(
      linked.ref?.name === context.branch,
      "Competing or unresolved native linked branch.",
    );
    repositoryIdentity(linked.ref.repository, context.repo, state.id);
    oid(linked.ref.target?.oid);
    requireValue(
      state.branch?.target.oid === linked.ref.target.oid,
      "Native linked branch differs from remote branch state.",
    );
  }
  requireValue(branches.length <= 1, "Duplicate native branch assignments.");

  const branchPRs = connection(state.pullRequests, "Story branch PRs");
  const byNumber = new Map();
  for (const pr of [
    ...branchPRs,
    ...nativePRs.filter((pr) => !historical.includes(pr)),
  ]) {
    validatePullRequest(pr, { ...context, repoId: state.id }, epic);
    const previous = byNumber.get(pr.number);
    requireValue(
      !previous || JSON.stringify(previous) === JSON.stringify(pr),
      "Contradictory PR snapshots.",
    );
    byNumber.set(pr.number, pr);
  }
  requireValue(
    byNumber.size <= 1,
    "Competing Story PRs; exactly one is allowed.",
  );
  const pr = [...byNumber.values()][0];
  if (pr) {
    requireValue(
      state.branch?.target.oid === pr.headRefOid,
      "PR head differs from the remote Story branch.",
    );
    requireValue(
      branchPRs.some((candidate) => candidate.number === pr.number),
      "Native PR missing from the same-repository branch PR list.",
    );
  }
  const nativePR =
    pr && nativePRs.some((candidate) => candidate.number === pr.number);

  requireValue(
    !state.branch || branches.length === 1 || pr || allowUnlinkedBranch,
    "Existing branch has no native Story assignment; refusing to adopt it.",
  );
  requireValue(
    state.branch || (!pr && branches.length === 0),
    "Story assignment exists without its remote branch.",
  );

  return { base, epic, pr, nativePR, linkedBranch: branches.length === 1 };
}

export function verifiedPR(state, context, expectedHead, expectedPR) {
  const result = validateSnapshot(state, context);
  requireValue(result.pr, "No Story PR exists.");
  requireValue(
    !expectedPR || result.pr.number === expectedPR,
    "Unexpected Story PR number.",
  );
  requireValue(result.nativePR, "Story has no confirmed native PR assignment.");
  validatePullRequest(
    result.pr,
    { ...context, repoId: state.id },
    result.epic,
    { references: true },
  );
  requireValue(
    result.pr.headRefOid === oid(expectedHead),
    "PR head changed or differs from the required --head; rerun checks for the new head.",
  );

  return result;
}
