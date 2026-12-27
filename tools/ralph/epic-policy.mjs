import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

// Only the private, repository-specific profile selects these options.
// In particular, an existing journal never inherits more rights on upgrade.
export function epicPolicy(repo, value) {
  if (value === undefined) {
    return null;
  }
  if (
    value?.repo !== repo ||
    !["owner", "ralph"].includes(value.merge) ||
    !["required", "continue"].includes(value.feedback) ||
    value.git !== "app"
  ) {
    throw new Error(
      'Im Setup die Projekt-App (git: "app"), Merge und Testfreigabe für dieses Repo einrichten. Bestehende Läufe vor einer Umstellung prüfen.',
    );
  }

  return {
    repo,
    git: value.git,
    merge: value.merge,
    feedback: value.feedback,
    ownerRules: value.ownerRules ?? {},
    targets: deliveryTargets(value),
  };
}

export const deliveryCategories = Object.freeze([
  "builds",
  "releases",
  "deployments",
]);

// Keep the original category order, independent of how each list was entered.
// The same set must also address the same operation at the delivery provider.
export function orderedTargets(targets) {
  const rank = (name) => deliveryCategories.indexOf(name.split("/")[0]);

  return [...targets].sort().sort((a, b) => rank(a) - rank(b));
}

// An empty list is an explicit choice. Leaving out a question is not.
function deliveryTargets(value) {
  const targets = [];
  for (const kind of deliveryCategories) {
    const names = value[kind];
    if (
      !Array.isArray(names) ||
      new Set(names).size !== names.length ||
      names.some(
        (name) =>
          typeof name !== "string" ||
          !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(name) ||
          /^(prod(uction)?|live)$/i.test(name),
      )
    ) {
      throw new Error(
        `epicPolicy.${kind}: ausgewählte Testziele oder eine leere Liste angeben.`,
      );
    }

    for (const name of names) {
      targets.push(`${kind}/${name}`);
    }
  }

  return orderedTargets(targets);
}

export function checkPolicy(flow, policy, profile) {
  if (
    !isDeepStrictEqual(flow.policy ?? null, policy ?? null) ||
    (flow.profile && flow.profile !== profile)
  ) {
    throw new Error(
      "Git-Zugang, Merge oder Testfreigabe weichen von der Übergabe ab. Bestehenden Lauf und privates Profil prüfen.",
    );
  }
}

// Bind a GitHub review status to the agreed access, merge, feedback and
// delivery choices without publishing any private configuration or paths.
export function policyId({ repo, git, merge, feedback, targets }) {
  return createHash("sha256")
    .update(
      JSON.stringify([repo, git, merge, feedback, orderedTargets(targets)]),
    )
    .digest("hex");
}

export function allowedMerge(pr, config) {
  const actor = pr.merged_by;
  if (pr.merged !== true || !Number.isSafeInteger(actor?.id)) {
    return false;
  }
  if (config?.policy?.merge !== "ralph") {
    return actor.id === config?.ownerId;
  }

  return (
    config.branch === "dev" &&
    pr.base?.ref === "dev" &&
    actor.type === "Bot" &&
    actor.id === pr.user?.id &&
    pr.user?.type === "Bot" &&
    actor.login?.toLowerCase() === config.appLogin &&
    pr.user.login?.toLowerCase() === config.appLogin
  );
}

export function requireBranchProtection(branch, protection) {
  const review = protection.required_pull_request_reviews;
  const bypass = review?.bypass_pull_request_allowances;
  if (
    protection.enforce_admins?.enabled !== true ||
    protection.allow_force_pushes?.enabled !== false ||
    protection.allow_deletions?.enabled !== false ||
    !review ||
    bypass?.users?.length ||
    bypass?.teams?.length ||
    bypass?.apps?.length
  ) {
    throw new Error(
      `${branch} braucht PR-Pflicht ohne Admin-Ausnahmen, Bypass, Force-Pushes oder Löschung.`,
    );
  }
}

async function checkOwnerRule(readRuleset, branch, updates, config) {
  // Select the same owner rule if GitHub changes the order of the list.
  updates.sort((a, b) => a.ruleset_id - b.ruleset_id);
  for (const rule of updates) {
    if (
      rule.ruleset_source_type !== "Repository" ||
      !Number.isSafeInteger(rule.ruleset_id)
    ) {
      continue;
    }
    const data = await readRuleset(rule.ruleset_id);
    const actors = data.bypass_actors;
    // GitHub hides bypass_actors from read-only administrators. In that case
    // match the owner-reviewed version, never ask the app for admin write.
    const reviewed = config.policy.ownerRules?.[branch];
    const ownerOnly = Array.isArray(actors)
      ? actors.length === 1 &&
        actors[0].actor_type === "User" &&
        actors[0].actor_id === config.ownerId &&
        actors[0].bypass_mode === "pull_request"
      : data.current_user_can_bypass === "never" &&
        reviewed?.id === rule.ruleset_id &&
        Boolean(data.updated_at) &&
        reviewed.updatedAt === data.updated_at;

    if (
      data.id === rule.ruleset_id &&
      data.enforcement === "active" &&
      data.target === "branch" &&
      data.rules?.some((entry) => entry.type === "update") &&
      ownerOnly
    ) {
      return;
    }
  }
  throw new Error(
    `${branch}: aktives Updates-Ruleset und alleinige PR-Ausnahme des Inhabers prüfen.`,
  );
}

// The list of active branch rules omits the app's bypass permission and
// the ruleset revision. The repository endpoint also covers inherited rules.
async function checkRulesets(readRuleset, rules, appId) {
  for (const rule of rules) {
    const data = await readRuleset(rule.ruleset_id);
    if (
      data?.id !== rule.ruleset_id ||
      data.target !== "branch" ||
      data.enforcement !== "active" ||
      !["Repository", "Organization"].includes(data.source_type) ||
      data.source_type !== rule.ruleset_source_type ||
      !data.source ||
      data.source !== rule.ruleset_source ||
      typeof data.updated_at !== "string" ||
      !Number.isFinite(Date.parse(data.updated_at)) ||
      data.current_user_can_bypass !== "never" ||
      data.bypass_actors?.some(
        (actor) =>
          actor.actor_type === "Integration" && actor.actor_id === appId,
      ) ||
      !data.rules?.some((entry) => entry.type === rule.type)
    ) {
      throw new Error(
        "Aktive Branch-Rulesets, Version und fehlende Ausnahmerechte der Projekt-App prüfen.",
      );
    }
  }
}

// Rulesets are additive to classic branch protection. Other required
// workflows or unpinned checks cannot be verified from named check runs.
function effectiveChecks(classic, rules) {
  const checks = new Map();

  function add(context, id) {
    if (
      typeof context !== "string" ||
      !context.trim() ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      (checks.has(context) && checks.get(context) !== id)
    ) {
      throw new Error("Pflichtcheck und eindeutige GitHub-App-ID prüfen.");
    }
    checks.set(context, id);
  }

  for (const check of classic?.checks ?? []) {
    add(check.context, check.app_id);
  }
  for (const rule of rules) {
    if (rule.type === "required_status_checks") {
      const entries = rule.parameters?.required_status_checks;
      if (!Array.isArray(entries) || !entries.length) {
        throw new Error("Pflichtchecks des dev-Rulesets fehlen.");
      }
      for (const entry of entries) {
        add(entry.context, entry.integration_id);
      }
    } else if (
      ![
        "creation",
        "deletion",
        "non_fast_forward",
        "pull_request",
        "required_linear_history",
        "required_signatures",
        "commit_message_pattern",
        "commit_author_email_pattern",
        "committer_email_pattern",
        "branch_name_pattern",
      ].includes(rule.type)
    ) {
      throw new Error("Zusätzliche dev-Regel vor dem Ralph-Merge prüfen.");
    }
  }

  return Array.from(checks, ([context, app_id]) => ({ context, app_id }));
}

// GitHub lists applied rules, checks and actors in no guaranteed order.
// Keep their full settings in memory for comparison during this attempt.
function protectionState(value) {
  if (Array.isArray(value)) {
    return new Set(value.map(protectionState));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, protectionState(item)]),
    );
  }

  return value;
}

export async function checkBranchPolicy(gh, root, config, devProtection) {
  if (
    !config.restricted ||
    config.policy.git !== "app" ||
    config.contents !== "write"
  ) {
    throw new Error(
      "App-Profil erneut prüfen. Administration und Checks nur lesend, keine Schreibrechte für Actions oder Workflows und Contents: write für HTTPS-Pushes.",
    );
  }
  const branches = await gh(`${root}/branches?per_page=100`, [], {
    pages: true,
  });

  if (!branches.some((entry) => entry.name === "dev")) {
    throw new Error("Unvollständige GitHub-Branchliste. dev fehlt.");
  }

  const applied = {};
  // Share one detail read per ID across branches, never across preflights.
  const details = {};

  async function readRuleset(id) {
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new Error("Branch-Regel ohne gültige Ruleset-ID.");
    }

    return (details[id] ??= await gh(`${root}/rulesets/${id}`));
  }

  let requiredChecks;
  for (const branch of ["dev", "main", "staging"]) {
    if (branch !== "dev" && !branches.some((entry) => entry.name === branch)) {
      continue;
    }
    const protection =
      branch === "dev"
        ? devProtection
        : await gh(`${root}/branches/${branch}/protection`);

    requireBranchProtection(branch, protection);
    const rules = await gh(
      `${root}/rules/branches/${branch}?per_page=100`,
      [],
      {
        pages: true,
      },
    );

    applied[branch] = { protection, rules };
    if (config.policy.merge === "ralph") {
      await checkRulesets(readRuleset, rules, config.appId);
    }
    const updates = rules.filter((entry) => entry.type === "update");
    if (branch !== "dev" || config.policy.merge === "owner") {
      await checkOwnerRule(readRuleset, branch, updates, config);
      continue;
    }
    const checks = protection.required_status_checks;
    const review = protection.required_pull_request_reviews;
    const required = effectiveChecks(checks, rules);
    if (
      config.isolated !== true ||
      config.actions !== "read" ||
      config.checks !== "read" ||
      !protection.required_conversation_resolution?.enabled ||
      updates.length ||
      rules.some(
        (rule) =>
          rule.type === "merge_queue" ||
          (rule.type === "pull_request" &&
            (!rule.parameters ||
              rule.parameters.required_approving_review_count !== 0 ||
              rule.parameters?.require_code_owner_review ||
              rule.parameters?.require_last_push_approval)),
      ) ||
      review.required_approving_review_count !== 0 ||
      review.require_code_owner_reviews ||
      review.require_last_push_approval ||
      checks?.strict !== true ||
      !Array.isArray(checks.checks) ||
      checks.contexts?.some(
        (name) => !checks.checks.some((check) => check.context === name),
      ) ||
      !checks.checks.some(
        (check) =>
          check.context === "ralph/epic-review" &&
          check.app_id === config.appId,
      ) ||
      !required.some(
        (check) =>
          check.context !== "ralph/epic-review" &&
          check.app_id > 0 &&
          check.app_id !== config.appId,
      )
    ) {
      throw new Error(
        "Ralph-Merge nach dev braucht Contents: write, Actions und Checks nur lesend, PR-Pflicht mit geklärten Threads ohne persönliche Pflichtfreigabe, aktuellen Branch und die Pflichtchecks der Review-App und einer eigenen CI-Quelle.",
      );
    }
    requiredChecks = required;
  }

  return {
    checks: requiredChecks,
    protection: protectionState({ applied, details }),
  };
}
