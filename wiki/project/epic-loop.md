---
type: Playbook
title: Ralph-Epic-Modus einrichten
description: Den ersten Terminalstart vorbereiten, Merge und Testfreigabe getrennt wählen und einen Epic-PR nach dev begleiten.
tags: [ralph, github, opencode, beta]
status: draft
scope: project
sources:
  - id: engine
    resource: ../../tools/ralph/epic-engine.mjs
  - id: closed-pr
    resource: ../../tools/ralph/closed-pr.mjs
  - id: branches
    resource: ../../tools/ralph/epic-branch.mjs
  - id: git
    resource: ../../tools/ralph/epic-github.mjs
  - id: queue
    resource: ../../tools/ralph/github.mjs
  - id: setup
    resource: ../../tools/setup/check.mjs
  - id: delivery
    resource: ../../tools/ralph/delivery.mjs
  - id: policy
    resource: ../../tools/ralph/epic-policy.mjs
  - id: merge
    resource: ../../tools/ralph/epic-merge.mjs
  - id: foreground
    resource: ../../tools/ralph/foreground.mjs
  - id: settings
    resource: ../../tools/ralph/settings.mjs
  - id: chat
    resource: ../../tools/communication/chat.mjs
  - id: feedback
    resource: ../../tools/ralph/epic-state.mjs
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-31T02:13:44Z"
---

# Ralph: Epic → Review → Beta → Testfreigabe

Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.

Starte im Projektterminal **`npm run setup`**. Nach der geprüften Erstübergabe startest du **`npm run ralph`** selbst. Für jeden Versuch, ein Epic oder einen eigenständigen Bug umzusetzen, öffnet Ralph einen PR nach `dev`, auch wenn `main` der Standardbranch ist. Ein [Neuanfang](#gespeicherten-lauf-prüfen) bekommt einen eigenen Branch und PR. Ohne freie Arbeit wartet Ralph.

## Zuständigkeiten

Der [Setup-Chat](project-initialization.md) richtet Zugänge, Stack, Gestaltung und Testweg mit dir ein. Du mergst den Einrichtungs-PR. Später öffnet Ralph die Produkt-PRs. Der Orchestrator koordiniert Umsetzung und unabhängiges Review im dauerhaften Projektchat. Je nach Profil mergst du oder Ralph nach `dev`. `main`, `staging` und Produktionsfreigaben bleiben beim Inhaber.

## Gespeicherten Lauf prüfen

Prüft Status, Journal, Profil, Branch, PR und wartende Testfreigaben. Der Setup-Chat startet, stoppt oder reaktiviert keinen bestehenden Lauf. Für [Änderungen während der Entwicklung](project-initialization.md#laufendes-projekt-ändern) gelten `apply` und die gezielten Sperren. Kein erneutes `arm` oder `ready` nach dem Erststart.

Bei fehlendem Journal zuerst den [Wiederanlauf](../../tools/ralph/README.md#neustart-und-wiederanlauf) prüfen. Ralph ordnet eine eindeutige Folge von Versuchen über den jeweiligen Vorgänger-PR zu. Ist der letzte PR zum offenen Auftrag ohne Merge geschlossen, bleibt seine Zuordnung samt Head im Zustand `closed-pr` erhalten. Der rekonstruierte Lauf bleibt pausiert. Ein früherer lokaler Verzicht lässt sich aus GitHub allein nicht ableiten.

Bei `closed-pr` ist der bisherige Versuch beendet. Der Hauptchat klärt [Neuanfang oder Verzicht](../../tools/ralph/README.md#pr-ohne-merge-geschlossen) anhand der jüngsten Vorgaben. Eine Neuimplementierung behält den Auftrag und beginnt auf einem frischen Branch vom aktuellen `origin/dev`. Ein Verzicht auf das ganze Ticket sperrt diese Ticketrunde in der Auswahl. Beides zählt weder als Lieferung noch als Freigabe für abhängige Tickets.

## Einmal vorbereiten

1. Öffne den Linux-Dev-Container mit dem vorhandenen Home-Volume. Melde OpenCode über `/connect` an. Ralph verwendet Node 24 und benötigt keine Paketinstallation unter `tools/`. Für den Betrieb müssen Host und Container laufen.
2. Folge der [Ersteinrichtung](erste-einrichtung.md) für Projekt-App und Branchschutz. Kläre die [OpenCode-Kommunikation](ralph.md#rückfragen-und-feedback).
3. Prüfe mit dem PO vorhandene freie Top-Level-Tickets mit `type:epic` oder `type:bug` nach [Priorität](ralph.md#tickets-und-prioritäten-steuern). Als Autor kommen Nutzer mit Schreibrecht und die Projekt-App infrage. Für die Übergabe eines ausgewählten Tickets prüfe Titel und Beschreibung. Ein Epic braucht einen offenen Milestone. Ein eigenständiger Bug darf auch ohne Milestone starten, hat weder Parent noch Unteraufgaben und beschreibt Ist und Soll. Prüfe Sperren, Zuweisungen, verknüpfte Branches und PRs. Offene Voraussetzungen, `Draft`, `release:manual`, `execution:manual` oder `<!-- ralph:manual -->` als erste Textzeile schließen Arbeit aus.

## Testweg wählen

[project.config.json](../../project.config.json) enthält die versionierten Entscheidungen. Beispiel für den Abschnitt `ralph`:

```json
{ "merge": "owner", "feedback": "required" }
```

Wähle Merge und Testfreigabe unabhängig. Der [Profilabgleich](../../tools/ralph/settings.mjs) leitet die Pflichtziele aus `automation` ab: nur `active`, `required: true`, Branch `dev` und Kategorie `builds`, `releases` oder `deployments`. CI bleibt getrennt. Ohne solche Ziele genügt die [lokale Abnahme](ralph.md#lokale-abnahme-konfigurieren) mit `ralph.acceptance.json`. Sie bleibt auch mit externen Zielen Pflicht.

Für externe Pflichtziele hinterlege den [Testadapter](setup-infrastructure.md#beispiel-für-den-privaten-adapter) privat unter `deployment` oder wähle mit `ralph.adapter` einen Eintrag unter `adapters` im [lokalen Profil](ralph.md#privates-profil). Verwende beim Wechsel einen neuen Namen und erhalte die laufende Zuordnung. Prüfe je Ziel die integrierte SHA und den nutzbaren Zugang.

## Start im neuen Projekt

1. **Setup-Chat:** Nach dem Einrichtungs-PR und der [Prüfung des App-Zugangs](erste-einrichtung.md#4-prüfen-und-erst-danach-starten) nur für einen neuen Lauf mit `npm run ralph -- arm https://github.com/OWNER/REPO --setup` das Journal mit Startsperre vorbereiten.
2. **Setup-Chat:** Die [Abschlussprüfung](project-initialization.md#wann-ralph-starten-kann) im sauberen integrierten `dev` ausführen. Beispiel ohne Oberfläche: `npm run setup:check -- ready --no-ui`. Mit Oberfläche: `npm run setup:check -- ready 17 <Entwurfs-SHA> kalender`. Die Nummer ist optional und prüft die erwartete Auswahl. Ohne freies Ticket ist `backlog: waiting` zulässig.
3. **Du:** Führe `npm run ralph` selbst im Projektterminal aus und lass es offen. Prüfe bei Abweichungen die Übergabe mit `npm run setup`. Sichere lokale Änderungen und prüfe die Zugehörigkeit eines vorhandenen Arbeitsbranches. Keine zweite Instanz starten.

## Steuerung und Freigaben

Ralph öffnet vom Feature-Branch einen PR je Umsetzungsversuch eines Epics oder eigenständigen Bugs nach `dev`. Kein Direktpush und kein Story-Linker für Story-PRs nach `main`. Das unabhängige Review gilt für den aktuellen Head. Sammle Änderungswünsche in GitHub und sende **Request changes**. Nach Änderungen wird der neue Head erneut geprüft.

- **`merge: "owner"`:** Ralph meldet den geprüften PR im Hauptchat und wartet auf deinen Merge in GitHub. Bei einem abweichenden Head ist vor der Lieferung das unabhängige Review dieses Stands nötig.
- **`merge: "ralph"`:** Der Orchestrator meldet Ralph die vom `code_reviewer` freigegebene Revision mit `progress --review <PR>:<SHA>`. Ralph liest den PR und neue Rückmeldungen vor dem [Merge](../../tools/ralph/epic-merge.mjs) erneut und übergibt die geprüfte SHA an GitHub. Ein neuer Push braucht ein neues Review. GitHub setzt die [Branchregeln](erste-einrichtung.md#branchschutz-einrichten) durch. Nach einer unterbrochenen Anfrage gleicht Ralph zuerst den PR und die Integration auf `dev` ab.

Nach dem Merge meldet Ralph den Testzugang in OpenCode. Für beide Merge-Wege gilt:

- **`feedback: "required"`:** Schreib im Ralph-Hauptchat, was dir auffällt. Deine Freigabe zur Weiterarbeit beendet die Runde.
- **`feedback: "continue"`:** Nach erfolgreicher lokaler Abnahme und Verfügbarkeit aller Pflichtziele derselben Merge-SHA prüft Ralph den nächsten freien Auftrag. Offene Fragen und frühere wartende Testfreigaben bleiben verbindlich.

Vor dem Schließen liest Ralph das Epic in beiden Profilen erneut. Bei neuer Sperre, geänderter Zuordnung, offenen Abhängigkeiten oder fehlender Auskunft dazu bleibt das Epic offen. Prüfe die Blockade am Ticket. Eine erfolgreiche Auslieferung allein hebt sie nicht auf.

### Feedback und Freigabe in OpenCode

Schreib zum Beispiel „Beim Speichern schließt sich die App.“ und später „Das passiert nur auf dem Handy.“ Ralph sammelt die Punkte zum neuesten `dev`-Build. Meinst du eine andere Version, sag das einfach dazu. Eine Antwort auf eine frühere Testmeldung gibt den aktuellen Stand nicht frei.

„Ich habe mir alles angesehen, du kannst mit dem nächsten Epic weitermachen“ reicht als Freigabe. Du kannst sie mit Feedback verbinden oder direkt nach dem Merge schicken. Läuft der Build noch, merkt sich Ralph deine Entscheidung für diese Revision. Er wartet auf den Testzugang und die vereinbarten Prüfungen. „Warte noch, ich teste weiter“ nimmt eine vorgemerkte Freigabe zurück. Eine Statusfrage, eine reine Merge-Meldung und ein Neustart erteilen keine Freigabe.

Ralph gleicht offene Punkte mit vorhandenen Tickets ab. Ein nötiges Korrektur-Epic hat Vorrang. Bei einer offenen Sachfrage reicht deine Antwort; eine schon erteilte Freigabe bleibt erhalten. Der nächste Build bekommt eine eigene Runde. Du kannst auch direkt um die Korrektur bitten, während die übrige Entwicklung noch wartet.

## Automatische Abnahme und Korrekturen

Bei `feedback: "continue"` enthält der integrierte Test in `ralph.acceptance.json` die Akzeptanzkriterien des Epics. Führe die davon abgedeckten offenen Storys unter `stories` als Zahlenliste auf, etwa `"stories": [12, 14]`. Das Review prüft die Zuordnung. Ohne offene Storys darf die Liste entfallen. Der [Abschluss](../../tools/ralph/epic-completion.mjs) gleicht die nativen Unteraufgaben im eigenen Repo ab. Fehlen Kriterien, ist eine Aufgabe manuell, gesperrt oder extern blockiert, bleibt das Epic offen. Erst nach erfolgreichem Test und allen Zielnachweisen schließt Ralph die belegten Storys in Abhängigkeitsreihenfolge und dann das Epic. Der eigene GitHub-Beleg enthält PR, Commit und Build. Für GitHub Actions verlinkt eine Zielquittung der Form `run-853-attempt-2` den zugehörigen Lauf und Versuch. Private Testanleitungen bleiben außerhalb von GitHub.

Bleibt ein Teststand unvollständig, prüft Ralph dieselbe Revision erneut. Ein dauerhaft fehlgeschlagener Test, widersprüchliche Belege, wiederholte Ausfälle oder eine Stunde ohne verfügbaren Teststand führen zur [Diagnose im Projektchat](../../tools/ralph/epic-diagnosis.mjs). Die reguläre Auswahl pausiert. Der Chat prüft den letzten Auftrag, statt Auslieferungen erneut anzustoßen. Lässt sich eine externe Ursache beheben, meldet er die gezielte Wiederholung für dieselbe SHA. Ist deine Hilfe nötig, erhältst du den konkreten Handgriff im Ralph-Hauptchat. Kläre ihn im bestehenden Ralph-Chat. Eine erneut fehlgeschlagene Wiederholung wartet dort auf Klärung.

Bei reproduzierbar fehlerhaftem Code verwendet der Chat ein einziges verknüpftes Fix-Epic mit Test und Korrekturziel. Die eigene Zeile `<!-- ralph-fix:17:VOLLSTÄNDIGE-MERGE-SHA -->` im Fix-Ticket verweist auf das offene Epic #17 und dessen fehlerhafte Revision. Ralph prüft diese Zuordnung und zieht das Fix-Epic vor. Dafür gilt wieder der vollständige PR- und Review-Weg. Nach dem Merge müssen alle Tests samt den ursprünglichen Kriterien und Storys auf dem neuen gemeinsamen Stand bestehen. Ralph prüft den Bezug zur ursprünglichen SHA, bevor er beide Epics abschließt. Eine weitere fehlerhafte Korrektur erfordert Klärung im Projektchat.

## Den ersten Produktweg prüfen

Vergleiche das übernommene Epic mit dem vereinbarten Nutzerziel. Prüfe im PR den Head, das unabhängige Review und die vorgesehenen Check-Quellen. Vergleiche nach dem Merge die gemeldete Revision mit dem Teststand. Öffne den genannten Zugang und teste die Akzeptanzkriterien. Ein laufender Upload belegt noch keinen Testerzugang.
