import { policyId } from "./epic-policy.mjs";

const oid = (sha) => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha);

// GitHub decides which checks are required. Only diagnose a blocked PR to
// distinguish failed CI (send it back for repair) from pending checks/reviews.
const requiredChecks = `query($id: ID!, $after: String) {
  node(id: $id) {
    ... on PullRequest {
      headRefOid
      statusCheckRollup {
        contexts(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            ... on CheckRun { isRequired(pullRequestId: $id) status conclusion }
            ... on StatusContext { isRequired(pullRequestId: $id) state }
          }
        }
      }
    }
  }
}`;

function failedRequiredCheck(check) {
  if (!check?.isRequired) {
    return false;
  }
  if (check.state) {
    return ["ERROR", "FAILURE"].includes(check.state);
  }

  return (
    check.status === "COMPLETED" &&
    !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(check.conclusion)
  );
}

async function blockedPull(gh, pr) {
  let after;
  do {
    const result = await gh("graphql", [
      "-f",
      `query=${requiredChecks}`,
      "-f",
      `id=${pr.node_id}`,
      ...(after ? ["-f", `after=${after}`] : []),
    ]);
    const pull = result.data?.node;
    if (pull?.headRefOid !== pr.head.sha) {
      return "waiting";
    }
    const page = pull.statusCheckRollup?.contexts;
    if (page?.nodes.some(failedRequiredCheck)) {
      return "failed";
    }
    after = page?.pageInfo.hasNextPage && page.pageInfo.endCursor;
  } while (after);

  return "waiting";
}

// A lost response is reconciled from GitHub on the next poll. No ticket,
// build or deployment is released from a successful PUT response alone.
export async function mergeEpic({
  gh,
  root,
  pr,
  policy,
  method,
  readPull,
  readReview,
  stillCurrent,
}) {
  if (
    !method ||
    !oid(pr.head.sha) ||
    pr.base.ref !== "dev" ||
    policy?.merge !== "ralph"
  ) {
    throw new Error("Merge nach dev: geprüfte GitHub-Konfiguration fehlt.");
  }
  const [fresh, review] = await Promise.all([readPull(), readReview()]);
  if (
    fresh.number !== pr.number ||
    fresh.head.sha !== pr.head.sha ||
    fresh.base.ref !== "dev" ||
    fresh.state !== "open" ||
    fresh.merged !== false ||
    fresh.draft !== false ||
    review.state !== "ready"
  ) {
    return "waiting";
  }
  if (fresh.mergeable_state === "behind" || fresh.mergeable === false) {
    return "update";
  }
  if (fresh.mergeable_state === "blocked") {
    return blockedPull(gh, fresh);
  }
  if (
    fresh.mergeable !== true ||
    !["clean", "unstable"].includes(fresh.mergeable_state) ||
    !(await stillCurrent())
  ) {
    return "waiting";
  }
  const result = await gh(`${root}/pulls/${pr.number}/merge`, [
    "-X",
    "PUT",
    "-f",
    `sha=${pr.head.sha}`,
    "-f",
    `merge_method=${method}`,
  ]);

  if (result.merged !== true || !oid(result.sha)) {
    throw new Error("GitHub hat den Merge nach dev nicht abgeschlossen.");
  }

  return "submitted";
}

export async function checkIntegratedPull(gh, root, pr, config) {
  if (!pr.merged || pr.base?.ref !== "dev" || !oid(pr.merge_commit_sha)) {
    throw new Error("Epic-Merge: Zielbranch oder Merge-Commit stimmt nicht.");
  }
  const comparison = await gh(`${root}/compare/${pr.merge_commit_sha}...dev`);
  if (
    comparison.merge_base_commit?.sha !== pr.merge_commit_sha ||
    !["identical", "ahead"].includes(comparison.status)
  ) {
    throw new Error("Epic-Merge: Integration auf dev prüfen.");
  }

  return {
    number: pr.number,
    head: pr.head.sha,
    sha: pr.merge_commit_sha,
    policy: policyId(config.policy),
  };
}
