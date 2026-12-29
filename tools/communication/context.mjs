import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { locate } from "../ralph/project-profile.mjs";
import { savedRun } from "../setup/inventory.mjs";
import { Journal } from "../ralph/state.mjs";
import { ralphSessionId } from "../runtime/contracts.mjs";

export const messageKey = (key) =>
  "ralph-" + createHash("sha256").update(key).digest("hex").slice(0, 40);

export function routeFor(run) {
  const active = run.active;
  const flow = run.epicLifecycle;
  const beta = !active && flow?.beta;
  const target = beta
    ? {
        kind: "beta",
        issue: beta.issue,
        sha: beta.sha,
        build: beta.build,
        operation: beta.operation,
      }
    : active && (active.completion || active.pr)
      ? {
          kind: "delivery",
          issue: active.item.number,
          operation: active.operation,
          sha: active.completion?.sha,
          head: active.completion?.pulls?.[0]?.head ?? active.pr?.head,
        }
      : null;
  return {
    sessionID: run.sessionID,
    repo: run.repo,
    target,
    question: active?.question?.reference,
    mode: run.mode,
    epoch: run.epoch,
    notifyDecision: (
      (flow ?? run).communication?.notifications ?? ["decision"]
    ).includes(beta ? "test" : "decision"),
  };
}

export function pendingForm(run) {
  const q = run.active?.question;
  const beta = !run.active && run.epicLifecycle?.beta;
  if (
    !run.sessionID ||
    run.mode !== "running" ||
    run.control ||
    (q ?? beta)?.cancelledAt != null ||
    (!q &&
      (!beta ||
        beta.hold ||
        beta.approvalId ||
        beta.phase !== "waiting" ||
        beta.clarification ||
        beta.pendingFollowup))
  )
    return null;
  const key = q
    ? q.reference
    : `${beta.issue}:${beta.sha}:${beta.build}:${beta.operation}`;
  const suffix = run.decisionBarrier ? `:${run.decisionBarrier}` : "";
  const id =
    "frm_ralph" +
    createHash("sha256")
      .update(`${run.sessionID}:${key}${suffix}`)
      .digest("hex")
      .slice(0, 36);
  const choices = q
    ? q.choices
    : ["Passt, weiter", "Ich teste noch", "Feedback auswerten"];
  return {
    id,
    sessionID: run.sessionID,
    title: q
      ? "Ralph · Entscheidung"
      : `Ralph · Test #${beta.issue} · ${beta.build}`,
    metadata: { kind: "question", ralph: true },
    fields: [
      {
        key: "answer",
        type: "string",
        required: true,
        minLength: 1,
        maxLength: 8000,
        title: q
          ? q.message
          : `Wie soll es mit diesem Teststand weitergehen? (${beta.sha.slice(0, 12)})`,
        ...(choices?.length
          ? {
              options: choices.map((value) => ({ label: value, value })),
              custom: true,
            }
          : {}),
      },
    ],
  };
}

export function storeAnswer(
  journal,
  sessionID,
  formID,
  detail,
  now = Date.now(),
) {
  return journal.edit((fresh) => {
    const form = pendingForm(fresh);
    if (
      !form ||
      form.id !== formID ||
      fresh.chatForm?.id !== formID ||
      fresh.sessionID !== sessionID ||
      detail.id !== formID ||
      detail.sessionID !== sessionID ||
      detail.metadata?.ralph !== true ||
      detail.metadata.kind !== "question"
    )
      return false;
    const record = fresh.active?.question ?? fresh.epicLifecycle.beta;
    if (record.answer || record.lastForm === formID) return false;
    if (detail.state?.status === "cancelled") {
      record.lastForm = formID;
      record.cancelledAt = now;
      return true;
    }
    if (detail.state?.status !== "answered") return false;
    const text = detail.state.answer?.answer;
    if (typeof text !== "string" || !text.trim() || text.length > 8000)
      return false;
    record.answer = {
      id: formID,
      text,
      time: now,
      target: routeFor(fresh).target,
      epoch: fresh.epoch,
      mode: fresh.mode,
    };
    record.lastForm = formID;
    return true;
  });
}

async function main(sessionID, formID) {
  const root = realpathSync(process.cwd());
  const info = locate(root);
  const run = savedRun(info, { assignedWorktree: true });
  if (
    !run ||
    run.channel !== "opencode" ||
    run.sessionID !== sessionID ||
    run.worktree !== root ||
    ralphSessionId(root, run.sessionKey) !== sessionID
  )
    return null;
  if (formID && pendingForm(run)?.id === formID) {
    const { projectOpenCode } = await import("../runtime/opencode.mjs");
    const service = await projectOpenCode(false);
    const detail = await service.client.session.form.get({ sessionID, formID });
    const journal = new Journal(info.directory);
    try {
      storeAnswer(journal, sessionID, formID, detail);
    } finally {
      journal.close();
    }
  }
  return routeFor(run);
}

if (import.meta.main) {
  process.umask(0o077);
  console.log(JSON.stringify(await main(...process.argv.slice(2))));
}
