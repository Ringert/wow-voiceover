import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import {
  currentRound,
  imageFormID,
  rememberOutcome,
  savedOutcome,
} from "./rounds.mjs";

export async function owner(root, sessionID, api) {
  if (!/^ses_[A-Za-z0-9]+$/.test(sessionID)) throw new Error("Sitzung prüfen.");
  const session = await api.getSession(sessionID);
  if (
    session.id !== sessionID ||
    session.location.directory !== root ||
    !session.projectID ||
    session.projectID !== (await api.getProjectId(root)) ||
    session.parentID ||
    session.fork ||
    session.revert ||
    session.time.archived != null ||
    !["project_setup", "orchestrator"].includes(session.agent)
  ) {
    throw new Error(
      "Nur im ursprünglichen Hauptchat dieses Projekts aufrufen.",
    );
  }
  const scope = session.agent === "project_setup" ? "setup" : sessionID;
  const round = currentRound(root, scope);
  if (
    round &&
    (round.sessionID !== sessionID || round.projectID !== session.projectID)
  ) {
    throw new Error("Offene Runde im Originalchat fortsetzen.");
  }
  return { session, scope, round };
}

export function checkCard(round, card) {
  if (
    round.formID !== imageFormID(round.handle) ||
    card?.id !== round.formID ||
    card.sessionID !== round.sessionID ||
    card.metadata?.kind !== "question" ||
    card.metadata.imageRound !== round.handle
  )
    throw new Error("Zuordnung der Fragekarte prüfen.");
}

export async function readAnswer(root, round, form) {
  const { sessionID, formID } = round;
  // An older unfinished create may lack an unambiguous ID. Never adopt another card.
  if (formID !== imageFormID(round.handle)) return { status: "uncertain" };
  const cached = savedOutcome(root, round);
  if (cached) return cached;

  let detail;
  try {
    detail = await form.get({ sessionID, formID });
  } catch (error) {
    if (error._tag !== "FormNotFoundError" || error.id !== formID) throw error;
    return savedOutcome(root, round) ?? { status: "uncertain" };
  }
  checkCard(round, detail);
  const state = detail.state;
  if (state?.status === "pending") return { status: "pending" };
  const choice = state?.answer?.choice;
  let outcome;
  if (
    state?.status === "answered" &&
    typeof choice === "string" &&
    choice.trim() &&
    choice.length <= 8000
  ) {
    outcome = { status: "answered", answer: { choice } };
  } else if (state?.status === "cancelled") {
    outcome = { status: "cancelled" };
  } else {
    throw new Error("Ungültige Bildantwort. Im Originalchat prüfen.");
  }
  rememberOutcome(root, round, outcome);
  return outcome;
}

async function connect() {
  const { projectOpenCode } = await import("../runtime/opencode.mjs");
  return projectOpenCode(false);
}

// Events only identify a candidate. Never trust an answer from the event payload.
export async function saveAnswer(root, sessionID, formID, service = connect) {
  if (
    !/^ses_[A-Za-z0-9]+$/.test(sessionID) ||
    !/^frm_image[a-f0-9]{32}$/.test(formID)
  )
    return false;
  const { api, client } = await service();
  const { round } = await owner(root, sessionID, api);
  if (
    !round ||
    round.formID !== formID ||
    !["creating", "asked"].includes(round.phase)
  )
    return false;
  const state = await readAnswer(root, round, client.session.form);
  return ["answered", "cancelled"].includes(state.status);
}

if (import.meta.main) {
  process.umask(0o077);
  try {
    const root = realpathSync(process.cwd());
    if (
      process.argv.length !== 4 ||
      root !== resolve(import.meta.dirname, "../..") ||
      !(await saveAnswer(root, process.argv[2], process.argv[3]))
    )
      process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  }
}
