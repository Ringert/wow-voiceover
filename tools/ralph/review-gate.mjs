const modes = new Set(["auto", "on-demand", "required"]);
const decisions = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);
const validHead = (value) =>
  typeof value === "string" && /^[a-f\d]{40}$/i.test(value);

const normalized = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

const reviewId = (review) => {
  const value = review.databaseId ?? review.id;

  return (typeof value === "string" && value.length > 0) ||
    Number.isSafeInteger(value)
    ? String(value)
    : null;
};

const numericId = (id) => (/^\d+$/.test(id ?? "") ? BigInt(id) : null);

/**
 * Evaluate a full GitHub review snapshot fetched for this PR. No network or IO.
 * The caller must persist reviewRequested and handledReviewIds outside Git.
 * A ready result only applies to this head: re-read the PR immediately before
 * merge and also pass headSha as the GitHub merge precondition.
 */
export function evaluateReviewGate({
  mode,
  reviewRequested,
  owner,
  headSha,
  reviews,
  handledReviewIds = [],
} = {}) {
  const result = (state, reason, id) => ({
    state,
    reason,
    headSha: validHead(headSha) ? headSha.toLowerCase() : null,
    ...(id == null ? {} : { reviewId: id }),
  });

  const blocked = () => result("blocked", "invalid-review-input");
  if (!modes.has(mode) || !validHead(headSha)) {
    return blocked();
  }
  if (mode === "auto") {
    return result("ready", "review-not-required");
  }
  if (mode === "on-demand" && typeof reviewRequested !== "boolean") {
    return blocked();
  }
  if (mode === "on-demand" && !reviewRequested) {
    return result("ready", "review-not-requested");
  }

  const ownerLogin = normalized(owner);
  if (
    !ownerLogin ||
    !Array.isArray(reviews) ||
    !Array.isArray(handledReviewIds)
  ) {
    return blocked();
  }

  const ownerDecisions = new Map();
  for (const review of reviews) {
    if (!review || typeof review !== "object") {
      return blocked();
    }
    const state = normalized(review.state).toUpperCase();
    if (!decisions.has(state)) {
      continue;
    } // COMMENTED and PENDING do not finish a round.
    if (normalized(review.user?.login ?? review.author?.login) !== ownerLogin) {
      continue;
    }
    const id = reviewId(review);
    const submitted = review.submitted_at ?? review.submittedAt;
    const head = review.commit_id ?? review.commit?.oid;
    const time = typeof submitted === "string" ? Date.parse(submitted) : NaN;
    if (
      !id ||
      !Number.isFinite(time) ||
      (state !== "DISMISSED" && !validHead(head))
    ) {
      return blocked();
    }
    const candidate = { id, state, time, head: normalized(head) };
    const previous = ownerDecisions.get(id);
    if (
      previous &&
      (previous.state !== state ||
        previous.time !== time ||
        previous.head !== candidate.head)
    ) {
      return blocked();
    }
    ownerDecisions.set(id, candidate);
  }

  if (ownerDecisions.size === 0) {
    return result("awaiting-review", "owner-review-required");
  }
  const latestTime = Math.max(
    ...[...ownerDecisions.values()].map(({ time }) => time),
  );

  const latest = [...ownerDecisions.values()].filter(
    ({ time }) => time === latestTime,
  );

  // REST/database IDs are ordered when separate submitted reviews share a timestamp.
  // Opaque IDs are not sortable, so an ambiguous tie cannot authorize a merge.
  if (latest.length > 1 && latest.some(({ id }) => numericId(id) == null)) {
    return result("blocked", "ambiguous-review-order");
  }
  const decision = latest.reduce((a, b) =>
    numericId(a.id) >= numericId(b.id) ? a : b,
  );

  if (decision.state === "DISMISSED") {
    return result("awaiting-review", "review-dismissed", decision.id);
  }
  if (decision.head !== headSha.toLowerCase()) {
    return result("awaiting-review", "review-stale", decision.id);
  }
  if (decision.state === "APPROVED") {
    return result("ready", "owner-approved-head", decision.id);
  }
  if (handledReviewIds.map(String).includes(decision.id)) {
    return result("awaiting-review", "review-changes-handled", decision.id);
  }

  return result("changes-requested", "owner-requested-changes", decision.id);
}
