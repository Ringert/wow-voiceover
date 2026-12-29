import { oid, requireValue } from "../story-link/contracts.mjs";

const pending = new Set([
  "queued",
  "in_progress",
  "waiting",
  "requested",
  "pending",
]);

const failed = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
  "skipped",
  "neutral",
]);

function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function eventFor(entry) {
  return entry.trigger === "manual" ? "workflow_dispatch" : entry.trigger;
}

export function workflowArgs(entry, sha, repo = "{owner}/{repo}") {
  const event = eventFor(entry);
  const path = `repos/${repo}/actions/workflows/${entry.workflow}/runs`;
  const filter = event === "pull_request" ? "" : `&branch=${entry.branch}`;

  return [
    "api",
    "--method",
    "GET",
    `${path}?event=${event}&head_sha=${oid(sha)}${filter}&per_page=100`,
  ];
}

function matchesPull(item, branch, sha, pull) {
  const links = item.pull_requests;
  requireValue(
    Array.isArray(links) && links.length === 1,
    "PR-Zuordnung fehlt oder ist mehrdeutig.",
  );
  const [pr] = links;

  return (
    positive(pr.number) &&
    (pull === undefined || pr.number === pull) &&
    pr.base.ref === branch &&
    pr.head.sha === sha &&
    positive(item.repository.id) &&
    pr.base.repo.id === item.repository.id &&
    (pr.head.ref === undefined || pr.head.ref === item.head_branch) &&
    (pr.head.repo === undefined || pr.head.repo?.id === item.repository.id)
  );
}

export function latestWorkflowRun(stdout, { entry, sha, repo, pull }) {
  const { workflow_runs: runs, total_count: count } = JSON.parse(stdout);
  requireValue(
    Array.isArray(runs) &&
      count === runs.length &&
      count <= 100 &&
      runs.every((item) => positive(item.run_number) && positive(item.id)),
    "Unvollständige Laufdaten.",
  );
  const matches = runs
    .filter(
      (item) =>
        item.path === `.github/workflows/${entry.workflow}` &&
        item.head_sha === sha &&
        item.event === eventFor(entry) &&
        (repo === undefined ||
          item.repository?.full_name?.toLowerCase() === repo.toLowerCase()) &&
        (item.event === "pull_request"
          ? matchesPull(item, entry.branch, sha, pull)
          : item.head_branch === entry.branch),
    )
    .sort((a, b) => b.run_number - a.run_number);

  if (entry.trigger === "pull_request" && pull === undefined) {
    const numbers = new Set(
      matches.map((item) => item.pull_requests[0].number),
    );

    requireValue(numbers.size <= 1, "Mehrere PRs: PR-Nummer angeben.");
  }
  const [latest, previous] = matches;
  requireValue(
    latest && latest.run_number !== previous?.run_number,
    "Kein passender Lauf.",
  );

  const state = runState(latest);

  return {
    runId: latest.id,
    state,
    detail: state === "unknown" ? state : (latest.conclusion ?? latest.status),
  };
}

function runState({ status, conclusion }) {
  if (status === "completed") {
    if (conclusion === "success") {
      return "success";
    }

    return failed.has(conclusion) ? "failed" : "unknown";
  }

  return pending.has(status) && conclusion == null ? "pending" : "unknown";
}

function observationTarget(entry) {
  const { kind, name, required, workflow } = entry;
  requireValue(
    typeof name === "string" &&
      /^[a-z0-9][a-z0-9._-]{0,79}$/.test(name) &&
      typeof workflow === "string" &&
      /^[a-z0-9][a-z0-9._-]{0,119}\.ya?ml$/i.test(workflow) &&
      typeof required === "boolean",
    "Workflow-Konfiguration prüfen.",
  );

  return { kind, name, required, workflow, state: "unknown" };
}

export async function observeAutomation({
  settings,
  repo,
  sha,
  pull,
  runGitHub,
}) {
  const event = pull === null ? "push" : "pull_request";
  const selected = settings.automation.filter(
    (entry) =>
      entry.state === "active" &&
      entry.branch === "dev" &&
      entry.trigger === event &&
      entry.workflow &&
      (entry.kind === "ci" ||
        (pull === null &&
          entry.required === false &&
          ["builds", "releases", "deployments"].includes(entry.kind))),
  );

  const observations = selected.map(observationTarget);
  if (
    typeof repo !== "string" ||
    !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repo) ||
    /\/\.{1,2}$/.test(repo) ||
    (pull !== null && !positive(pull))
  ) {
    return observations;
  }

  for (const [index, entry] of selected.entries()) {
    try {
      const stdout = await runGitHub("gh", workflowArgs(entry, sha, repo));
      const { state, runId } = latestWorkflowRun(stdout, {
        entry,
        sha,
        repo,
        pull,
      });

      Object.assign(observations[index], { state, runId });
    } catch {
      // Keep errors and GitHub response bodies out of the journal.
    }
  }

  return observations;
}
