import { observeAutomation } from "./automation.mjs";
import { queueNotice } from "../communication/chat.mjs";

// A PR check belongs to its head, a push check to the resulting dev commit.
// The provider separately proves availability of required external targets.
export async function inspectWorkflows(run, deps, sha, pull) {
  const settings = run.epicLifecycle.settings?.project ?? deps.settings;
  if (!settings?.automation?.length) return [];
  return observeAutomation({
    settings,
    repo: run.repo,
    sha,
    pull,
    runGitHub: deps.epic.github.runGitHub,
  });
}

export function requiredOpen(rows) {
  return rows.some((row) => row.required && row.state !== "success");
}

// Keep optional jobs in view after an otherwise successful delivery. Polling
// is rate limited independently of the worker and never starts a workflow.
export function rememberWorkflows(journal, run, sha, pull, rows, now) {
  const flow = run.epicLifecycle;
  const time = now();
  const key = pull === null ? "dev" : "pr";
  const before = flow.workflows?.[key];
  const previous = before?.sha === sha && before.pull === pull ? before : null;
  const result = {
    sha,
    pull,
    rows,
    since:
      previous && requiredOpen(previous.rows) && requiredOpen(rows)
        ? previous.since
        : time,
  };
  (flow.workflows ??= {})[key] = result;
  const optional = rows.filter((entry) => !entry.required);
  for (const entry of optional) {
    if (entry.state !== "failed") continue;
    queueNotice(
      journal,
      run,
      `workflow:${entry.workflow}:${sha}:${entry.runId}`,
      `Optionale Prüfung ${entry.workflow} für ${pull ? `PR #${pull}` : "dev"} (${sha.slice(0, 12)}) fehlgeschlagen. Die Pflichtprüfungen laufen unabhängig weiter.`,
      now,
      "automation",
    );
  }
  const watch = (flow.observations ??= []);
  const index = watch.findIndex(
    (entry) => entry.sha === sha && entry.pull === pull,
  );
  const old = index < 0 ? null : watch.splice(index, 1)[0];
  if (
    optional.some((entry) => ["pending", "unknown"].includes(entry.state)) &&
    (!old || old.until > time)
  ) {
    watch.push({
      sha,
      pull,
      after: time + 60_000,
      until: old?.until ?? time + 86_400_000,
    });
  }
  return result;
}

export async function pollOptional(journal, run, deps) {
  const flow = run.epicLifecycle;
  const next = flow.observations?.find((row) => row.after <= deps.now());
  if (!next) return;
  const rows =
    next.until <= deps.now()
      ? []
      : await inspectWorkflows(run, deps, next.sha, next.pull);
  journal.edit((fresh) => {
    if (fresh.epoch !== run.epoch || fresh.mode !== "running" || fresh.control)
      return;
    const current = fresh.epicLifecycle;
    const key = next.pull === null ? "dev" : "pr";
    const latest = current.workflows?.[key];
    rememberWorkflows(journal, fresh, next.sha, next.pull, rows, deps.now);
    if (!rows.length || latest?.sha !== next.sha || latest?.pull !== next.pull)
      current.workflows[key] = latest;
  });
}
