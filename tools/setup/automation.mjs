import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSettings } from "../ralph/settings.mjs";
import { latestWorkflowRun, workflowArgs } from "../ralph/automation.mjs";
import { positiveNumber, requireValue } from "../story-link/contracts.mjs";
import { runCommand } from "../story-link/github.mjs";

const templates = new Map([
  ["ci", "ci.yml"],
  ["builds", "mobile-build.yml"],
  ["releases", "beta.yml"],
  ["deployments", "compose-deploy.yml"],
]);

const states = ["planned", "ready", "active", "failed"];
const usage =
  "node tools/setup/automation.mjs generate|check <workflow.yml> oder status <workflow.yml> <SHA> [PR-Nummer]";

function target(root, filename) {
  const { automation, github } = readSettings(root);
  requireValue(typeof filename === "string", usage);
  const matches = automation.filter(
    (item) =>
      typeof item?.workflow === "string" &&
      item.workflow.toLowerCase() === filename.toLowerCase(),
  );

  requireValue(
    matches.length === 1 && matches[0].workflow === filename,
    "Workflow fehlt oder ist mehrdeutig.",
  );
  const [entry] = matches;
  const { kind, name, branch, trigger, state } = entry;

  requireValue(
    states.includes(state) &&
      (branch !== "staging" || github.staging) &&
      (kind === "ci" || !/^(prod(uction)?|live)([._-]|$)/.test(name)),
    "Ungültiges oder inaktives Ziel.",
  );
  requireValue(
    ["push", "manual"].includes(trigger) ||
      (kind === "ci" && trigger === "pull_request"),
    "PRs nur für CI; Auslöser prüfen.",
  );
  requireValue(
    kind !== "releases" || trigger === "manual",
    "Beta nur manuell.",
  );
  requireValue(
    branch !== "main" ||
      kind === "ci" ||
      (kind === "builds" && trigger === "manual"),
    "Auf main nur CI und manuelle Testbuilds.",
  );

  return entry;
}

function render({ kind, name, trigger, branch }) {
  const source = readFileSync(
    join(import.meta.dirname, "templates", templates.get(kind)),
    "utf8",
  ).replaceAll("\r\n", "\n");

  const marker = "push:\n    branches: [BRANCH]";
  requireValue(
    kind === "releases"
      ? source.includes("\n  workflow_dispatch:\n")
      : source.includes(marker),
    "Auslöser in der Vorlage prüfen.",
  );
  const event =
    trigger === "manual"
      ? "workflow_dispatch:"
      : `${trigger}:\n    branches: [${branch}]`;

  return source
    .replace(marker, event)
    .replaceAll("BRANCH", branch)
    .replaceAll("TARGET", name);
}

function workflowFile(root, entry, create) {
  let directory = root;
  for (const part of [".github", "workflows"]) {
    directory = join(directory, part);
    if (create && !lstatSync(directory, { throwIfNoEntry: false })) {
      mkdirSync(directory);
    }
    requireValue(
      lstatSync(directory).isDirectory(),
      "Workflow-Verzeichnis darf kein Link sein.",
    );
  }

  const file = join(directory, entry.workflow);
  const existing = lstatSync(file, { throwIfNoEntry: false });
  const expected = render(entry);
  if (!existing && create) {
    writeFileSync(file, expected, { flag: "wx" });

    return "erstellt";
  }
  requireValue(
    existing?.isFile() &&
      readFileSync(file, "utf8").replaceAll("\r\n", "\n") === expected,
    "Workflow fehlt, ist ein Link oder weicht ab. Manuell prüfen.",
  );

  return "unverändert";
}

function status(entry, sha, number, run) {
  requireValue(number === undefined || entry.trigger === "pull_request", usage);
  const pull = number === undefined ? undefined : positiveNumber(number, "PR");
  const stdout = run("gh", workflowArgs(entry, sha));
  const { state, runId, detail } = latestWorkflowRun(stdout, {
    entry,
    sha,
    pull,
  });

  requireValue(state === "success", `Lauf ${runId}: ${detail}`);

  return `Lauf ${runId} erfolgreich (${entry.branch}, ${sha})`;
}

export function automation(root, args, run = runCommand) {
  const [mode, filename, sha, number] = args;
  requireValue(
    ["generate", "check", "status"].includes(mode) &&
      (mode === "status" ? [3, 4].includes(args.length) : args.length === 2),
    usage,
  );
  const entry = target(root, filename);
  if (mode === "status") {
    return status(entry, sha, number, run);
  }

  if (entry.kind !== "deployments") {
    let path = root;
    for (const part of ["tools", "automation"]) {
      path = join(path, part);
      requireValue(
        lstatSync(path).isDirectory(),
        "Skriptverzeichnis darf kein Link sein.",
      );
    }
    const script = join(path, `${entry.kind}-${entry.name}.sh`);
    const stat = lstatSync(script);
    requireValue(
      stat.isFile() && stat.size > 0,
      "Reguläres Projektskript erforderlich.",
    );
  }

  return workflowFile(root, entry, mode === "generate");
}

if (import.meta.main) {
  try {
    console.log(automation(process.cwd(), process.argv.slice(2)));
  } catch (error) {
    console.error(
      error instanceof SyntaxError ? "JSON ungültig." : error.message,
    );
    process.exitCode = 1;
  }
}
