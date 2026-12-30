import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Caller has verified a typed SessionNotFoundError for this ID. Outages,
// interrupted turns and archived sessions never authorize a replacement.
export function stageRalphRestart(info, journal, run) {
  if (
    run.checkout !== info.checkout ||
    run.repo !== info.repo ||
    !run.sessionID
  )
    return false;
  const shared = run.worktree === info.checkout;
  if (
    shared
      ? !run.epicLifecycle ||
        info.directory !== join(info.checkout, ".local", "ralph", info.repo)
      : run.epicLifecycle ||
        run.worktree !== join(info.directory, "worktree") ||
        !existsSync(run.worktree)
  )
    return false;
  return journal.edit((fresh) => {
    if (
      fresh.epoch !== run.epoch ||
      fresh.sessionID !== run.sessionID ||
      fresh.worktree !== run.worktree ||
      fresh.mode !== "running" ||
      fresh.control
    )
      return false;
    Object.assign(fresh, {
      sessionKey: randomUUID(),
      sessionID: null,
      chatReady: false,
      error: null,
      retryAt: 0,
      failures: 0,
      restartRecovery: { previousSessionID: run.sessionID },
    });
    delete fresh.chatCursor;
    delete fresh.chatForm;
    const beta = fresh.epicLifecycle?.beta;
    if (beta?.triage?.dispatched && !beta.triage.report) {
      beta.triage.key = randomUUID();
      beta.triage.dispatched = false;
    }
    const a = fresh.active;
    if (!a) return true;
    a.sessionID = null;
    a.dispatch = null;
    if (a.question) {
      delete a.question.reminder;
      delete a.question.answerSent;
    }
    if (!fresh.epicLifecycle) {
      if (a.phase === "waiting") a.question.recoveryKey = randomUUID();
      if (["working", "repair", "dispatch"].includes(a.phase))
        a.phase = "session";
      return true;
    }
    a.recoveryReason =
      "Die bisherige Sitzung fehlt. Erhalte Branch, lokale Änderungen, PR und Reviews. Prüfe den gesicherten Stand vor dem Fortsetzen.";
    if (a.phase === "diagnosis" && !a.diagnosis.report) {
      a.diagnosis.key = randomUUID();
      a.diagnosis.sent = false;
    }
    if (
      ["session", "working", "repair", "verify", "dispatch"].includes(a.phase)
    )
      a.phase = "dispatch";
    return true;
  });
}
