import { allowedMerge, policyId } from "./epic-policy.mjs";

const reviewContext = "ralph/epic-review";
const oid = (sha) => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha);

export function reviewDescription(number, policy) {
  if (!policy) {
    return "Ralph: exakter PR-Head geprüft";
  }
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error("Review ohne PR-Nummer.");
  }

  return `Ralph: PR #${number} geprüft · ${policy.feedback} · ${policyId(policy)}`;
}

async function reviewed(gh, root, pr, policy) {
  const statuses = await gh(
    `${root}/commits/${pr.head.sha}/statuses?per_page=100`,
    [],
    { pages: true },
  );

  const status = statuses.find((entry) => entry.context === reviewContext);

  return (
    status?.state === "success" &&
    status.creator?.type === "Bot" &&
    Number.isSafeInteger(pr.user?.id) &&
    pr.user.id > 0 &&
    status.creator.id === pr.user.id &&
    status.description === reviewDescription(pr.number, policy)
  );
}

// GitHub also permits skipped/neutral checks. Automatic integration requires
// a successful check run from every configured CI app on this exact revision.
async function checkCI(gh, root, pr, checks) {
  const runs = await gh(
    `${root}/commits/${pr.head.sha}/check-runs?filter=latest&per_page=100`,
    [],
    { pages: true, checkRuns: true },
  );

  for (const { context, app_id: appId } of checks) {
    if (context === reviewContext) {
      continue;
    }
    const required = runs.filter(
      (run) =>
        run.head_sha === pr.head.sha &&
        run.name === context &&
        run.app?.id === appId,
    );

    if (
      !required.length ||
      required.some((run) => run.status !== "completed")
    ) {
      return "waiting";
    }
    if (required.some((run) => run.conclusion !== "success")) {
      return "failed";
    }
  }

  return "success";
}

// A lost response is reconciled from GitHub on the next poll. No ticket,
// build or deployment is released from a successful PUT response alone.
export async function mergeEpic({
  gh,
  root,
  pr,
  checks,
  policy,
  dev,
  method,
  readPull,
  readReview,
  stillCurrent,
}) {
  if (
    !method ||
    !oid(dev) ||
    !checks?.length ||
    pr.base.ref !== "dev" ||
    policy?.merge !== "ralph"
  ) {
    throw new Error("Merge nach dev: geprüfte GitHub-Konfiguration fehlt.");
  }
  if (
    pr.base.sha !== dev ||
    pr.mergeable_state === "behind" ||
    pr.mergeable === false
  ) {
    return "update";
  }

  // Read all decisions for the pinned head together. The PR lookup also
  // validates the repository, author, branches and assignment markers.
  async function checkReady() {
    const [fresh, status, ci, review] = await Promise.all([
      readPull(),
      reviewed(gh, root, pr, policy),
      checkCI(gh, root, pr, checks),
      readReview(),
    ]);

    if (
      fresh.number !== pr.number ||
      fresh.head.sha !== pr.head.sha ||
      fresh.base.ref !== "dev" ||
      fresh.base.sha !== dev ||
      fresh.state !== "open" ||
      fresh.merged !== false ||
      fresh.draft !== false ||
      !status ||
      review.state !== "ready"
    ) {
      return "waiting";
    }
    if (ci !== "success") {
      return ci;
    }

    return fresh.mergeable === true && fresh.mergeable_state === "clean"
      ? "ready"
      : "waiting";
  }

  const before = await checkReady();
  if (before !== "ready") {
    return before;
  }
  if (!(await stillCurrent())) {
    return "waiting";
  }
  // The foreground may take seconds to reply. Even an unchanged head can
  // lose its review or get a new, unsuccessful CI run in that interval.
  const after = await checkReady();
  if (after !== "ready") {
    return after;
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
  if (!allowedMerge(pr, config) || !oid(pr.merge_commit_sha)) {
    throw new Error("Epic-Merge: Akteur oder Merge-Commit stimmt nicht.");
  }
  const comparison = await gh(`${root}/compare/${pr.merge_commit_sha}...dev`);
  if (
    comparison.merge_base_commit?.sha !== pr.merge_commit_sha ||
    !["identical", "ahead"].includes(comparison.status) ||
    !(await reviewed(gh, root, pr, config.policy))
  ) {
    throw new Error(
      "Epic-Merge: Review, ursprüngliche Testfreigabe, Testziele oder Integration auf dev prüfen.",
    );
  }

  return {
    number: pr.number,
    head: pr.head.sha,
    sha: pr.merge_commit_sha,
    policy: config.policy ? policyId(config.policy) : null,
  };
}
