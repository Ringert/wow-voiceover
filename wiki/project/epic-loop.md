---
type: Playbook
title: Ralph-Epic-Modus einrichten
description: Den ersten Terminalstart vorbereiten, Merge und Testfreigabe getrennt wählen und einen Epic-PR nach dev begleiten.
tags: [ralph, github, signal, beta]
status: draft
scope: project
sources:
  - id: controller
    resource: ../../tools/ralph/epic-engine.mjs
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
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T14:38:07Z"
---

# Ralph: Epic → Review → Beta → Testfreigabe

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Starte im eigenen Projektterminal **`npm run setup`**. Nach erfolgreicher Übergabe gibst du die Entwicklung mit **`npm run ralph:run`** selbst frei. Der Befehl startet unmittelbar das vereinbarte Epic. Pro Epic gibt es einen PR nach `dev`, auch wenn `main` der Standardbranch ist.

## Zuständigkeiten

Der [Setup-Chat](project-initialization.md) richtet Zugänge, Signal, Design, Stack und Testweg mit dir ein. Du mergst den Einrichtungs-PR. Später koordiniert Ralph die Arbeit im Vordergrund und öffnet die Epic-PRs. OpenCode bearbeitet den Auftrag im Projektordner und prüft das Ergebnis. Fachrollen mergen nie. Nur im ausdrücklich gewählten automatischen Profil darf der [getrennte Controller](erste-einrichtung.md#getrennten-controller-einrichten) einen geprüften Epic-PR nach `dev` mergen. `main`, `staging` und Produktionsfreigaben bleiben beim Inhaber.

## Vorhandenen Ralph-Lauf in den Projektordner übernehmen

Prüft zuerst Status, Journal, Profil, Branch, PR und wartende Testfreigaben. Der Setup-Chat startet, stoppt oder reaktiviert keinen bestehenden Lauf. Auch bei einer Pause kein neues `arm`, keine Erststartprüfung und kein Umschreiben des Profils. Ein begonnenes Setup vor dem ersten Start lässt sich mit `npm run setup` fortsetzen.

Klassische Läufe und Journale im Home-Volume bleiben im bisherigen Worktree. `adopt-checkout` setzt ein projektlokales Journal mit `epicLifecycle` voraus. Nur dann ist nach dem Testbuild der [Wechsel in den Projektordner](../../tools/ralph/README.md#einen-bestehenden-lauf-einmalig-umstellen) mit der wartenden Beta und derselben Signal-Gruppe möglich. Bei fehlendem Journal zuerst den [Wiederanlauf](../../tools/ralph/README.md#neustart-und-wiederanlauf) prüfen.

## Einmal vorbereiten

1. Öffne den Linux-Dev-Container mit dem vorhandenen Home-Volume. Melde OpenCode über `/connect` an. Ralph verwendet Node 24 und benötigt keine Paketinstallation unter `tools/`. Für den Betrieb müssen Host und Container laufen.
2. Folge mit dem Chat der [Ersteinrichtung](erste-einrichtung.md): Projekt-App, Schutzregeln und bei Bedarf getrennter Controller. Kopple Signal über den privaten Dialog vor der [Bildwahl](../standards/grunddesign.md). Die Gruppe dient später der Kommunikation mit Ralph.
3. Vereinbare mit dem PO das erste testbare Produktziel. Ralph wählt offene, freie Top-Level-Epics mit `type:epic` nach nativen GitHub-Abhängigkeiten und [Priorität](ralph.md#tickets-und-prioritäten-steuern). Als Autor kommen Nutzer mit Schreibrecht und die Projekt-App infrage. Für die Übergabe braucht das Epic Titel, Beschreibung und einen offenen Milestone. Prüft Zuweisungen, verknüpfte Branches und PRs. Offene Voraussetzungen, `Draft`, `release:manual`, `execution:manual` oder `<!-- ralph:manual -->` als erste Textzeile schließen ein Epic aus. Ein Bereitschaftslabel ist dafür nicht nötig.

## Testweg wählen

Der Chat speichert die Entscheidungen in `.local/ralph/owner/repo/config.json` (privat, 600). `repo` muss zum kleingeschriebenen `origin` passen. Das erzeugte `app-profile.json` bleibt separat. Entscheide unabhängig, **wer mergt** und **ob Ralph nach dem Teststand wartet**.

**Empfehlung: Inhaber mergt, testet lokal und gibt den Build frei.** Git und `gh` verwenden im Dev Container ausschließlich die [Projekt-App über HTTPS](erste-einrichtung.md#1-repo-und-branches). Im Inhaberprofil darf sie auf Arbeitsbranches pushen. Die Schutzregeln sichern die Integration.

```json
{
  "signal": true,
  "epicPolicy": {
    "repo": "owner/repo",
    "git": "app",
    "merge": "owner",
    "feedback": "required",
    "builds": [],
    "releases": [],
    "deployments": []
  },
  "deployment": { "provider": "local" }
}
```

Ralph führt die [lokale Abnahme](ralph.md#lokale-abnahme-konfigurieren) in einem eigenen Checkout der integrierten `dev`-Revision aus. Signal nennt die Buildkennung `dev-` mit den ersten zwölf Zeichen der SHA, den Pfad und die Startanleitung. Der Prüfstand ist kein dauerhaft laufender Server.

**Beispiel: automatischer Merge nach `dev` und automatische Fortsetzung mit drei Testzielen.** Dafür braucht ihr den [getrennten Controller für Push und Merge](erste-einrichtung.md#arbeitsbranch-über-die-app-veröffentlichen) und den ausführbaren [externen Adapter](setup-infrastructure.md#beispiel-für-den-privaten-adapter). Der Epic-Chat veröffentlicht seinen Stand mit `node tools/ralph/push-branch.mjs`. Nur der Controller erhält Schreibrechte für Git.

```json
{
  "signal": true,
  "epicPolicy": {
    "repo": "owner/repo",
    "git": "app",
    "merge": "ralph",
    "feedback": "continue",
    "builds": ["android"],
    "releases": ["internal"],
    "deployments": ["backend"]
  },
  "deployment": {
    "environment": "test",
    "target": "dev-beta",
    "adapter": "/opt/example/test-adapter"
  }
}
```

Alle drei Listen sind Pflicht. `[]` wählt die jeweilige Kategorie ab. Verwende eindeutige Namen je Liste, beginnend mit Buchstabe oder Ziffer, höchstens 80 Zeichen, zusätzlich erlaubt sind `.`, `_` und `-`. `prod`, `production` und `live` sind ausgeschlossen. Drei leere Listen verlangen `local`; ab einem Ziel ist der Adapter erforderlich. Falls GitHub die Inhaberausnahme ausblendet, ergänzt der Chat in `epicPolicy` die [geprüfte Ruleset-Version](erste-einrichtung.md#branchschutz-einrichten) unter `ownerRules`.

**Altbestand:** Bestehende Epic-Profile ohne `epicPolicy` behalten den manuellen Ablauf und ihren Testweg. Nur bei älteren Installationen ohne erzeugtes App-Profil steht auch `epicFlow` in `config.json`:

```json
{
  "epicFlow": {
    "branch": "dev",
    "owner": "GITHUB-LOGIN",
    "ownerId": 7654321,
    "appId": 12345,
    "appLogin": "APP-SLUG[bot]",
    "appTokenCommand": "/workspaces/wow-voiceover/.secrets/ralph-github-app-token"
  }
}
```

Ohne App-Profil und ohne `epicFlow` gilt der [bisherige Ablauf auf `main`](ralph.md).

## Start im neuen Projekt

1. **Setup-Chat:** Nach dem Einrichtungs-PR und der [Prüfung der GitHub-Regeln](erste-einrichtung.md#4-prüfen-und-erst-danach-starten) den Status prüfen. Nur für den neuen Lauf mit `npm run ralph -- arm https://github.com/owner/repo --signal --setup` das Journal vorbereiten. `epicLifecycle.setupPending` sperrt den Start.
2. **Setup-Chat:** Die [Abschlussprüfung](project-initialization.md#wann-ralph-starten-kann) für das vereinbarte Epic ausführen. Beispiel ohne geplante Oberfläche: `npm run setup:check -- ready 17 --no-ui`. Mit Oberfläche anstelle von `--no-ui` die volle geprüfte Entwurfs-SHA und alle App-Kürzel angeben. Erwartet sind die integrierte SHA, `nextEpic: 17` und `start: npm run ralph:run`. Die gespeicherte Übergabe enthält `setupReady.start: "terminal"`. Ralph bleibt aus; die Gruppenprüfung braucht keinen Signal-Befehl.
3. **Du:** Wenn die Arbeit beginnen soll, führe `npm run ralph:run` selbst im Projektterminal aus und lass es offen. Ralph prüft Profil, Zugänge, Branchschutz, sauberen `dev`-Stand, Signal-Zuordnung und Epic-Auswahl erneut. Eine geänderte Übergabe klärst du mit `npm run setup`. Sichere lokale Änderungen und prüfe die Zugehörigkeit eines vorhandenen Arbeitsbranches. Keine zweite Instanz starten.

## Steuerung und Freigaben

Ralph öffnet vom Feature-Branch einen gemeinsamen PR für das Epic nach `dev`. Kein Direktpush und kein Story-Linker für Story-PRs nach `main`. Das unabhängige Review gilt für den aktuellen Head. Sammle Änderungswünsche in GitHub und sende **Request changes**. Nach Änderungen wird der neue Head erneut geprüft.

- **`merge: "owner"`:** Ralph meldet den geprüften PR per Signal und wartet. Nur der konfigurierte Inhaber mergt in GitHub. Eine zusätzlich vorgeschriebene Freigabe bleibt erforderlich.
- **`merge: "ralph"`:** Der Controller verlangt ein `APPROVED` des getrennten Review-Bots für genau diesen Head. Die Projekt-App setzt den Status `ralph/epic-review`. Sobald der laufende Ralph-Prozess den Merge freigibt, prüft der Controller Branchschutz, Dateiliste und Epic erneut. Ändert sich eine wirksame Schutzregel, etwa die Signaturpflicht, braucht es einen neuen Prüflauf. Unmittelbar vor dem Merge liest er den PR, den App-Status, alle Pflichtchecks und die Reviews noch einmal von GitHub. Eine zurückgezogene Freigabe, offene Einwände, ungeklärte Threads oder ein übersprungener Pflichtcheck sperren den Merge auch bei gleicher SHA. Nur den geprüften Head darf die App über GitHub nach `dev` mergen. Änderungen etwa an `.github/`, `.devcontainer/`, `.opencode/` oder `tools/ralph/` brauchen separate Pflege. [Prüfungen im Controller](../../tools/ralph/epic-merge.mjs)

Nach dem Merge meldet Ralph über Signal Buildkennung, Revision und Testzugang. Die zweite Entscheidung gilt für beide Merge-Wege:

- **`feedback: "required"`:** Teste die gemeldete Version. Für Build `42` etwa `Ralph, Feedback 42: Der Export schließt die App.` senden, weitere Punkte ebenso, dann `Ralph, Feedback fertig 42`. Ralph gleicht die Runde mit dem Backlog ab. Ein gebündeltes Folgeepic hat Vorrang. Nach einer Korrektur verwende die neue Buildkennung. `Ralph, OK 42` gibt nur die wartende Beta 42 ohne unbearbeitetes Feedback frei. Statusabfrage, Neustart und `resume` heben die Testsperre nicht auf.
- **`feedback: "continue"`:** Ralph prüft nach erfolgreicher lokaler Abnahme und Verfügbarkeit aller gewählten Testziele derselben Merge-SHA das nächste freie Epic. Es braucht kein OK per Signal. Offene Fragen und wartende Testfreigaben bleiben verbindlich.

Vor dem Schließen liest Ralph das Epic in beiden Profilen erneut. Bei neuer Sperre, geänderter Zuordnung, offenen Abhängigkeiten oder fehlender Auskunft dazu bleibt das Epic offen. Prüfe die Blockade am Ticket. Eine erfolgreiche Auslieferung allein hebt sie nicht auf.

## Automatische Abnahme und Korrekturen

Bei `feedback: "continue"` enthält der integrierte Test in `ralph.acceptance.json` die Akzeptanzkriterien des Epics. Führe die davon abgedeckten offenen Storys unter `stories` als Zahlenliste auf, etwa `"stories": [12, 14]`. Das Review prüft die Zuordnung. Ohne offene Storys darf die Liste entfallen. Der [Abschluss](../../tools/ralph/epic-completion.mjs) gleicht die nativen Unteraufgaben im eigenen Repo ab. Fehlen Kriterien, ist eine Aufgabe manuell, gesperrt oder extern blockiert, bleibt das Epic offen. Erst nach erfolgreichem Test und allen Zielnachweisen schließt Ralph die belegten Storys in Abhängigkeitsreihenfolge und dann das Epic. Der eigene GitHub-Beleg enthält PR, Commit und Build. Für GitHub Actions verlinkt eine Zielquittung der Form `run-853-attempt-2` den zugehörigen Lauf und Versuch. Private Testanleitungen bleiben außerhalb von GitHub.

Bleibt ein Teststand unvollständig, prüft Ralph dieselbe Revision erneut. Ein dauerhaft fehlgeschlagener Test, widersprüchliche Belege, wiederholte Ausfälle oder eine Stunde ohne verfügbaren Teststand führen zur [Diagnose im Projektchat](../../tools/ralph/epic-diagnosis.mjs). Die reguläre Auswahl pausiert. Der Chat prüft den letzten Auftrag, statt Auslieferungen erneut anzustoßen. Lässt sich eine externe Ursache beheben, meldet er die gezielte Wiederholung für dieselbe SHA. Ist deine Hilfe nötig, erhältst du den konkreten Handgriff über Signal. Kläre ihn im bestehenden Ralph-Chat. Eine erneut fehlgeschlagene Wiederholung wartet dort auf Klärung.

Bei reproduzierbar fehlerhaftem Code verwendet der Chat ein einziges verknüpftes Fix-Epic mit Test und Korrekturziel. Die eigene Zeile `<!-- ralph-fix:17:VOLLSTÄNDIGE-MERGE-SHA -->` im Fix-Ticket verweist auf das offene Epic #17 und dessen fehlerhafte Revision. Ralph prüft diese Zuordnung und zieht das Fix-Epic vor. Dafür gilt wieder der vollständige PR- und Review-Weg. Nach dem Merge müssen alle Tests samt den ursprünglichen Kriterien und Storys auf dem neuen gemeinsamen Stand bestehen. Ralph prüft den Bezug zur ursprünglichen SHA, bevor er beide Epics abschließt. Eine weitere fehlerhafte Korrektur erfordert Klärung im Projektchat.

## Den ersten Produktweg prüfen

Vergleiche das übernommene Epic mit dem vereinbarten Nutzerziel. Prüfe im PR den Head, das unabhängige Review und die vorgesehenen Check-Quellen. Vergleiche nach dem Merge die gemeldete Revision mit dem Teststand. Öffne den genannten Zugang und teste die Akzeptanzkriterien. Ein laufender Upload belegt noch keinen Testerzugang.
