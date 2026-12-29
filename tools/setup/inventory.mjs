import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { commonDirectory, git, locate } from "../ralph/project-profile.mjs";
import { readSettings } from "../ralph/settings.mjs";

export function savedRun(info, { assignedWorktree = false } = {}) {
  const file = join(info.directory, "journal.sqlite");
  if (!existsSync(file)) return null;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid())
    throw new Error("Eigentümer oder Pfad des Ralph-Journals prüfen.");
  const db = new DatabaseSync(file, { readOnly: true, timeout: 1500 });
  try {
    const row = db.prepare("SELECT data FROM run WHERE id=1").get();
    const run = row && JSON.parse(row.data);
    if (
      !run ||
      run.repo !== info.repo ||
      (info.checkout === info.worktree
        ? !assignedWorktree ||
          run.epicLifecycle ||
          run.worktree !== info.checkout ||
          run.checkout === info.checkout ||
          (info.stateCheckout
            ? run.checkout !== info.stateCheckout
            : commonDirectory(run.checkout) !== commonDirectory(info.checkout))
        : run.checkout !== info.checkout)
    )
      throw new Error("Zuordnung des Ralph-Journals prüfen.");
    return run;
  } finally {
    db.close();
  }
}

// Keep inventory usable even before the first origin or while repairing an
// invalid setting. Never expose a chat, private adapter, command or secret.
export function inventory(root) {
  const result = { gaps: [] };
  try {
    result.desired = readSettings(root);
  } catch {
    result.gaps.push("project.config.json fehlt oder ist ungültig");
  }
  try {
    const info = locate(root);
    result.repo = info.repo;
    result.branch = git(root, "branch", "--show-current");
    result.appProfile = existsSync(join(info.directory, "app-profile.json"));
    const run = savedRun(info);
    const flow = run?.epicLifecycle;
    result.ralph = {
      mode:
        result.desired?.ralph.mode ??
        (result.desired || flow ? "epic" : undefined),
      state: !run
        ? "inactive"
        : flow?.setupPending
          ? "setup"
          : flow?.started === false
            ? "ready"
            : run.mode,
      channel: run?.channel ?? (run ? "migration" : undefined),
      task: run?.active?.item?.number,
      step: run?.active?.phase,
      waitingForTest: flow?.beta?.build,
      question: Boolean(run?.active?.question),
      active: flow?.settings?.sha,
      pending: flow?.pendingSettings?.sha,
      previous: flow?.previousSettings?.sha,
      merge: flow?.policy?.merge,
      feedback: flow?.policy?.feedback,
      required: flow?.policy?.targets,
      holds: Object.keys(flow?.holds ?? {}),
    };
  } catch {
    result.gaps.push("Git, origin oder privater Ralph-Zustand ungeklärt");
  }
  const directory = join(root, ".github", "workflows");
  result.workflows = existsSync(directory)
    ? readdirSync(directory).filter((file) => /\.ya?ml$/.test(file))
    : [];
  result.localAcceptance = existsSync(join(root, "ralph.acceptance.json"));
  return result;
}
