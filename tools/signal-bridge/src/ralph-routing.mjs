import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// The journal lives in the project's ignored state directory or next to
// the assigned worktree. Only the matching Signal session may read it.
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

export function lifecycleKey(key) {
  return (
    "ralph-epic-" + createHash("sha256").update(key).digest("hex").slice(0, 40)
  );
}

// Pin the intended delivery at receipt, even if the build finishes before
// the worker reads Signal. Chat history stays with the original session.
export function lifecycleRoute(binding, input, replyIdentity) {
  const run =
    readRalphJournal(binding.cwd, binding.thread_id) ??
    readRalphJournal(binding.cwd, binding.thread_id, { shared: true });

  const flow = run?.epicLifecycle;
  if (
    !Number.isSafeInteger(flow?.armedAt) ||
    !Number.isSafeInteger(input.timestamp) ||
    input.timestamp < flow.armedAt
  ) {
    return null;
  }
  const a = run.active;
  if (
    run.mode !== "running" ||
    run.control ||
    flow.setupPending ||
    !flow.started ||
    a?.question ||
    flow.policy?.feedback === "continue"
  ) {
    return null;
  }
  const beta = flow.beta;
  const pr = a?.mergeIntent ?? a?.pr;
  const deploying = a?.phase === "deploy";
  const merging =
    pr && (a.mergeIntent || ["merge", "owner-merge"].includes(a.phase));

  if (!deploying && !merging && (!beta || a)) {
    return null;
  }
  if (replyIdentity) {
    // Signal supplies only the author's new words. A direct reply must be
    // to our own notice for this delivery, never to an older test version.
    const round = a ? a.testResponse : beta;
    const keys = [...(round?.replyKeys ?? [])];
    if (!a) {
      keys.push(lifecycleKey("beta:" + beta.sha));
    }
    const pull = a
      ? (a.completion?.pulls?.[0] ?? pr)
      : run.lastDelivery?.completion?.pulls?.[0];

    if (pull) {
      keys.push(lifecycleKey(`owner-merge:${pull.number}:${pull.head}`));
    }
    if (
      !keys.some(
        (key) =>
          key &&
          replyIdentity ===
            JSON.stringify([
              "message",
              binding.project_id,
              binding.thread_id,
              key,
            ]),
      )
    ) {
      return null;
    }
  }

  return a
    ? {
        kind: "delivery",
        issue: a.item.number,
        operation: a.operation,
        sha: a.completion?.sha,
        head: pr?.head,
      }
    : { kind: "beta", issue: beta.issue, sha: beta.sha, build: beta.build };
}
