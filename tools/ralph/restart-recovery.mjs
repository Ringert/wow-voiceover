import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { repositoryFromRemote } from "../story-link/github.mjs";
import { lock } from "./state.mjs";

const originOf = (cwd) =>
  execFileSync("git", ["remote", "get-url", "origin"], {
    cwd,
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

// A lost local state is not authority to associate an arbitrary Signal route.
export function findSignalRecovery(
  info,
  env,
  { previousSessionID, previousCwd, pending } = {},
) {
  const state =
    env.SIGNAL_BRIDGE_STATE_DIR ??
    join(
      env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"),
      "codex-signal-bridge",
    );

  const file = join(state, "bridge.sqlite");
  if (!existsSync(file)) {
    return null;
  }
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid()) {
    throw new Error("Signal-Wiederanlauf: ungültiges lokales Journal.");
  }
  const origin = originOf(info.checkout);
  if (repositoryFromRemote(origin).toLowerCase() !== info.repo) {
    throw new Error(
      "Signal-Wiederanlauf: das Projekt-Remote hat sich geändert.",
    );
  }
  const db = new DatabaseSync(file, { readOnly: true, timeout: 500 });
  try {
    const rows = db
      .prepare(
        `
      SELECT DISTINCT b.id AS bindingId,b.thread_id AS sessionID,b.cwd AS worktree
        FROM bindings b JOIN ralph_bindings rb ON rb.binding_id=b.id
        JOIN projects p ON p.id=b.project_id JOIN runtimes rt ON rt.id=b.runtime_id
        JOIN json_each(p.data,'$.checkouts') src JOIN json_each(p.data,'$.checkouts') dest
        WHERE b.active=1
          AND json_extract(rt.data,'$.kind')='opencode'
          AND json_extract(rt.data,'$.cwd')=b.cwd
          AND json_extract(src.value,'$.cwd')=?
          AND json_extract(dest.value,'$.cwd')=b.cwd
          AND json_extract(src.value,'$.remote')=?
          AND json_extract(dest.value,'$.remote')=?
          AND json_extract(src.value,'$.hostId')=json_extract(rt.data,'$.hostId')
          AND json_extract(dest.value,'$.hostId')=json_extract(rt.data,'$.hostId')
          AND json_extract(src.value,'$.platform')=json_extract(rt.data,'$.platform')
          AND json_extract(dest.value,'$.platform')=json_extract(rt.data,'$.platform')
      `,
      )
      .all(info.checkout, origin, origin);

    const allowed = rows.filter(
      (row) =>
        row.worktree === info.checkout ||
        row.worktree === join(info.directory, "worktree"),
    );

    if (!allowed.length) {
      return null;
    }
    // The replacement itself may disappear before the bridge finishes its handoff.
    const [route] = allowed;
    const current =
      (!previousSessionID || route.sessionID === previousSessionID) &&
      (!previousCwd || route.worktree === previousCwd);

    const transferring =
      pending?.recovery &&
      route.bindingId === pending.bindingId &&
      route.sessionID === pending.sessionID &&
      route.worktree === pending.worktree;

    if (allowed.length !== 1 || (!current && !transferring)) {
      throw new Error(
        "Signal-Wiederanlauf: die frühere Projektbindung ist nicht eindeutig.",
      );
    }

    return { ...allowed[0], recovery: true };
  } finally {
    db.close();
  }
}

const recoveryReason =
  "Die frühere OpenCode-Sitzung ist nicht mehr verfügbar. " +
  "Prüfe zuerst den vorhandenen Branch, git status (inklusive gestagter und unversionierter " +
  "Dateien), die vorhandenen Diffs, Commits, PR und Reviews. Setze das vorhandene Epic fort. " +
  "Überschreibe keine lokale oder fremde Arbeit und übernimm keine nicht zugehörigen Änderungen in einen Commit.";

export function stageRalphRestart(info, journal, env, run) {
  if (
    run.checkout !== info.checkout ||
    run.repo !== info.repo ||
    (run.checkoutMove && !run.checkoutMove.recovery)
  ) {
    return false;
  }
  const shared = run.worktree === info.checkout;
  if (
    shared &&
    (!run.epicLifecycle ||
      info.directory !== join(info.checkout, ".local", "ralph", info.repo))
  ) {
    return false;
  }
  if (!shared && run.worktree !== join(info.directory, "worktree")) {
    return false;
  }
  const move = !shared && !existsSync(run.worktree);
  if (move && !run.epicLifecycle) {
    return false;
  }
  const marker = run.signal
    ? findSignalRecovery(info, env, {
        previousSessionID: run.sessionID,
        previousCwd: run.worktree,
        pending: run.checkoutMove,
      })
    : null;

  if (run.checkoutMove && marker?.bindingId !== run.checkoutMove.bindingId) {
    throw new Error(
      "Signal-Wiederanlauf: die frühere Projektbindung hat sich geändert.",
    );
  }
  const reset = {
    sessionKey: randomUUID(),
    sessionID: null,
    signalSetupKey: randomUUID(),
    signalSetupText: null,
    signalSetupQueued: false,
    signalSetupAttempts: 0,
    signalSetupRetryAt: 0,
    signalSetupError: null,
    signalReady: false,
    signalConnection: null,
    signalBinding: null,
    workspaceReady: !move && run.workspaceReady,
    error: null,
    retryAt: 0,
    failures: 0,
  };

  return journal.edit((fresh) => {
    if (
      fresh.epoch !== run.epoch ||
      fresh.sessionID !== run.sessionID ||
      fresh.worktree !== run.worktree ||
      fresh.mode !== "running" ||
      fresh.control ||
      fresh.checkoutMove?.bindingId !== run.checkoutMove?.bindingId
    ) {
      return false;
    }
    Object.assign(fresh, reset, {
      worktree: move ? info.checkout : run.worktree,
      checkoutMove: marker,
      restartRecovery: { previousSessionID: run.sessionID },
    });
    const beta = fresh.epicLifecycle?.beta;
    if (beta?.triage?.dispatched && !beta.triage.report) {
      beta.triage.key = randomUUID();
      beta.triage.dispatched = false;
    }
    const a = fresh.active;
    if (!a) {
      return true;
    }
    // Old handoffs contain --session arguments that are no longer valid.
    a.sessionID = null;
    a.dispatch = null;
    if (a.question) {
      delete a.question.reminder;
    }
    if (!fresh.epicLifecycle) {
      if (a.phase === "waiting") {
        a.question.recoveryKey = randomUUID();
      }
      if (["working", "repair", "dispatch"].includes(a.phase)) {
        a.phase = "session";
      }

      return true;
    }
    // A chat reset in the same checkout must keep the existing branch guard.
    if (move) {
      a.recoverySource = run.worktree;
      a.recoveringCheckout = true;
      a.checkoutPrepared = false;
    }
    a.recoveryReason = recoveryReason;
    if (a.phase === "diagnosis" && !a.diagnosis.report) {
      a.diagnosis.key = randomUUID();
      a.diagnosis.sent = false;
    }
    if (a.phase === "waiting") {
      a.recoveryWaiting = { key: randomUUID(), dispatched: false };
    } else if (
      [
        "reserve",
        "session",
        "working",
        "repair",
        "verify",
        "dispatch",
      ].includes(a.phase)
    ) {
      a.phase = "dispatch";
    }

    // Review, owner merge and deployment phases retain their exact state.
    return true;
  });
}

// Never recreate an old worktree; an absent tracked directory is recoverable
// from the existing project refs and checkout with the same project journal.
export function recoverMissingWorktree(info, journal, env) {
  const unlock = lock(journal.directory, "worker");
  if (!unlock) {
    return false;
  }
  try {
    const run = journal.read();
    const expected = join(info.directory, "worktree");
    if (
      !run.epicLifecycle ||
      run.mode !== "running" ||
      run.control ||
      run.checkout !== info.checkout ||
      run.worktree !== expected ||
      existsSync(expected) ||
      run.checkoutMove ||
      run.restartRecovery ||
      info.directory !== join(info.checkout, ".local", "ralph", info.repo) ||
      realpathSync(info.checkout) !== info.checkout
    ) {
      return false;
    }

    return stageRalphRestart(info, journal, env, run);
  } finally {
    unlock();
  }
}
