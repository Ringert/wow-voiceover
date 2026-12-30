import { execFileSync } from "node:child_process";
import { isOid } from "../story-link/contracts.mjs";

// Inspect effective GitHub rules. An owner may change these in GitHub; Ralph
// never creates bypasses or rewrites protection to get a merge through.
export function branchRequirements(settings) {
  const { github } = settings;
  return [
    {
      branch: "dev",
      pull: github.requirePullRequest,
      approvals: github.personalApprovals,
    },
    ...(github.protectMain
      ? [{ branch: "main", pull: true, approvals: 0 }]
      : []),
    ...(github.staging
      ? [{ branch: "staging", pull: true, approvals: 0 }]
      : []),
  ];
}

export function checkBranchRules({ branch, pull, approvals }, rules, classic) {
  const has = (type) => rules.some((rule) => rule.type === type);
  const reviews = rules
    .filter((rule) => rule.type === "pull_request")
    .map((rule) => rule.parameters?.required_approving_review_count ?? 0);
  if (classic?.required_pull_request_reviews)
    reviews.push(
      classic.required_pull_request_reviews.required_approving_review_count ??
        0,
    );
  const missing = [];
  if (!has("deletion") && classic?.allow_deletions?.enabled !== false)
    missing.push("Löschschutz");
  if (
    !has("non_fast_forward") &&
    classic?.allow_force_pushes?.enabled !== false
  )
    missing.push("Force-Push-Schutz");
  if (pull && !reviews.length) missing.push("PR-Pflicht");
  if (
    approvals > 0 &&
    !reviews.some((count) => Number.isSafeInteger(count) && count >= approvals)
  )
    missing.push(`${approvals} persönliche Freigaben`);
  if (missing.length)
    throw new Error(`GitHub ${branch}: ${missing.join(", ")} prüfen.`);
}

export function verifyBranches(
  info,
  settings,
  request = (path) =>
    JSON.parse(
      execFileSync(
        "gh",
        ["api", "--hostname", "github.com", `repos/${info.repo}/${path}`],
        {
          cwd: info.checkout,
          encoding: "utf8",
          timeout: 30000,
          stdio: ["ignore", "pipe", "pipe"],
        },
      ),
    ),
) {
  for (const requirement of branchRequirements(settings)) {
    const { branch } = requirement;
    // Rulesets can match a name before the branch exists. dev was already
    // checked by the App preflight, but main and staging need their own ref.
    if (branch !== "dev") {
      const ref = request(`branches/${branch}`);
      if (ref?.name !== branch || !isOid(ref.commit?.sha))
        throw new Error(`GitHub ${branch}: Branch fehlt.`);
    }
    const rules = request(`rules/branches/${branch}`);
    if (!Array.isArray(rules))
      throw new Error(`GitHub ${branch}: Regelliste fehlt.`);
    try {
      checkBranchRules(requirement, rules);
    } catch (missing) {
      let classic;
      try {
        classic = request(`branches/${branch}/protection`);
      } catch {
        throw missing;
      }
      checkBranchRules(requirement, rules, classic);
    }
  }
}
