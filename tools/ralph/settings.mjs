import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isOid } from "../story-link/contracts.mjs";
import { deliveryCategories, epicPolicy, policyId } from "./epic-policy.mjs";
import { git, readConfig } from "./project-profile.mjs";

export const settingsFile = "project.config.json";
const events = [
  "start",
  "decision",
  "merge",
  "test",
  "complete",
  "blocked",
  "idle",
  "work",
  "pr",
  "automation",
];

function assert(ok, field) {
  if (!ok) throw new Error(`${settingsFile}: ${field} prüfen.`);
}

function fields(object, names, name) {
  assert(
    object &&
      typeof object === "object" &&
      !Array.isArray(object) &&
      Object.keys(object).every((key) => names.includes(key)),
    name,
  );
}

export function validateSettings(value) {
  fields(
    value,
    [
      "schemaVersion",
      "phase",
      "design",
      "github",
      "ralph",
      "communication",
      "automation",
    ],
    "Felder",
  );
  assert(value.schemaVersion === 1, "schemaVersion");
  assert(
    ["development", "beta", "release", "maintenance"].includes(value.phase),
    "phase",
  );
  assert(
    ["incremental", "existing", "complete", "none"].includes(value.design),
    "design",
  );
  const { github, ralph, communication, automation } = value;
  fields(
    github,
    ["requirePullRequest", "personalApprovals", "protectMain", "staging"],
    "github",
  );
  assert(
    [github.requirePullRequest, github.protectMain, github.staging].every(
      (v) => typeof v === "boolean",
    ),
    "Branchregeln",
  );
  assert(
    Number.isSafeInteger(github.personalApprovals) &&
      github.personalApprovals >= 0 &&
      github.personalApprovals <= 6 &&
      (github.requirePullRequest || !github.personalApprovals),
    "personalApprovals",
  );
  fields(ralph, ["mode", "merge", "feedback", "adapter"], "ralph");
  const mode = ralph.mode ?? "epic";
  assert(
    ralph.mode !== null && ["epic", "classic", "disabled"].includes(mode),
    "ralph.mode",
  );
  if (mode === "epic") {
    assert(
      ["owner", "ralph"].includes(ralph.merge) &&
        ["required", "continue"].includes(ralph.feedback),
      "Merge und Testfreigabe",
    );
  } else {
    fields(ralph, ["mode"], "Merge und Testfreigabe nur im Epic-Modus");
  }
  const name = /^[a-z0-9][a-z0-9._-]{0,79}$/;
  assert(
    ralph.adapter === undefined ||
      (typeof ralph.adapter === "string" && name.test(ralph.adapter)),
    "Adaptername",
  );
  fields(
    communication,
    ["channel", "reminderMinutes", "notifications"],
    "communication",
  );
  assert(communication.channel === "opencode", "channel");
  assert(
    Number.isSafeInteger(communication.reminderMinutes) &&
      communication.reminderMinutes >= 0 &&
      communication.reminderMinutes <= 10080,
    "reminderMinutes",
  );
  assert(
    Array.isArray(communication.notifications) &&
      communication.notifications.every((event) => events.includes(event)) &&
      new Set(communication.notifications).size ===
        communication.notifications.length,
    "notifications",
  );
  assert(Array.isArray(automation), "automation");
  const seen = new Set();
  for (const entry of automation) {
    fields(
      entry,
      ["kind", "name", "state", "branch", "trigger", "required", "workflow"],
      "automation[]",
    );
    const key = `${entry.kind}/${entry.name}`;
    assert(
      ["ci", ...deliveryCategories].includes(entry.kind) &&
        typeof entry.name === "string" &&
        name.test(entry.name) &&
        !seen.has(key),
      "eindeutige Modulnamen",
    );
    seen.add(key);
    assert(
      [
        "deferred",
        "disabled",
        "planned",
        "ready",
        "active",
        "failed",
        "irrelevant",
      ].includes(entry.state) &&
        ["dev", "staging", "main"].includes(entry.branch) &&
        ["push", "manual", "pull_request"].includes(entry.trigger) &&
        typeof entry.required === "boolean",
      key,
    );
    assert(
      entry.workflow === undefined ||
        (typeof entry.workflow === "string" &&
          /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}\.ya?ml$/.test(entry.workflow)),
      `${key} Workflow`,
    );
    if (entry.state !== "active") continue;
    assert(entry.branch !== "staging" || github.staging, `${key} staging`);
    if (entry.kind === "ci") {
      assert(entry.workflow, `${key} CI-Workflow`);
      assert(
        !entry.required || entry.trigger !== "manual",
        `${key} Pflicht-CI automatisch auslösen`,
      );
    } else {
      assert(
        entry.trigger !== "pull_request" &&
          !/^(?:prod(?:uction)?|live)(?:[._-]|$)/.test(entry.name),
        `${key} nur Testziele`,
      );
      assert(
        entry.branch !== "main" || entry.trigger === "manual",
        `${key} Release-Freigabe`,
      );
    }
  }
  return value;
}

export function readSettings(checkout, sha) {
  if (sha !== undefined) assert(isOid(sha), "Revision");
  const data = sha
    ? git(checkout, "show", `${sha}:${settingsFile}`)
    : readFileSync(join(checkout, settingsFile), "utf8");
  return validateSettings(JSON.parse(data));
}

// Only the checked project decisions select destinations. Adapter credentials
// and machine-specific paths stay private, even when a profile is exported.
export function configuredProfile(repo, privateConfig, settings) {
  const { automation, ralph } = validateSettings(settings);
  assert((ralph.mode ?? "epic") === "epic", "Epic-Modus für dev");
  const selection = {
    repo,
    git: "app",
    merge: ralph.merge,
    feedback: ralph.feedback,
  };
  for (const kind of deliveryCategories) {
    selection[kind] = automation
      .filter(
        (module) =>
          module.kind === kind &&
          module.state === "active" &&
          module.branch === "dev" &&
          module.required,
      )
      .map((module) => module.name)
      .sort();
  }
  const external = deliveryCategories.some((kind) => selection[kind].length);
  const deployment = external
    ? ralph.adapter
      ? privateConfig.adapters?.[ralph.adapter]
      : privateConfig.deployment
    : { provider: "local" };
  if (
    external &&
    (!deployment?.adapter ||
      !deployment.target ||
      deployment.provider !== undefined)
  ) {
    throw new Error(
      "Für aktive Pflichtziele fehlt der geprüfte private Testadapter.",
    );
  }
  return {
    epicFlow: privateConfig.epicFlow,
    project: privateConfig.project,
    epicPolicy: selection,
    deployment,
    settings,
  };
}

export function profileHash(config) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        config.epicFlow ? config : [config.acceptance, config.deployment],
      ),
    )
    .digest("hex");
}

export function effectiveConfig(info, run, project) {
  const config = readConfig(info.directory);
  const saved = run?.epicLifecycle?.settings;
  const desired =
    project ??
    saved?.project ??
    (existsSync(join(info.checkout, settingsFile))
      ? readSettings(info.checkout)
      : null);
  if (!desired && !config.epicFlow && !run?.epicLifecycle) return config;
  assert(desired, "Projektentscheidungen");
  if (desired.ralph.mode === "disabled")
    throw new Error("Ralph ist für dieses Projekt deaktiviert.");
  if (desired.ralph.mode === "classic") {
    assert(
      !run?.epicLifecycle && !project,
      "Bestehenden Epic-Lauf vor einem Moduswechsel abgleichen",
    );
    // A previous bootstrap may have left an App profile on disk. Selecting
    // the classic path must not silently enable a dev loop or edit that file.
    return {
      acceptance: config.acceptance,
      deployment: config.deployment,
      project: config.project,
      settings: desired,
    };
  }
  assert(config.epicFlow, "GitHub-App für den Epic-Modus");
  const value = configuredProfile(info.repo, config, desired);
  if (!project && saved && saved.profile !== profileHash(value)) {
    throw new Error(
      "Aktives App- oder Adapterprofil weicht vom geprüften Stand ab. Privates Profil im Setup abgleichen.",
    );
  }
  return value;
}

export function snapshot(config, sha) {
  assert(isOid(sha) && config.epicFlow, "App und dev-Revision");
  return {
    sha,
    project: validateSettings(config.settings),
    profile: profileHash(config),
    policy: epicPolicy(
      config.epicPolicy.repo,
      config.epicPolicy,
      config.deployment,
    ),
  };
}

export function setHold(run, operation, enabled) {
  const flow = run.epicLifecycle;
  if (!flow || !["merge", "delivery"].includes(operation)) {
    throw new Error("Sperre benötigt Epic-Lauf und merge oder delivery.");
  }
  flow.holds ??= {};
  if (enabled === Boolean(flow.holds[operation])) return;
  if (enabled) flow.holds[operation] = true;
  else delete flow.holds[operation];
  // Invalidate outstanding checks, including the final check before a PUT.
  run.epoch++;
}

function atBoundary(run) {
  const flow = run.epicLifecycle;
  return (
    flow?.started &&
    run.mode === "running" &&
    !run.active &&
    !run.control &&
    !flow.beta &&
    !flow.nextRecovered &&
    !flow.nextFollowup &&
    !flow.setupPending &&
    !run.restartRecovery
  );
}

function withdrawn(previous, next) {
  return (
    previous.targets.some((target) => !next.targets.includes(target)) ||
    (previous.targets.length > 0 &&
      JSON.stringify(previous.destination) !== JSON.stringify(next.destination))
  );
}

// Keep the PR marker and its feedback rule intact. A checked withdrawal can
// replace just the test route for unfinished work. A different external route
// also needs an explicit release; the local route cannot submit anything.
export function deliveryOverride(info, run) {
  const flow = run?.epicLifecycle;
  const next = flow?.pendingSettings;
  if (!next || !withdrawn(flow.policy, next.policy)) return null;
  const config = effectiveConfig(
    info,
    null,
    readSettings(info.checkout, next.sha),
  );
  const checked = snapshot(config, next.sha);
  if (
    checked.profile !== next.profile ||
    policyId(checked.policy) !== policyId(next.policy) ||
    checked.policy.repo !== run.repo
  )
    throw new Error("Vorgemerkten Testweg erneut prüfen.");
  return { ...checked, deployment: config.deployment };
}

export function stageSettings(run, candidate, previousProfile) {
  const flow = run.epicLifecycle;
  if (
    !flow?.started ||
    !flow.settings ||
    flow.settings.profile !== previousProfile ||
    candidate.policy.repo !== run.repo ||
    flow.setupPending ||
    policyId(flow.policy) !== policyId(flow.settings.policy)
  ) {
    throw new Error(
      "Geprüfter Ausgangsstand fehlt oder wurde geändert. Lauf unverändert.",
    );
  }
  const previous = flow.pendingSettings?.policy;
  flow.pendingSettings = candidate;
  // A withdrawal applies to the current PR even before the policy changes.
  // The PR's own fingerprint and any delivery receipts stay intact.
  if (candidate.policy.merge === "owner" && flow.policy.merge === "ralph") {
    setHold(run, "merge", true);
  }
  if (
    withdrawn(flow.policy, candidate.policy) ||
    (previous && withdrawn(previous, candidate.policy))
  ) {
    setHold(run, "delivery", true);
  }
  // Also invalidate a worker that was using an earlier local replacement.
  if (previous && policyId(previous) !== policyId(candidate.policy))
    run.epoch++;
  flow.communication = candidate.project.communication;
  return atBoundary(run) ? "ready" : "pending";
}

export function activateSettings(run, config) {
  const flow = run.epicLifecycle;
  const next = flow?.pendingSettings;
  if (!next || !atBoundary(run)) return false;
  const checked = snapshot(config, next.sha);
  if (
    checked.profile !== next.profile ||
    policyId(checked.policy) !== policyId(next.policy) ||
    checked.policy.repo !== run.repo
  )
    throw new Error("Vorgemerktes Profil erneut prüfen.");
  flow.previousSettings = flow.settings;
  // The explicitly started worker may still be waiting for its first ticket.
  // A checked replacement for dev supersedes that unused initial handoff.
  delete flow.setupReady;
  flow.settings = checked;
  flow.policy = checked.policy;
  flow.communication = checked.project.communication;
  delete flow.observations;
  delete flow.pendingSettings;
  run.epoch++;
  return true;
}
