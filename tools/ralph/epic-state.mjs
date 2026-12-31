import { isOid } from "../story-link/contracts.mjs";
import { closedPullStatus } from "./closed-pr.mjs";

export function excludedFromEpicQueue(issue) {
  const labels = issue.labels?.nodes ?? issue.labels;
  return (
    (Array.isArray(labels) &&
      labels.some((label) =>
        /^(?:draft|release:manual|execution:manual)$/iu.test(label?.name ?? ""),
      )) ||
    /^\s*<!-- ralph:manual -->\s*(?:\r?\n|$)/u.test(issue.body ?? "")
  );
}

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,99}$/;

export const continuationDelay = (attempts = 0) =>
  60000 * 2 ** Math.min(attempts, 4);

export function recordEpicDispatch(run, now) {
  const { active, epicLifecycle } = run;
  if (active.freshStart) {
    if (
      !active.dispatch ||
      !active.checkoutPrepared ||
      !isOid(active.freshStart.base)
    )
      throw new Error(
        "Der neue Branch ist noch nicht für die Übergabe bereit.",
      );
    delete active.freshStart;
    delete active.priorQuestion;
    delete active.recoveryReason;
  }
  delete epicLifecycle.retiredBranch;
  if (epicLifecycle.setupReady) {
    active.checkoutPrepared = true;
    delete active.item.setupRevision;
    delete epicLifecycle.setupReady;
  }
  active.phase = "working";
  if (active.reviewTask) active.reviewTask.dispatched = true;
  active.continuations = active.dispatch.original
    ? (active.continuations ?? 0) + 1
    : 0;
  active.continueAt = now + continuationDelay(active.continuations);
}

export function epicProfile(value) {
  if (value == null) return null;
  if (
    value.branch !== "dev" ||
    !Number.isSafeInteger(value.appId) ||
    value.appId < 1 ||
    !Number.isSafeInteger(value.ownerId) ||
    value.ownerId < 1 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(value.owner ?? "") ||
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,90}\[bot\]$/.test(value.appLogin ?? "")
  ) {
    throw new Error(
      "Epic-Modus: Projekt-App im Dev Container mit npm run setup einrichten.",
    );
  }
  return {
    branch: value.branch,
    appId: value.appId,
    ownerId: value.ownerId,
    owner: value.owner.toLowerCase(),
    appLogin: value.appLogin.toLowerCase(),
  };
}

function errorNotice(error) {
  if (!error) return "";
  const status = /\bHTTP [45]\d\d\b/.exec(error)?.[0];
  if (/github/i.test(error))
    return " · GitHub" + (status ? " " + status : " nicht erreichbar");
  if (/opencode|session/i.test(error)) return " · OpenCode nicht bereit";
  return " · Prüfschritt fehlgeschlagen, erneuter Versuch folgt";
}

export function epicStatus(run) {
  const flow = run.epicLifecycle;
  if (!flow) return "Epic-Modus ist nicht eingerichtet.";
  if (run.mode !== "running") return "Ralph ist " + run.mode + ".";
  if (flow.beta && !run.active) {
    const beta = flow.beta;
    const prefix = "#" + beta.issue + " · Build " + beta.build + ": ";
    if (beta.phase === "triage") return prefix + "Ich ordne dein Feedback zu.";
    if (beta.clarification) return prefix + beta.clarification;
    if (beta.approvalId) return prefix + "Deine Freigabe liegt vor.";
    const n = beta.pendingFollowup
      ? " · Folgeepic #" + beta.pendingFollowup
      : "";
    return (
      prefix +
      "wartet auf deine Testfreigabe. " +
      beta.feedback.length +
      " Feedbackpunkt(e) erfasst" +
      n +
      ". " +
      (beta.localTest ?? beta.testUrl)
    );
  }
  if (run.active?.phase === "closed-pr") {
    return closedPullStatus(run) + errorNotice(run.error);
  }
  if (run.active) {
    return (
      "#" +
      run.active.item.number +
      " · " +
      ({
        waiting: run.active.question?.requestId
          ? "wartet auf deine Antwort im Hauptchat"
          : "wartet auf Rückmeldung" +
            (run.active.pr ? " und prüft GitHub" : ""),
        dispatch: "übergibt den nächsten Schritt an OpenCode",
        deploy: run.active.testResponse?.approvalId
          ? "Freigabe liegt vor, der Teststand wird noch geprüft"
          : "wartet auf die verfügbare Beta",
        diagnosis: run.active.diagnosis?.blocked
          ? "Abnahme pausiert. Bitte den gemeldeten Schritt im Projektchat klären"
          : "prüft die Ursache der fehlenden Abnahme",
        merge: "wartet auf den Merge nach dev durch GitHub",
        "owner-merge": run.error
          ? "Merge-Status offen; Ralph prüft erneut"
          : "wartet auf deinen Merge in GitHub",
      }[run.active.phase] ?? "in Arbeit") +
      (run.active.observedReview ? " · GitHub-Review vorgemerkt" : "") +
      (run.active.pr ? " · " + run.active.pr.url : "") +
      errorNotice(run.error)
    );
  }
  return (
    "Wartet auf ein ausführbares Epic oder einen eigenständigen Bug." +
    errorNotice(run.error)
  );
}

export function applyFeedback(run, command) {
  const flow = run.epicLifecycle;
  const { action, build, text, id } = command;
  if (!flow || typeof id !== "string" || !id || id.length > 240) return null;
  if (action === "status") return epicStatus(run);
  const hold = action === "hold" || action === "feedback-hold";
  if (run.mode !== "running" && !hold)
    return "Ralph ist gestoppt oder pausiert. Das löst keine Entwicklung aus.";

  let beta = flow.beta;
  if (command.pendingSha) {
    const active = run.active;
    if (!active || active.operation !== command.target?.operation) return null;
    if (active.testResponse?.sha !== command.pendingSha) {
      active.testResponse = { ...feedbackRound(), sha: command.pendingSha };
    }
    beta = active.testResponse;
  } else if (!beta || !identifier.test(build) || beta.build !== build) {
    return "Das passt nicht zur wartenden Beta. " + epicStatus(run);
  }

  const approval = action === "approve" || action === "feedback-approve";
  if (hold || action === "fix") delete beta.approvalId;
  if (hold) {
    beta.hold = true;
    beta.phase = "waiting";
    delete beta.triage;
  }
  if (approval || action === "fix") delete beta.hold;
  if (action === "hold")
    return "Ich warte. Deine bisherigen Punkte bleiben gespeichert.";

  if (
    ["feedback", "feedback-approve", "feedback-hold", "fix"].includes(action)
  ) {
    if (!text?.trim() || text.length > 8000) {
      return "Der Text ist zu lang oder leer. Schick mir die Punkte einzeln.";
    }
    beta.feedback.push({ id, text: text.trim() });
    beta.feedbackRevision++;
    // An addition invalidates the old report, not the request to evaluate.
    delete beta.triage;
  }

  if (approval) beta.approvalId = id;
  const evaluate =
    !beta.hold &&
    (beta.approvalId ||
      action === "fix" ||
      beta.phase === "triage" ||
      beta.clarification ||
      beta.pendingFollowup);
  if (evaluate && beta.feedbackRevision !== beta.processedRevision) {
    beta.phase = "triage";
    return command.pendingSha
      ? "Ich habe deine Rückmeldung und ordne die Punkte zu, sobald der Teststand bereit ist."
      : beta.approvalId
        ? "Die Runde ist abgeschlossen. Ich ordne deine Punkte zu und mache dann weiter."
        : "Ich gleiche deine Punkte mit dem Plan ab.";
  }
  if (approval) {
    // The full worker records the receipt after all messages in this batch,
    // including any correction or withdrawal, have been processed.
    return command.pendingSha
      ? "Deine Freigabe liegt vor. Sobald die Prüfungen durch sind, mache ich weiter."
      : null;
  }
  if (action === "feedback-hold")
    return "Ich habe deinen Punkt aufgenommen und warte.";
  if (action === "feedback")
    return "Ich habe das für den aktuellen dev-Stand aufgenommen.";
  return null;
}

function feedbackRound() {
  return {
    phase: "waiting",
    feedback: [],
    feedbackRevision: 0,
    processedRevision: 0,
    pendingFollowup: null,
  };
}

export function checkTestAccess({ sha, build, testUrl, localTest }) {
  const hasLocalInstructions =
    typeof localTest === "string" &&
    localTest.trim().length > 0 &&
    localTest.length <= 1200;
  const hasLink =
    typeof testUrl === "string" && /^https:\/\/[^\s]+$/.test(testUrl);
  if (
    !isOid(sha) ||
    !(typeof build === "string" || Number.isSafeInteger(build)) ||
    !identifier.test(String(build ?? "")) ||
    (localTest == null ? !hasLink : !hasLocalInstructions || testUrl != null)
  ) {
    throw new Error(
      "Die Beta ist nicht für genau diesen Build und Testzugang belegt.",
    );
  }
}

export function newBeta({ issue, sha, build, testUrl, localTest }) {
  if (!Number.isSafeInteger(issue) || issue < 1)
    throw new Error("Epic-Nummer fehlt.");
  checkTestAccess({ sha, build, testUrl, localTest });

  return {
    issue,
    sha,
    build: String(build),
    testUrl,
    ...(localTest != null ? { localTest } : {}),
    ...feedbackRound(),
  };
}
