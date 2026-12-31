import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { locate } from "../ralph/project-profile.mjs";
import { savedRun } from "../setup/inventory.mjs";
import { Journal } from "../ralph/state.mjs";
import { ralphSessionId } from "../runtime/contracts.mjs";

export const messageKey = (key) =>
  "ralph-" + createHash("sha256").update(key).digest("hex").slice(0, 40);

// Each attempt has a new operation, even if a commit ID is seen again.
export function currentMerge(run, record) {
  const active = run.active;
  return Boolean(
    record?.head &&
    active?.phase === "owner-merge" &&
    record.head === active.mergeHead &&
    (record.operation === active.operation ||
      (!record.operation && !active.item?.retryOf)),
  );
}

export function currentNotice(run, notice) {
  if (notice.sessionID !== run.sessionID) return false;
  if (
    run.active?.phase === "closed-pr" &&
    (notice.event === "work" || notice.phase === "closed-pr")
  )
    return false;
  if (notice.operation && run.active?.operation !== notice.operation)
    return false;
  if (notice.phase && run.active?.phase !== notice.phase) return false;
  if (notice.event === "idle" && (!run.epicLifecycle?.idle || run.active))
    return false;
  if (
    notice.event === "pr" &&
    (!run.active ||
      run.active.completion ||
      run.active.phase === "closed-pr" ||
      (notice.pull && run.active?.pr?.number !== notice.pull))
  )
    return false;
  if (notice.foreground && run.foregroundNotice !== notice.foreground)
    return false;
  if (notice.event === "merge" && !currentMerge(run, notice)) return false;
  if (
    notice.sha &&
    (run.epicLifecycle?.beta?.sha !== notice.sha ||
      run.epicLifecycle.beta.instructionKey !== notice.messageKey)
  )
    return false;
  return true;
}

// Re-read at the delivery boundary. An enabled category by itself is not
// authority to send a message for an old assignment, round or reminder.
export function notificationAllowed(
  run,
  { event, formID, id, reminder },
  notice,
  now = Date.now(),
) {
  const settings = (run.epicLifecycle ?? run).communication;
  if (
    run.mode !== "running" ||
    run.control ||
    !run.chatReady ||
    (settings && !settings.notifications.includes(event))
  )
    return false;
  const due = (record) => {
    const minutes = settings?.reminderMinutes ?? 10;
    return (
      minutes > 0 &&
      Number.isSafeInteger(reminder) &&
      record?.lastAt === reminder &&
      now >= reminder + minutes * 60_000
    );
  };
  if (formID) {
    if (!formID.startsWith("frm_ralph"))
      return !id && event === "decision" && reminder === undefined;
    const record = run.active?.question ?? run.epicLifecycle?.beta;
    return (
      pendingForm(run)?.id === formID &&
      run.chatForm?.id === formID &&
      !record?.answer &&
      record?.lastForm !== formID &&
      (!id || id === messageKey(formID)) &&
      event === (run.active ? "decision" : "test") &&
      (reminder === undefined || due(run.chatForm))
    );
  }
  if (reminder !== undefined) {
    return (
      event === "merge" &&
      currentMerge(run, run.mergeReminder) &&
      run.mergeReminder.id === id &&
      due(run.mergeReminder)
    );
  }
  return Boolean(
    notice?.admitted &&
    notice.messageKey === id &&
    notice.event === event &&
    event !== "test" &&
    currentNotice(run, notice),
  );
}

function allows(directory, run, request) {
  if (request.formID || request.reminder !== undefined)
    return notificationAllowed(run, request);
  const db = new DatabaseSync(join(directory, "journal.sqlite"), {
    readOnly: true,
    timeout: 1500,
  });
  try {
    const row = db
      .prepare("SELECT data FROM notices WHERE id=? AND due IS NOT NULL")
      .get(request.id);
    return notificationAllowed(run, request, row && JSON.parse(row.data));
  } finally {
    db.close();
  }
}

// Bind corrections even before a card is needed, and keep that binding
// through a pending retry. The input route never opens a form.
export function inputQuestion(run) {
  const a = run.active;
  if (a?.question || (!a?.freshStart && a?.phase !== "closed-pr"))
    return a?.question;
  if (a.freshStart?.question) return a.freshStart.question;
  // The pending operation can be withdrawn before the plugin's message is
  // read. The decision always belongs to the operation of the closed PR.
  const attempt = a.freshStart ? run.epicLifecycle.closedPulls?.at(-1) : a;
  if (!attempt?.operation || !attempt.pr) return;
  return {
    kind: "closed-pr",
    reference: attempt.operation,
    since: a.freshStart
      ? attempt.at
      : (run.chatSince ?? run.epicLifecycle.armedAt ?? 0),
    message: `Soll #${a.item.number} nach PR #${attempt.pr.number} neu umgesetzt werden oder das ganze Ticket entfallen?`,
  };
}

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
    : active && active.phase !== "closed-pr" && (active.completion || active.pr)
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
    question: inputQuestion(run)?.reference,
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
      // OpenCode's form detail has no selection time. A missed event can
      // surface after a newer correction was already read from the chat.
      ...(record.kind === "closed-pr" &&
        fresh.active.recheck !== fresh.chatForm.pendingRevision && {
          orderUnknown: true,
        }),
      target: routeFor(fresh).target,
      epoch: fresh.epoch,
      mode: fresh.mode,
    };
    record.lastForm = formID;
    return true;
  });
}

async function main(sessionID, formID, request) {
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
  if (formID === "--push")
    return allows(info.directory, run, JSON.parse(request));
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
