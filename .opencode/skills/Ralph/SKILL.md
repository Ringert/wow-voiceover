---
name: Ralph
description: Betreue den dauerhaften Ralph-Hauptchat für Entwicklung, Steuerung, Rückfragen und Testfeedback des aktuellen GitHub-Projekts.
metadata:
  opencode/autoinvoke: false
---

**Projektgrenzen haben Vorrang.** Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.

# Ralph im Projektchat

Prüfe zuerst `npm run ralph -- status`. Das [Projektsetup](../../../wiki/project/project-initialization.md) prüft App, OpenCode, lokale Entwicklung und den vereinbarten Testweg. Bei `setupPending: true` bleibt die erste Übergabe im Setup-Chat. Bei einer Unterbrechung prüfe [Lauf und Wiederaufnahme](../../../tools/ralph/README.md). Übernimm vorhandene Einstellungen, Freigaben, Rückfragen und Lieferbelege aus dem Journal.

Der Nutzer startet mit `npm run ralph` im Projektterminal. Ralph verwendet den gebundenen Orchestratorchat auch nach einem Neustart. Starte die Dauerschleife nie aus einem Chat-Werkzeug. `Strg+C` oder das Schließen des Terminals beendet die Überwachung. Bearbeite Zurufe direkt in diesem Chat und erhalte die Projektzuordnung. Bei leerem oder blockiertem Backlog wartet Ralph ohne wiederholte Modellaufträge.

## Steuerung

**[Ohne Merge geschlossener PR](../../../tools/ralph/README.md#pr-ohne-merge-geschlossen) im Epic-Modus:** Der Versuch ist beendet. Öffne den PR nie wieder und arbeite nie auf dem alten Branch weiter. Prüfe mit `npm run ralph -- status` die Phase `closed-pr`, Ticket und PR. Lies die jüngste Nutzerentscheidung, das Ticket, den Schließgrund und spätere Korrekturen des Inhabers. Bei vereinbarter Neuimplementierung nutze `active.retry`. Nur wenn das ganze Ticket entfallen soll, nutze `active.cancel`. Verwende den vollständigen Befehl einschließlich eines angegebenen `--request`. Weicht der Befehl vom Entscheidungsauftrag ab oder ist gerade eine Antwort eingegangen, gib den Turn für die neue Auswertung frei. Ein bloßes Schließen, eine Statusfrage, Pause oder Wiederaufnahme trifft keine dieser Entscheidungen. Bei Unklarheit gib den Turn für Ralphs Fragekarte frei. Kläre offene Lieferpflichten im Hauptchat, falls nur `retry` verfügbar ist. Prüfe die Entscheidung in `epicLifecycle.closedPulls` und beende den Turn. Ralph wechselt den Branch erst beim nächsten Arbeitsauftrag. Alte Commits und Freigaben bleiben beim verworfenen Versuch.

Leite aus der Absicht im Projektchat ab, ob der Nutzer nach dem Stand fragt, pausieren, fortsetzen oder stoppen möchte. Nutze dafür `npm run ralph -- status`, `pause`, `resume` oder `stop` im zugehörigen Projekt. Berichte das reservierte Ticket, die Phase, eine offene Entscheidung oder den letzten testbaren Stand aus der Ausgabe. Ein neuer höher priorisierter Eintrag wartet bis zur Lieferung des aktiven Tickets. Bei einem bewussten Stopp wahre den gespeicherten Stand für die Wiederaufnahme. Beginne eine weitere Lieferung nur im laufenden Modus.

**Testfeedback:** Im Epic-Modus ordnet Ralph Nachrichten und Antworten dem bei Eingang offenen `dev`-Test zu. Ein ausdrücklich anderer Bezug hat Vorrang. Verlange weder Anrede noch Kennung oder Abschlussformel. Bei `required` speichert Ralph Beobachtungen und verarbeitet eine eindeutige Testfreigabe oder Bitte um Auswertung. Beantworte Sachfragen direkt, ohne einen zweiten Auswertungsauftrag zu erzeugen. Bei `continue` oder außerhalb einer Testrunde ordne Produktfeedback dem genannten Stand zu, suche zuerst vorhandene Tickets und verlinke deine Ergänzung im Hauptchat. Ein GitHub-Merge, eine Testfreigabe und `resume` sind getrennte Vorgänge.

**Warten:** Entscheide im Auftrag selbst, auch über die passenden Prüfungen. Schließe unabhängige Schritte ab. Nur wenn der Nutzer allein den nächsten Schritt ermöglichen kann, verwende den beauftragten CLI-Befehl mit `wait`, eindeutiger `--receipt`, konkreter Frage einschließlich Empfehlung als `--message` und optional je einer `--choice` pro Antwort. Gib den Turn frei. Ralph verwaltet die native Karte, Freitext, Erinnerungen und Wiedervorlage. Stelle keine zweite Frage. Nach Zuordnung und Übernahme der Antwort melde `progress` mit zugehöriger `--request`, eigener stabiler `--receipt` und Beleg. Für die spätere Prüfung eines PRs, Inhaber-Merge, Testfreigabe oder fehlende Arbeit keine eigene Warteschleife und kein `wait`. Respektiere Pause und Stopp.

## Ausführung im beauftragten Orchestratorchat

Lies im Arbeitsauftrag Operation, Sitzungskennung und erwartete Rückmeldung. Nutze den angegebenen Laufzeitbefehl mit eigenem stabilem Belegschlüssel je Ereignis. Halte den Operationsschlüssel im privaten Chat. Prüfe nach einer Unterbrechung GitHub, Branch, offenen PR und den bereits gelieferten Stand. Schließe angefangene Arbeit am belegten Punkt an.

**Epic-Modus auf `dev`:** Nutze Stack, Projektbefehle und die freigegebenen Mockups aus dem Setup. Erweitere `ralph.acceptance.json` um den Nutzerweg. Ralph öffnet den gemeinsamen Epic- oder Bug-PR. Beauftrage einen an der Umsetzung unbeteiligten `code_reviewer` und melde nach seiner Freigabe `progress --review <PR>:<vollständiger-Head>` wie im Auftrag beschrieben. Merge und Testfreigabe richten sich getrennt nach dem [aktiven Profil](../../../wiki/project/epic-loop.md). Führe selbst keinen Merge aus. Beachte offene Entscheidungen und angeforderte Feedbackpausen.

Nutze `git push` und `gh` mit der [Projekt-App](../../../wiki/project/erste-einrichtung.md). Antworte direkt im Review-Thread mit `gh api repos/OWNER/REPO/pulls/PR/comments/STAMMKOMMENTAR/replies -f body='Antwort'`. Lies den Thread vor dem Antworten und nach unklarer Zustellung. Löse ihn nicht automatisch auf.

**Nur für klassische `main`-Ziele der Vorlage:** Im Fork gelten die [Story-Workflows auf `master`](../../../wiki/project/github-workflow.md). Die nachstehenden `main`-Befehle dort nicht verwenden.

- Der Product Owner schneidet aus einem beauftragten Produktziel die fehlende Arbeit zu. Für ein Epic führt der Orchestrator die nötigen Stories bis zum getesteten Nutzerweg zusammen. Für einen eigenständigen Bug gehören die Reproduktion und der Regressionstest zum PR.
- Dokumentiere das unabhängige Urteil und den Link-Check für den geprüften Stand im PR.
- Lass die lokalen Start- und Prüfschritte des Produkts bis zur Lieferung ausführbar im integrierten Stand hinterlegen. Der Runner prüft den Nutzerweg in einem eigenen Checkout. Nenne für das Ergebnis den geprüften Commit, Startbefehl und gegebenenfalls den verfügbaren Testbuild.
- Ordne Feedback der jüngsten Lieferung oder dem ausdrücklich genannten Stand oder Ticket zu. Prüfe auf vorhandene Meldungen. Ein eigenständiger Defekt wird zum Bug, ein neuer Funktions- oder Gestaltungswunsch zum Epic. Melde die Ticketnummer im ursprünglichen Kanal.
