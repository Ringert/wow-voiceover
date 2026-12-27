import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { fixMarker } from "./epic-completion.mjs";

// Durable, one-shot diagnosis for an integrated revision. The original issue
// stays active until its test can be retried or a linked correction takes over.
export function holdDelivery(active, error) {
  const reason =
    {
      RALPH_REPAIR:
        "Abnahmetest oder Testanbieter meldet einen dauerhaften Fehler.",
      RALPH_DELIVERY_INVALID:
        "Die Nachweise des Testanbieters passen nicht zum Auftrag.",
      RALPH_DELIVERY_RECOVERY:
        "Journal fehlt. Beim Anbieter den ursprünglichen Auftrag für diese SHA und alle Ziele zuordnen. Kein neuer Upload. Erst nach erfolgreichem Abgleich erneut nachschlagen.",
      RALPH_TICKETS:
        "Die Storys oder ihre Abnahmekriterien sind nicht vollständig belegt.",
      RALPH_TIMEOUT:
        "Der Teststand bleibt seit über einer Stunde unvollständig.",
    }[error.code] ??
    "Der Testweg oder GitHub ist nach mehreren Versuchen nicht erreichbar.";

  active.phase = "diagnosis";
  active.diagnosis = { key: randomUUID(), reason };
  delete active.deliverySince;
}

export function recordDiagnosis(run, { session, operation, message }) {
  const active = run.active;
  const task = active?.diagnosis;
  const report = JSON.parse(message ?? "null");
  if (
    !session ||
    run.sessionID !== session ||
    run.mode !== "running" ||
    run.control ||
    active?.phase !== "diagnosis" ||
    !task ||
    task.key !== operation ||
    report?.sha !== active.completion.sha ||
    typeof report.summary !== "string" ||
    !report.summary.trim() ||
    report.summary.length > 1200 ||
    !["retry", "blocked", "fix"].includes(report.action) ||
    (report.action === "fix" &&
      (active.correction ||
        !Number.isSafeInteger(report.issue) ||
        report.issue < 1 ||
        report.issue === active.item.number)) ||
    (task.report && !isDeepStrictEqual(task.report, report))
  ) {
    throw new Error(
      "Diagnose passt nicht zum aktiven Auftrag und seiner Merge-Revision.",
    );
  }
  task.report = report;
}

export function diagnosisPrompt(run, cli) {
  const { item, completion, correction, diagnosis, retriedDelivery } =
    run.active;

  const { sha } = completion;
  const command = `node ${cli} epic-diagnosis-report --session ${run.sessionID} --operation ${diagnosis.key}`;

  return [
    `Diagnose für ${run.repo} #${item.number} nach dem Merge ${sha}. ${diagnosis.reason}`,
    "Prüfe den lokalen Testweg, den Anbieter, offene Storys und GitHub für genau diese Revision. Erhalte Arbeit und offene Entscheidungen. Kein Branchwechsel, Produktcode, Merge, Ticketabschluss oder Release in diesem Schritt.",
    ...(run.epicLifecycle.policy?.merge === "ralph"
      ? [
          "Nutze für GitHub den eingeschränkten Projektzugang: node tools/ralph/project-api.mjs GET 'issues?state=all&per_page=100' --paginate, POST issues mit JSON über stdin.",
        ]
      : []),
    "Bei vorübergehendem Ausfall nur die fehlenden Nachweise derselben Revision prüfen, den bestehenden Auftrag erhalten. Keine abweichende Revision freigeben. Bei einem externen Hindernis genau den nötigen Handgriff ohne private Daten melden.",
    retriedDelivery
      ? "Die gezielte Wiederholung ist fehlgeschlagen. Jetzt nur mit konkreter neuer Abhilfe oder nach Klärung wiederholen."
      : "Melde retry erst, wenn die Ursache für den erneuten Versuch behoben ist.",
    correction
      ? `Bereits Korrektur für #${correction.number} (${correction.sha}). Kein weiteres Fix-Epic anlegen. Bei erneutem Codefehler mit blocked an den Inhaber geben.`
      : `Nur bei nachgewiesenem Fehler im integrierten Code: Prüfe zuerst alle bestehenden Korrekturen. Verwende genau ein freies Top-Level-Fix-Epic mit type:epic, reproduzierbarem Test, Korrekturziel, Link zu #${item.number} und eigener Zeile ${fixMarker(item.number, sha)}. Nach unklarer Antwort erneut lesen. Melde fix mit der Nummer dieses Epics. Implementierung erst im nächsten Auftrag.`,
    `Berichte einmal mit ${command} --message '{"sha":"${sha}","action":"blocked","summary":"Befund und konkreter nächster Schritt"}'. action: blocked, retry oder fix (dann zusätzlich "issue":Nummer). Bei blocked sendet Ralph die Zusammenfassung über Signal. Erst bei geklärter Ursache mit demselben Befehl eine neue Entscheidung melden.`,
  ].join("\n\n");
}
