import { createHash } from "node:crypto";

// The private profile selects who initiates the merge. GitHub enforces the
// repository's branch rules for the shared project App.
export function epicPolicy(repo, value, deployment) {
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

  const targets = deliveryTargets(value);
  return {
    repo,
    git: value.git,
    merge: value.merge,
    feedback: value.feedback,
    targets,
    ...(targets.length
      ? { destination: [deployment?.target, deployment?.adapter] }
      : {}),
  };
}

export const deliveryCategories = Object.freeze([
  "builds",
  "releases",
  "deployments",
]);

// The same set of targets must identify the same operation at the provider.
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

export function checkPolicy(flow, policy) {
  if (!policy || !flow.policy || policyId(flow.policy) !== policyId(policy)) {
    throw new Error(
      "Git-Zugang, Merge, Testfreigabe, Ziel oder Adapter weichen von der Übergabe ab. Bestehenden Lauf und privates Profil prüfen.",
    );
  }
}

// A provider switch can submit the same delivery twice. Include its identity
// in the existing receipt without publishing the private adapter path.
export function policyId({ repo, git, merge, feedback, targets, destination }) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        repo,
        git,
        merge,
        feedback,
        orderedTargets(targets),
        ...(destination ?? []),
      ]),
    )
    .digest("hex");
}
