---
type: Playbook
title: Ralph einrichten und bedienen
description: Ralph im Terminal steuern, in OpenCode Rückfragen beantworten und lokale Abnahme sowie Testziele prüfen.
tags: [opencode, ralph, github, deployment]
status: stable
scope: project
sources:
  - id: cli
    resource: ../../tools/ralph/cli.mjs
  - id: queue
    resource: ../../tools/ralph/github.mjs
  - id: planning
    resource: ../../tools/ralph/engine.mjs
  - id: delivery
    resource: ../../tools/ralph/delivery.mjs
  - id: sessions
    resource: ../../tools/ralph/session.mjs
  - id: chat
    resource: ../../tools/communication/chat.mjs
  - id: classic-chat
    resource: ../../tools/ralph/classic-chat.mjs
  - id: settings
    resource: ../../tools/ralph/settings.mjs
  - id: process
    resource: ../standards/development-process.md
  - id: sources
    resource: ../sources/ralph.md
  - id: epic
    resource: epic-loop.md
  - id: adapter
    resource: setup-infrastructure.md
  - id: mobile
    resource: opencode-mobile.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-31T01:38:11Z"
---

# Ralph einrichten und bedienen

Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.

[Projekt einrichten oder ändern](project-initialization.md) · [PR, Review und Testfreigabe auf dev](epic-loop.md) · [Externe Anbieter](#eigenen-testanbieter-oder-testflight-anbinden)

## Projekt vorbereiten

Starte `npm run setup` im Dev Container. Prüfe die [GitHub-App](erste-einrichtung.md), die lokalen Projektbefehle und die gewählten Testziele. Für den Betrieb müssen Rechner, Docker, Projektcontainer und OpenCode erreichbar sein. Im Fork gilt der [Story-Workflow auf `master`](github-workflow.md). Die lokalen Vorlagenwerkzeuge für `main` sind kein Ersatz für die Projektworkflows. Vergleiche bei der Übernahme die [historischen Start- und Testwege auf main](https://github.com/Ringert/Codex-Projektvorlage/blob/a0d49aa95c7ab008c66ea89b034ceeac7c4d000d/wiki/project/ralph.md) mit dem jeweiligen Altprojekt. Erhalte laufende Altaufträge.

## Lokale Abnahme konfigurieren

Für neue Projekte richtet der Setup-Chat `ralph.acceptance.json` im Projektstamm ein. Der Prüfbefehl wartet auf Betriebsbereitschaft und prüft zunächst den startbaren Grundstand, zum Beispiel die App mit erreichbarer Navigation und passender leerer Ansicht oder die Antwort eines Dienstes. Ergänze mit jedem Epic die umgesetzten Nutzerwege. Beispiel nach Umsetzung des Speicherns und erneuten Öffnens einer Notiz mit synthetischen Daten im Compose-Dienst `app`:

```json
{
  "start": ["docker", "compose", "up", "-d", "--build"],
  "check": [
    "docker",
    "compose",
    "exec",
    "-T",
    "app",
    "npm",
    "run",
    "test:notizweg"
  ],
  "stop": ["docker", "compose", "down"],
  "startInstructions": "Im übergebenen Checkout docker compose up -d --build ausführen. In der Notizliste eine Notiz anlegen und die Liste erneut öffnen."
}
```

Jedes Befehlsarray enthält Programm und einzelne Argumente. `start` kehrt nach dem Start zurück. Das optionale `setup` bereitet einen frischen Stand vor, etwa durch Installation aus dem Lockfile. `entryPoint` beschreibt bei Bedarf die erreichbare Ansicht oder App, `timeoutMs` begrenzt die Laufzeit eines Prüfschritts. Ein Fehler muss einen Exitcode ungleich null ergeben. `stop` räumt auch nach einem fehlgeschlagenen Start ausschließlich die Dienste dieser Prüfung auf. Verwende getrennte Ports, Daten und bei Compose den von Ralph gesetzten Projektnamen.

Ralph führt die Befehle auf der integrierten SHA mit eigenem `HOME`, `PATH`, `COMPOSE_PROJECT_NAME`, `RALPH_REPO` und `RALPH_SHA` aus. Nur bei einer Ticketlieferung ist `RALPH_ISSUE` gesetzt. Die Setup-Prüfung arbeitet mit einem frischen Checkout von `dev`, den sie bei Erfolg aufräumt. Bei lokalem Testzugang enthält die Übergabe den Pfad, `startInstructions` und ggf. `entryPoint`. Halte die Anleitung samt Pfad unter 1200 Zeichen und frei von Zugangsdaten.

## Privates Profil

Im Dev Container liegt das private Profil unter `.local/ralph/<owner>/<repo>/config.json` im Workspace. Verwende kleingeschriebene GitHub-Namen. Der Container setzt `RALPH_STATE_DIR` auf `/workspaces/wow-voiceover/.local/ralph`. Ohne diese Variable verwendet Ralph ein vorhandenes Projektprofil oder sonst `${XDG_STATE_HOME:-$HOME/.local/state}/ralph`. Findet er ein Journal an einem anderen dieser Orte oder im früheren Container-Home, hält er vor dem Öffnen an. Gleiche die Zuordnung im Setup ab und erhalte die ursprüngliche Datenbank einschließlich ihrer SQLite-Begleitdateien. Beispiel für das synthetische Remote `beispiel/notizbuch`:

```bash
install -d -m 700 "${RALPH_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/ralph}/beispiel/notizbuch"
```

`config.json` (Modus 600) enthält nur projektbezogene lokale Adapter und bei Bedarf GitHub-Project-Felder. `app-profile.json` erzeugt der [Bootstrap](erste-einrichtung.md#4-prüfen-und-erst-danach-starten). Die [Projektentscheidungen](../../project.config.json) und der lokale Abnahmevertrag liegen versioniert im Projektstamm. Ein Neustart erteilt keine zusätzlichen Rechte und hebt keine Pause auf.

### Klassischer Arbeitsordner

Bei `ralph.mode: "classic"` startet Ralph im ursprünglichen Projekt. Der Hauptchat arbeitet in einem eigenen Git-Worktree unter `<Zustandsordner>/<owner>/<repo>/worktree`. Dort greifen Fragen, Antworten und Fortschrittsmeldungen auf dasselbe Journal zu. Bei einer privaten Ablage im Projekt prüft Ralph die Zuordnung beider Arbeitsordner auch ohne `RALPH_STATE_DIR` im OpenCode-Dienst. Ein konkurrierendes Journal stoppt den Zugriff. Prüfe in diesem Fall beide Arbeitsordner im Setup.

Bei externer Ablage müssen Terminal und OpenCode-Dienst denselben Zustandsordner verwenden. Das gilt auch für `XDG_STATE_HOME=$HOME/.local`. In diesem Fall liegt der Worktree unter `$HOME/.local/ralph/<owner>/<repo>/worktree`.

Ralph lädt das Chat-Plugin und die aktuellen Penpot-Werkzeuge über `<Zustandsordner>/<owner>/<repo>/.opencode/opencode.json`. Diese [private Konfiguration](../../tools/ralph/classic-chat.mjs) gilt auch auf älteren Produktbranches. Bei einer abweichenden Datei hält Ralph an. Prüfe die Zuordnung im Setup und erhalte die vorhandene Datei. Die CLI und der Story-Linker kommen aus dem ursprünglichen Projekt. Der Hauptchat arbeitet weiter im Worktree; Galerie, Screenshots und Bildantworten bleiben dort.

Entfällt vor der Reservierung eine Voraussetzung, verwirft Ralph die Auswahl. Eine bereits geschriebene eigene Reservierung bleibt bei einem Konflikt zur Klärung erhalten. Bei der Abnahme prüft Ralph den vollständigen Branch des verknüpften PRs mit dem [Projektkürzel](github-workflow.md) und bei wieder geöffneten Bugs dem aktuellen `-rN`-Zusatz. `PROJECT` gilt nur bei nachweislich fehlender `PROJECT_KEY`-Variable.

Die `communication`-Einstellungen des ursprünglichen Projekts steuern Pushs und Erinnerungen auch im klassischen Ablauf. `notifications: []` schaltet die Meldungen von Ralph auf dem Handy aus. Die Fragen bleiben im Chat zugänglich. `reminderMinutes: 0` schaltet nur die Wiederholungen aus.

## Starten und wieder übernehmen

**PR ohne Merge geschlossen:** Der alte Branch bleibt unangetastet. Im Epic-Modus prüft der Hauptchat, ob du [das Ticket neu umsetzen oder ganz verwerfen](../../tools/ralph/README.md#pr-ohne-merge-geschlossen) möchtest. Bei einer Neuimplementierung bleibt dasselbe Ticket aktiv und erhält einen frischen Branch vom aktuellen `dev`. `status` zeigt die verfügbaren Befehle.

Nur du startest nach der [Erstübergabe](epic-loop.md#start-im-neuen-projekt) `npm run ralph` im Projektterminal. Ohne freie Epics oder Bugs wartet Ralph auf neue Arbeit. Melde in GitHub unter **Issues** das gewünschte Nutzerergebnis oder bei einem Fehler das beobachtete und erwartete Verhalten. Für Rückfragen und spontane Hinweise verwende den dauerhaften Ralph-Orchestrator-Hauptchat dieses Projekts.

| Im Projektchat           | Im Containerterminal      | Wirkung                                                                                       |
| ------------------------ | ------------------------- | --------------------------------------------------------------------------------------------- |
| „Wie weit bist du?“      | `npm run ralph -- status` | Zeigt Auftrag, Bearbeitungsphase, Sitzung, offene Frage und letzte Lieferung.                 |
| „Mach bitte eine Pause.“ | `npm run ralph -- pause`  | Lässt laufende Modellarbeit ihren Schritt sichern und hält weitere Zuweisungen an.            |
| „Hebe die Pause auf.“    | `npm run ralph -- resume` | Setzt den gespeicherten Lauf fort.                                                            |
| „Stopp die Arbeit.“      | `npm run ralph -- stop`   | Unterbricht die aktive Sitzung und ihre laufenden Fachaufträge. Das Ticket bleibt zugeordnet. |

Status und Steuerung beziehen sich auf das Repository des Checkouts. Ein erneuter Start aus einem zweiten Client für dasselbe Projekt greift auf denselben Lauf zu. Möchtest du ein laufendes Ticket selbst bearbeiten, halte den Lauf an, prüfe seine Sitzung, den Branch und den offenen PR und kläre die Übergabe mit dem Orchestrator. Mit `resume` hebst du die kooperative Pause auf. Nach einem Ralph-Stopp setzt `resume` auch die von Ralph selbst unterbrochene Sitzung fort, wenn deren Unterbrechungsbeleg zur aktuellen Sitzung passt. Zeigt der Status eine separate native OpenCode-Pause, eine konkurrierende Unterbrechung oder fehlt der Beleg, öffne die angezeigte ursprüngliche Sitzung und setze die Arbeit dort fort. Für ein pausiertes natives Goal verwende dort `/goal resume`.

Bei Pause oder Stopp verliert eine noch offene Fragekarte ihre Gültigkeit. Bereits übernommene Freigaben bleiben gespeichert. Mit „Warte noch, ich teste weiter“ kannst du die Freigabe der aktuellen Testrunde auch während der Pause oder nach dem Stopp zurücknehmen. Eine separate Merge- oder Liefersperre im Setup lässt deine Steuerbefehle wirksam.

Nach dem Fortsetzen stellt Ralph eine noch ausstehende Frage erneut. Eine alte Karte, eine Nachricht aus der Pause oder „Weiter“ allein gibt den Teststand nicht frei. Hast du die Karte selbst abgebrochen, kannst du im Hauptchat antworten.

### Ralph bleibt im Terminal

Lass das Projektterminal offen und bewahre die Ausgabe privat auf. `Strg+C` oder ein geschlossenes Terminal beendet die lokale Schleife; der gespeicherte Stand bleibt erhalten. Der Container und OpenCode laufen unabhängig. Für bereits an OpenCode übergebene Arbeit bei Bedarf zuerst `npm run ralph -- stop` verwenden. Zum Wiederanlauf startest du selbst `npm run ralph`.

## Tickets und Prioritäten steuern

Im [Epic-Modus](epic-loop.md#einmal-vorbereiten) wählt Ralph freie Top-Level-Issues mit genau einem Typ `type:epic` oder `type:bug`. Die Projekt-App darf Autor sein. Ralph prüft [native Voraussetzungen](https://docs.github.com/en/rest/issues/issue-dependencies), Zuweisungen und verknüpfte Arbeit. Bei einem Epic ordnet der Orchestrator die Storys im selben Milestone zu. Ein eigenständiger Bug braucht kein Epic. Für beide gilt ein PR pro Versuch nach `dev` mit unabhängigem Review des aktuellen Heads.

Standardmäßig haben `P0` oder `priority:P0` die höchste Priorität, danach folgen P1, P2 und P3. Ohne Priorität gilt P2. Bei Gleichstand kommt das älteste Ticket zuerst, dann die kleinere Nummer. Ist während Epic #12 ein neuer P0-Bug #19 eingegangen, bleibt #12 bis zur Abnahme und zur eingerichteten Testauslieferung aktiv. Erst dann wählt Ralph den nächsten ausführbaren Auftrag. Melde einen anderen Fehler als neues Bug-Ticket mit Bezug zum getesteten Build. Tritt derselbe Fehler erneut auf, kannst du das ausgelieferte Bug-Ticket in GitHub wieder öffnen. Der nächste Bearbeitungszyklus erhält einen eigenen Branch und PR.

Wer mit einem GitHub Project arbeitet, kann im privaten Profil das zugehörige Board hinterlegen. Dieses Beispiel bindet das Nutzer- oder Organisationsprojekt Nr. 7 an den Checkout und dessen Felder. Der GitHub-Zugang braucht Leserecht auf das Project. Priority und Status müssen Einzelauswahlfelder dieses Boards sein. Die vier Prioritätsoptionen stehen in absteigender Dringlichkeit. Archivierte oder bereits reservierte Board-Einträge werden bei der Auswahl übergangen. Die Feldnamen und Statuswerte sind anpassbar. Verwende als Start-URL die Repositoryadresse oder die konfigurierte Project-Adresse, zum Beispiel `https://github.com/orgs/beispiel/projects/7`. [GitHub Projects API](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects)

```json
{
  "project": {
    "owner": "beispiel",
    "number": 7,
    "priorityField": "Priority",
    "priorities": ["P0", "P1", "P2", "P3"],
    "statusField": "Status",
    "reservedStatuses": ["In Progress", "In Review"]
  }
}
```

## Rückfragen und Feedback

Nur die Hauptchats kommunizieren mit dir. Fachrollen lösen Fragen im eigenen Umfang und melden Ergebnisse intern. Bei einer Sperre, die nur du lösen kannst, erhältst du Kontext, Empfehlung und den nötigen Schritt. Auch vereinbarte Freigaben erscheinen im Hauptchat. Antworte direkt auf die offene Frage. Unabhängige Arbeit geht weiter.

Schreib spontan „Wie weit bist du?“ oder „Beim erneuten Öffnen verschwindet die Notiz“. Der Orchestrator gleicht Meldungen mit vorhandenen Tickets ab. [Feedback und Freigaben](epic-loop.md#feedback-und-freigabe-in-opencode) beziehen sich ohne weitere Angabe auf den aktuellen Teststand. Eine Statusfrage ändert den Auftrag nicht.

**Auf dem iPhone:** Du kannst [Mitteilungen, Bildanzeige und Antwort](opencode-mobile.md) für den Setup-Chat separat prüfen. Ralph bleibt im öffentlichen Fork deaktiviert.

Nur bei gesondert aktiviertem Ralph in einem privaten Ziel: Unter `communication.notifications` in [project.config.json](../../project.config.json) wählst du Meldungen wie `decision` und `test`. Für offene Fragen, ausstehende Testfreigaben und geprüfte PRs mit Inhaber-Merge steuert `reminderMinutes` das Intervall (Standard 10 Minuten, 0 schaltet Erinnerungen aus). Vor einer Merge-Erinnerung gleicht Ralph den offenen PR erneut mit GitHub ab. Eine ausbleibende Meldung oder Antwort erteilt keine Freigabe. Prüfe offene Fragen direkt im Hauptchat.

## Lokal starten und Teststände verteilen

Bei einem lokalen Testzugang wechsle im Container zum angegebenen Checkout und führe die Startanleitung aus. Vergleiche die SHA mit der integrierten Revision auf `dev`. Ein fehlgeschlagener Start oder Nutzerweg hält den Auftrag offen. Bei fachlichen Fehlern prüft der Orchestrator den Fehlerbeleg. Der korrigierte Stand durchläuft die Abnahme erneut. [CI, Builds, Verteilung und Testbackend](setup-infrastructure.md) werden getrennt geprüft.

### Eigenen Testanbieter oder TestFlight anbinden

Für ein eigenes Testsystem oder einen eingerichteten iOS-Builddienst gib als `deployment` beispielsweise `{"environment":"test","target":"ios-intern","adapter":"/home/vscode/.local/bin/notizen-testflight"}` an. Stelle das ausführbare Programm außerhalb des Projekt-Checkouts bereit. Der Adapter spricht mit dem vorhandenen Dienst, der Build, Signierung, Upload und Zuordnung zur Testgruppe ausführen kann. Eine interne TestFlight-Gruppe kann ihren Build auch ohne öffentlichen Link erhalten. [TestFlight-Tester und Builds](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)

Der Adapter erhält bei Ticketlieferungen `lookup` oder `ensure` als Argument und einen JSON-Auftrag mit `repo`, `issue`, `sha`, `target` und `key` über die Standardeingabe. Gib genau ein JSON-Objekt mit `key`, `sha`, `target` und `status` auf der Standardausgabe zurück. Die Kombination aus Repository, Ticket, Commit und Ziel identifiziert eine Auslieferung auch nach Neustarts. Im Projektordner ist ein privater, von Git ignorierter Adapter direkt unter `.secrets/` zulässig.

**Setup auf `dev`:** `setup:check` ruft ausschließlich `lookup` auf. Die Eingabe enthält `purpose: "setup"` anstelle von `issue` und einen eigenen stabilen Schlüssel mit Präfix `ralph-setup-`. Suche den durch den Dev-Workflow erzeugten Stand anhand von Repo, Ziel und voller SHA. Übernimm den empfangenen Schlüssel in die Antwort. Ein fehlender oder fehlerhafter Stand bleibt offen; die Prüfung startet keinen zweiten Build.

| Status       | Aufgabe des Adapters                                                                                                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`    | Beim Nachschlagen existiert kein Auftrag zum Schlüssel. `ensure` übernimmt ihn auf der Gegenseite atomar.                                                                                                                                    |
| `processing` | Den laufenden Auftrag mit seiner Kennung in `receipt` zurückgeben.                                                                                                                                                                           |
| `available`  | Die Testumgebung ist nutzbar. Liefere `receipt` und eine HTTP(S)-Adresse ohne eingebettete Anmeldedaten in `testUrl` oder die Felder `build` und `testerGroup` für den zugänglichen Build.                                                   |
| `failed`     | Den fehlgeschlagenen Auftrag über `receipt` identifizieren. Für wiederholbare Fehler muss `ensure` denselben Auftrag wiederaufnehmen können. Ein fachlich fehlerhafter Build kann mit `retryable: false` zur Korrektur zurückgegeben werden. |

**Im Epic-Modus** erfordert `available` zusätzlich zu `receipt` eine eindeutige `build`-Kennung und genau einen Zugang: `testUrl` als HTTPS-Adresse ohne Anmeldedaten oder `localTest` als ausführbare Testanleitung mit höchstens 1200 Zeichen. Beispiel: `"build":"android-42","localTest":"Im internen Testkanal die Version 42 installieren und die Notizliste öffnen."` Ralph ordnet deine Freigabe intern dem passenden Build zu.

Bei aktiven erforderlichen `dev`-Zielen enthält der externe Auftrag zusätzlich `targets`. Gib die Liste unverändert zurück und liefere bei `available` in `evidence` je Ziel genau einen verfügbaren Beleg für dieselbe SHA. [Vollständiges Adapterbeispiel](setup-infrastructure.md#beispiel-für-den-privaten-adapter). Nach einer Unterbrechung zuerst beim Anbieter nachschlagen. Ein Upload allein belegt keinen Testerzugang. Ein Produktionsrelease braucht einen eigenen Auftrag.

## Betrieb und Wiederherstellung

Im privaten Projektverzeichnis liegen Konfiguration, SQLite-Journal und der Arbeitsstand der Orchestrator-Sitzung. GitHub führt Tickets, Beziehungen, PRs und Lieferhistorie. Der Dienst vergleicht nach Ausfällen seine gespeicherten Kennungen und Phasen mit GitHub, OpenCode und dem Testziel. Ein geschlossener Client beeinflusst die serverseitige Arbeit nicht. Für laufende Entwicklung müssen Rechner, Docker, Projektcontainer, OpenCode und die für den Arbeitsschritt benötigten externen Dienste erreichbar sein.

Verwende einen aktiven Projektcontainer pro Repository. Windows und Handy können parallel diese Instanz öffnen. Prüfe im Status Ticket, offene Frage und letzten Fehler. Bei verschobenem Checkout oder anderem Benutzer-Volume kläre zuerst den Ort der privaten Daten. Sichere den zusammengehörigen Zustand von Ralph und OpenCode. [Container-Persistenz](../standards/local-development.md#persistenter-zustand) · [Wiederanlauf](../../tools/ralph/README.md#neustart-und-wiederanlauf)

Die Implementierung wird in dieser Vorlage gepflegt. Der [Quellennachweis](../sources/ralph.md) ordnet die ursprüngliche Ralph-Idee und die verwendeten Schnittstellen ein.
