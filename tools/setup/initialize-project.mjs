#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readNotes } from "./notes.mjs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const role = "project_setup";
// Ohne --model kann Mini trotz Rollenprofil auf das Standardmodell ausweichen.
const model = "openai/gpt-6.3-astra#max";
const usage = "Aufruf: node tools/setup/initialize-project.mjs [--help]";

async function appReadiness() {
  try {
    const { workspaceApp } = await import("../ralph/workspace-app.mjs");
    const { checkout } = workspaceApp();
    if (
      !["json", "pem"].every((ext) =>
        existsSync(join(checkout, ".secrets", `ralph-github-app.${ext}`)),
      )
    ) {
      return "Die Projekt-App zuerst nach wiki/project/erste-einrichtung.md einrichten. Bis dahin den lokalen Stand prüfen.";
    }

    return "Die lokale App-Konfiguration ist vorhanden. Prüfe vor dem Remote-Abgleich die Zuordnung mit gh auth status --hostname github.com.";
  } catch {
    return "Die lokale App-Konfiguration ist ungeklärt. Bleibe für die Bestandsaufnahme zunächst lokal. Prüfe Containerstand, HTTPS-Adresse und App-Profil, bevor du GitHub abfragst. Hole den Remote-Abgleich nach der Einrichtung nach.";
  }
}

export async function main(
  argv,
  {
    root = projectRoot,
    interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY),
    launch = spawnSync,
    findRound = async (directory, sessionID) => {
      const { designSession } = await import("./design-session.mjs");

      return designSession(directory, sessionID);
    },
    stdout = console.log,
    stderr = console.error,
  } = {},
) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    stdout(usage);

    return 0;
  }
  if (argv.length !== 0) {
    stderr(usage);

    return 2;
  }
  if (!interactive) {
    stderr(
      "Die Projekteinrichtung braucht ein interaktives Terminal im Devcontainer.",
    );

    return 2;
  }

  let resume;
  let round;
  try {
    resume = readNotes(root);
    round = await findRound(root, resume?.sessionID);
  } catch (error) {
    stderr(error.message);

    return 1;
  }

  const args = ["mini", "--agent", role, "--model", model];
  if (round?.sessionID) {
    args.push("--session", round.sessionID);
  }
  if (round?.busy) {
    // Reattaching to a live turn must not queue work or undo a user's stop.
    stdout(
      "Der Setup-Chat hat noch Arbeit oder wurde angehalten. Es wird kein neuer Auftrag gesendet. Vor der Fortsetzung gilt der lesende Abgleich mit Übersicht und der Frage zu reinen Einrichtungstickets mit Nummern und Nachweisen. Stimmt der gespeicherte Stand noch oder möchtest du etwas ändern? Bitte erst nach dem Abgleich im Setup-Chat entscheiden.",
    );
  } else {
    const start =
      resume || round
        ? "Projektsetup fortsetzen. Lies .local/tools/setup/TODO.md unter Projekteinrichtung, soweit vorhanden. Gleiche die Zusammenfassung jedes offenen Schritts und meine Korrekturen mit dem heutigen Stand ab, auch ohne früheren Chat."
        : "Projektsetup beginnen.";

    const design = round?.handle
      ? ` Offene Bildrunde ${round.handle}: ${round.orphaned ? "Nur bei gelöschtem Originalchat nach meiner ausdrücklichen Zustimmung dieselbe Runde mit signal_signal_bridge_resume_design übernehmen." : "Erhalte die Zuordnung zum Originalchat."} Erst nach meiner Antwort gemäß wiki/standards/grunddesign.md abgleichen. Keine zweite Bildfrage senden.`
      : "";

    args.push(
      "--prompt",
      [
        start + design,
        "Dieses öffentliche Projekt auf master behält Sichtbarkeit und Standardbranch. Ohne gesondert freigegebenes privates Ziel mit main oder dev keine Aktivierung des Epic-Modus.",
        "Verwende im Dev Container von Anfang an ausschließlich die GitHub-App des Zielrepos über HTTPS. Keine GitHub-SSH-Schlüssel, persönlichen Anmeldungen oder Ersatzwege.",
        await appReadiness(),
        "Prüfe zuerst nur lesend frühere Projektchats mit node tools/setup/project-history.mjs (alle Seiten über next), frühere Entscheidungen, lokale Notizen, Dateien, Wiki, lokale und entfernte Branches, eigene Änderungen, Implementierungen, PRs, Roadmap, Epics und Unteraufgaben in GitHub. Nenne Lücken.",
        "Fasse kurz zusammen, was geplant ist, was schon funktioniert, was du übernehmen würdest, was sich widerspricht, was fehlt und welcher Schritt folgt. Frage mich direkt danach im Setup-Chat zuerst, ob du die gefundenen reinen Einrichtungstickets nach den jeweiligen Prüfungen schließen sollst. Nenne Nummern und Bedingungen. Erhalte Produktaufgaben und Inhaberzuständigkeiten.",
        "Frage bei jedem Start auch: „Stimmt das so noch und soll ich damit fortfahren, oder möchtest du etwas ändern?“ Warte vor Änderungen auf meine neue Antwort, auch im selben Chat und bei unverändertem Stand. Frühere Antworten und Notizen erteilen keine Freigabe.",
        "Sichere danach jeden offenen Schritt mit eigener Zusammenfassung in .local/tools/setup/TODO.md über tools/setup/notes.mjs. Vor und nach Aktionen aktualisieren und zurücklesen. Führe mich Schritt für Schritt mit konkreten, begründeten Vorschlägen aus dem bisherigen Stand durch die offenen Punkte.",
        "Verwende die bestehende Projekt-App und die Branchregeln von GitHub. Kläre offene Entscheidungen zu Merge nach dev, Testfreigabe, Beta-Builds, Beta-Releases und Deployments. Richte alles Vereinbarte im Setup ein und teste es. Keine Vorbereitungs-Epics.",
        "Schütze bestehende Läufe. Starte Ralph nie selbst. Die Projektgrenzen aus AGENTS.md haben Vorrang. Melde ausstehende Voraussetzungen für die Übergabe.",
      ].join(" "),
    );
  }
  const child = launch("opencode", args, { cwd: root, stdio: "inherit" });

  if (child.error) {
    stderr(
      child.error.code === "ENOENT"
        ? "OpenCode wurde nicht gefunden. Öffne das Projekt im VS-Code-Devcontainer."
        : "OpenCode konnte nicht im Projektterminal geöffnet werden.",
    );

    return 1;
  }
  switch (child.signal) {
    case "SIGINT":
      return 130;
    case "SIGTERM":
      return 143;
    case "SIGHUP":
      return 129;
    default:
      return child.status ?? 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
