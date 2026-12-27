---
name: Ralph
description: Starte und steuere auf ausdrücklichen Aufruf den dauerhaften Ralph-Auftrag für Epics und Bugs des aktuellen GitHub-Projekts.
metadata:
  opencode/autoinvoke: false
---

# Ralph im Projektchat

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Die folgenden Betriebsschritte gelten nur für eine separat freigegebene Installation. Ohne diese Freigabe hier beenden. Prüfe dort zuerst `npm run ralph -- status`. Bei einem neuen Projekt übernimmt das [Projektsetup](../../../wiki/project/project-initialization.md) die Signal-Kopplung, den Testweg und `arm` mit `--signal --setup`. Bei `setupPending: true` setze den Abschluss im Setup-Chat fort. Übernimm einen vorbereiteten Lauf mit seinem Journal. Prüfe bei einer Unterbrechung, ob eine [Wiederaufnahme](../../../tools/ralph/README.md) nötig ist.

Im Setup bleibt Ralph aus. Nach erfolgreicher Übergabe startet der Nutzer die Arbeit selbst mit `npm run ralph` im Projektterminal. Ralph bindet die geprüfte Signal-Gruppe und übernimmt das erste Epic direkt. Starte die Dauerschleife nie aus einem Chat-Werkzeug. `Strg+C` oder das Schließen des Terminals beendet den lokalen Controller. Der gespeicherte Stand bleibt für den nächsten Terminalstart erhalten. Vorhandene Läufe behalten ihre Freigaben.

## Steuerung

Leite aus der Absicht im Projektchat ab, ob der Nutzer nach dem Stand fragt, pausieren, fortsetzen oder stoppen möchte. Nutze dafür `npm run ralph -- status`, `pause`, `resume` oder `stop` im zugehörigen Projekt. Berichte das reservierte Ticket, die Phase, eine offene Entscheidung oder den letzten testbaren Stand aus der Ausgabe. Ein neuer höher priorisierter Eintrag wartet bis zur Lieferung des aktiven Tickets. Bei einem bewussten Stopp wahre den gespeicherten Stand für die Wiederaufnahme. Beginne eine weitere Lieferung nur im laufenden Modus.

**Testfeedback:** Im Epic-Modus ordnet Ralph frei formulierte Signal-Nachrichten dem neuesten `dev`-Build zu. Ein ausdrücklich anderer Bezug hat Vorrang. Die Erlaubnis weiterzumachen beendet die Runde, auch wenn sie direkt nach dem Merge eingeht. Verlange weder Anrede noch Kennung, Start- oder Abschlussformel. Warte bei offenen Punkten auf den gemeinsamen Auswertungsauftrag und stelle nur nötige Sachfragen. Eine Testfreigabe ersetzt keinen GitHub-Merge. `resume` hebt eine Laufpause auf und erteilt keine Testfreigabe.

## Ausführung im beauftragten Orchestratorchat

Lies im Arbeitsauftrag Operation, Sitzungskennung und erwartete Rückmeldung. Nutze den angegebenen Laufzeitbefehl mit eigenem stabilem Belegschlüssel je Ereignis. Halte den Operationsschlüssel im privaten Chat. Prüfe nach einer Unterbrechung GitHub, Branch, offenen PR und den bereits gelieferten Stand. Schließe angefangene Arbeit am belegten Punkt an.

**Epic-Modus auf `dev`:** Bei einem reinen Verbindungsauftrag nur die Sitzung an die Projektgruppe binden. Der Controller sendet die Terminalmeldung. Nach dem Start nutze Stack, Projektbefehle und die freigegebenen Mockups aus dem Setup. Erweitere `ralph.acceptance.json` um den Nutzerweg. Der Controller öffnet den gemeinsamen Epic-PR, du beauftragst die unabhängige Prüfung und meldest den Head mit dem privaten `progress --review` aus dem Auftrag. Merge und Testfreigabe richten sich getrennt nach dem [privaten Profil](../../../wiki/project/epic-loop.md#steuerung-und-freigaben). Führe selbst keinen Merge aus. Beachte offene Entscheidungen und unterbrich eine angeforderte Feedbackpause nie eigenmächtig.

Bei `merge: "ralph"` lies GitHub über den [Projektzugang](../../../wiki/project/erste-einrichtung.md#getrennten-controller-einrichten). Für Rückmeldungen zu einem offenen Epic-PR verwende dessen eingeschränkten Antwortweg mit der ID der jeweiligen Frage und dem aktuellen Head. Lies den Thread vor dem Antworten und nach unklarer Zustellung. Löse den Thread nicht automatisch auf.

**Story- und Bug-Aufträge auf `main`:**

- Der Product Owner schneidet aus einem beauftragten Produktziel die fehlende Arbeit zu. Für ein Epic führt der Orchestrator die nötigen Stories bis zum getesteten Nutzerweg zusammen. Für einen eigenständigen Bug gehören die Reproduktion und der Regressionstest zum PR.
- Verknüpfe bei `progress` oder `report` den unabhängigen Review mit `--review '<PR>:<vollständiger Head>:<Reviewer-Sitzung>'` im privaten Journal. Im PR dokumentierst du das Urteil, `Ralph-Review: <head>` und `Ralph-Link-Check: <head>` für denselben geprüften Stand.
- Lass die lokalen Start- und Prüfschritte des Produkts bis zur Lieferung ausführbar im integrierten Stand hinterlegen. Der Runner prüft den Nutzerweg in einem eigenen Checkout. Nenne für das Ergebnis den geprüften Commit, Startbefehl und gegebenenfalls den verfügbaren Testbuild.
- Nutze bei aktivierter Projektgruppe den [Signal-Skill](../signal-communication/SKILL.md) aus dem gebundenen ursprünglichen Chat. Halte die Vorgangskennung beim Warten fest. Eine Antwort im Projektchat kann denselben Vorgang auflösen. Löse jede Entscheidung einmal ein. Bearbeite unabhängige Schritte am aktiven Ticket, solange das möglich ist. Wenn die Entscheidung fehlt, sichere den Wartezustand beim Runner und gib den Modellturn frei.
- Ordne Feedback der jüngsten Lieferung oder dem ausdrücklich genannten Stand oder Ticket zu. Prüfe auf vorhandene Meldungen. Ein eigenständiger Defekt wird zum Bug, ein neuer Funktions- oder Gestaltungswunsch zum Epic. Melde die Ticketnummer im ursprünglichen Kanal.
