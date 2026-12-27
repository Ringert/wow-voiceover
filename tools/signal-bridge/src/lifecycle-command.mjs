import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Interpret only explicitly addressed, owner-bound controls. No model output
// or text quoted from another Signal message can supply an approval.
const buildPattern = "[a-zA-Z0-9][a-zA-Z0-9._+\\-]{0,99}";

export function parseLifecycleCommand(text) {
  if (typeof text !== "string" || text.length > 4200 || text.includes("\0")) {
    return null;
  }
  const command = /^\s*@?ralph[,:]\s*([\s\S]+?)\s*$/iu.exec(text)?.[1];
  if (!command) {
    return null;
  }
  if (/^start$/iu.test(command)) {
    return { action: "start" };
  }
  if (/^status$/iu.test(command)) {
    return { action: "status" };
  }

  for (const [prefix, action] of [
    ["ok", "approve"],
    ["feedback fertig", "feedback-done"],
  ]) {
    const match = new RegExp(
      "^" + prefix + "\\s+(" + buildPattern + ")$",
      "iu",
    ).exec(command);

    if (match) {
      return { action, build: match[1] };
    }
  }
  const feedback = new RegExp(
    "^feedback\\s+(" + buildPattern + ")\\s*:\\s*([\\s\\S]+)$",
    "iu",
  ).exec(command);

  return feedback && feedback[2].trim()
    ? { action: "feedback", build: feedback[1], text: feedback[2].trim() }
    : null;
}

// The shared form uses the fixed, Git-ignored project state path. Older
// sessions still use their worktree's sibling journal until their run is retired.
export function readRalphJournal(cwd, sessionId, { shared, remote } = {}) {
  let db;
  try {
    let repo;
    let directory = path.dirname(cwd);
    if (shared) {
      remote ??= execFileSync(
        "git",
        ["-C", cwd, "remote", "get-url", "origin"],
        {
          encoding: "utf8",
          timeout: 5000,
          stdio: ["ignore", "pipe", "ignore"],
        },
      ).trim();
      repo =
        /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/
          .exec(remote)?.[1]
          ?.toLowerCase();
      if (
        !repo ||
        repo.split("/").some((part) => part === "." || part === "..")
      ) {
        return null;
      }
      directory = path.join(cwd, ".local", "ralph", repo);
    }
    const journal = path.join(directory, "journal.sqlite");
    const dir = lstatSync(directory);
    const file = lstatSync(journal);
    if (
      !dir.isDirectory() ||
      !file.isFile() ||
      dir.uid !== process.getuid() ||
      file.uid !== process.getuid() ||
      (dir.mode & 0o077) !== 0 ||
      (shared && realpathSync(journal) !== journal)
    ) {
      return null;
    }
    if (shared) {
      execFileSync(
        "git",
        ["-C", cwd, "check-ignore", "-q", "--", path.relative(cwd, journal)],
        {
          timeout: 5000,
          stdio: "ignore",
        },
      );
    }
    db = new DatabaseSync(journal, { readOnly: true, timeout: 500 });
    const run = JSON.parse(
      db.prepare("SELECT data FROM run WHERE id=1").get()?.data ?? "null",
    );

    return run?.signal === true &&
      run.sessionID === sessionId &&
      run.worktree === cwd &&
      (shared
        ? run.checkout === cwd && run.repo === repo
        : run.checkout !== cwd)
      ? run
      : null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

// This opt-in belongs to an exact Ralph session in its own private journal.
export function reservedLifecycleCommand(binding, input) {
  if (
    !parseLifecycleCommand(input.text) ||
    !Number.isSafeInteger(input.timestamp)
  ) {
    return false;
  }
  const run =
    readRalphJournal(binding.cwd, binding.thread_id) ??
    readRalphJournal(binding.cwd, binding.thread_id, { shared: true });

  return (
    Number.isSafeInteger(run?.epicLifecycle?.armedAt) &&
    input.timestamp >= run.epicLifecycle.armedAt
  );
}
