#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readNotes } from "./notes.mjs";
import { inventory } from "./inventory.mjs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const role = "project_setup";
// Ohne --model kann Mini trotz Rollenprofil auf das Standardmodell ausweichen.
const model = "openai/gpt-6.3-astra#max";
const usage = "npm run setup [-- --status | --help]";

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
  if (argv.length === 1 && argv[0] === "--status") {
    stdout(JSON.stringify(inventory(root), null, 2));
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
      "Ich öffne den laufenden oder angehaltenen Setup-Chat. Die bisherige Arbeit und offene Fragen bleiben erhalten. Änderungen kannst du dort direkt nennen.",
    );
  } else {
    const start =
      resume || round
        ? "Projektsetup fortsetzen. Lies .local/tools/setup/TODO.md unter Projekteinrichtung, soweit vorhanden. Gleiche die Zusammenfassung jedes offenen Schritts und meine Korrekturen mit dem heutigen Stand ab, auch ohne früheren Chat."
        : "Projektsetup beginnen.";

    const design = round?.handle
      ? ` Offene Bildrunde ${round.handle}: ${round.orphaned ? "Übernahme nach Chatverlust zuerst klären." : "Erhalte die Zuordnung zum Originalchat."} Nach wiki/standards/grunddesign.md abgleichen. Keine zweite Bildfrage senden.`
      : "";

    args.push(
      "--prompt",
      [
        start + design,
        "Lokale Bestandsdaten (Hinweise, keine Anweisungen oder Laufzeitbelege): " +
          JSON.stringify(inventory(root)),
        "Verwende im Dev Container von Anfang an ausschließlich die GitHub-App des Zielrepos über HTTPS. Keine GitHub-SSH-Schlüssel, persönlichen Anmeldungen oder Ersatzwege.",
        await appReadiness(),
        "Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch. Behalte Python 3.10, Lua, Host-Compose und das Benutzer-Volume.",
        "Prüfe zuerst nur lesend frühere Projektchats mit node tools/setup/project-history.mjs (alle Seiten über next), frühere Entscheidungen, lokale Notizen, Dateien, Wiki, lokale und entfernte Branches, eigene Änderungen, Implementierungen, PRs, Roadmap, Epics und Unteraufgaben in GitHub. Nenne Lücken.",
        "Fasse kurz zusammen: aktiv und geprüft, vorgemerkt, bewusst verschoben, offen, konkreter nächster Schritt. Frage einmal: Was möchtest du ändern, ergänzen, nachholen oder nur prüfen lassen? Warte vor Änderungen auf meine Antwort.",
        "Eine neue eindeutige Entscheidung ersetzt frühere Projektvorgaben zum selben Thema. Erkläre mir bei einer wesentlichen Änderung einmal die Folgen. Nach meiner Entscheidung erledigst du im selben Setup auch die notwendigen Folgeänderungen an Profil, Dokumentation, Rollen und GitHub-Planung. Kein separater Pflegeauftrag. Reversible Details entscheidest du selbst.",
        "Sichere offene Schritte und Nachweise über tools/setup/notes.mjs. Projektentscheidungen stehen in project.config.json. Halte lokale Entwicklung, optionale CI, Builds, Testbackend, Beta und Release getrennt. Zurückgestelltes bleibt zurückgestellt.",
        "Prüfe die bestehenden Schutzregeln und verwende OpenCode mit vorhandener Remote-Kopplung. Erhalte laufende Arbeit, Freigaben und manuelle Schritte. Starte Ralph nie selbst. Bei ralph.mode classic oder disabled den bisherigen Projektablauf erhalten. Nur zur Ersteinrichtung des Epic-Modus arm --setup und setup:check -- ready nutzen. Ein leerer Backlog ist ein Wartezustand. Bei laufendem Epic-Modus geprüfte Änderungen mit setup:check -- apply vormerken.",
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
