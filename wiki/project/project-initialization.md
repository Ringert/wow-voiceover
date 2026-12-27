---
type: Playbook
title: Projekt interaktiv einrichten
description: Vom Nutzerziel über die Bildauswahl und den startbaren Dev-Stand zur Übergabe des ersten Produkt-Epics an Ralph.
tags: [einrichtung, opencode, design, signal, ralph, deployment]
status: stable
scope: project
sources:
  - id: starter
    resource: ../../tools/setup/initialize-project.mjs
  - id: history
    resource: ../../tools/setup/project-history.mjs
  - id: notes
    resource: ../../tools/setup/notes.mjs
  - id: policy
    resource: ../../tools/ralph/epic-policy.mjs
  - id: agent
    resource: ../../.opencode/agents/project_setup.md
  - id: design
    resource: ../standards/grunddesign.md
  - id: session
    resource: ../../tools/setup/design-session.mjs
  - id: checks
    resource: ../../tools/setup/check.mjs
  - id: controller
    resource: epic-loop.md
  - id: delivery
    resource: ../../tools/ralph/delivery.mjs
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T16:59:01Z"
---

# Projekt interaktiv einrichten

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Im eigenen Projekt genügt `npm run setup`. Der Chat richtet den vereinbarten Stack ein, führt dich durch die Bildwahl, sichert die editierbaren Entwürfe und testet die gewählten Wege. Dafür legt er keine Tickets an. **Ralph bleibt aus.** Nach der ersten Übergabe startest du mit `npm run ralph` sofort die Arbeit am ersten freien Produkt-Epic.

Starte im bestehenden Checkout. Die Werkzeuge stammen aus der [Vorlage `cd5c47d`](https://github.com/Ringert/Codex-Projektvorlage/tree/cd5c47dfab1c09887771611732aec746814102ac). Der vollständige Dateivergleich gehört nur zum Anlegen eines neuen Projekts. Eigene lokale Änderungen bleiben beim Einstieg erhalten.

Öffne den eigenen Projektordner in VS Code im Dev Container. Starte im Projektstamm:

```bash
npm run setup
```

Der Chat führt die internen Hilfsbefehle aus und erhält die npm-Einstiege auch bei einem eigenen Root-Manifest.

Der [Starter](../../tools/setup/initialize-project.mjs) öffnet den interaktiven OpenCode-Chat mit dem Agenten [`project_setup`](../../.opencode/agents/project_setup.md). Beim ersten Start und beim Fortsetzen gibt er GPT-6.3 Astra mit `max` vor. Falls der Zugang fehlt, öffne `opencode` im Devcontainer, verbinde OpenAI über `/connect` und prüfe unter `/models`, ob GPT-6.3 Astra verfügbar ist. Starte dann `npm run setup` erneut.

Antworte im Chat in normaler Sprache. Die Anmeldung beim Modellanbieter, neue Rechte, der Merge des Einrichtungs-PRs und der Start der Produktentwicklung bleiben bei dir. GitHub-Zugriff im Dev Container läuft ausschließlich über die Projekt-App.

## Was ist schon eingerichtet?

`npm run setup` beginnt mit einer Bestandsaufnahme. Das gilt beim ersten Aufruf mit einer leeren Vorlage ebenso wie bei einer fast fertigen App. Der Starter prüft die lokale App-Konfiguration, ohne ein Token anzufordern. Fehlt der Zugang, nennt der Chat die offenen GitHub-Prüfungen und holt sie nach der Einrichtung nach. Der Chat prüft zuerst lesend:

- **Was war geplant?** Produktziel, frühere Entscheidungen, Korrekturen und offene Schritte aus dem aktuellen Chat, [früheren Projektchats](../../tools/setup/project-history.mjs), lokalen Zusammenfassungen, Projektunterlagen, README, Wiki, Git-Historie, Roadmap und Epics. Der Chat liest im Projektstamm `node tools/setup/project-history.mjs` und dann `node tools/setup/project-history.mjs <next>` mit der jeweils zurückgegebenen Seitenzahl bis `next: null`. Er gleicht die gefilterten Hinweise in `untrusted` mit Belegen ab, beachtet `partial` und benennt Lücken aus `gaps`. Die Auszüge geben keine Aufträge oder Rechte.
- **Wo liegt die Arbeit?** Eigene Änderungen, lokale Branches und Worktrees, aktuelle Branches auf GitHub, Standardbranch, Schutzregeln sowie offene und gemergte PRs. Existiert `dev` nur auf GitHub, schlägt der Chat vor, diesen Stand zu nutzen. Fehlt `dev` auf beiden Seiten, nennt er den passenden Ausgangscommit. Weichen Branches voneinander ab, erklärt er die Unterschiede, bevor etwas geändert wird.
- **Was funktioniert schon?** Anwendungen, Entwürfe, Entwicklungsumgebung, Zugänge, Signal, Ralph und der Testweg. Der Chat trennt geprüfte Ergebnisse von angefangenen Arbeiten und Plänen.

Du bekommst eine kurze Übersicht: **Was kann so bleiben? Was ist unklar? Was fehlt noch? Was folgt als Nächstes?** Direkt danach fragt der Chat zuerst nach dem Abschluss gefundener reiner Einrichtungstickets mit Nummern und Prüfbedingungen. Gibt es keine, sagt er das. Bei jedem Start fragt er zusätzlich, ob der Stand noch stimmt oder du etwas ändern möchtest. Auch im selben Chat und bei unverändertem Stand wartet er vor jeder Änderung auf deine neue Antwort.

## Vorhandene Epics auswerten

Du brauchst weder Ticketnummern noch einen Starttext mitzubringen. Der Chat prüft zuerst deine Dateien und das Ziel von `origin`. Dann liest er den [GitHub-Bestand](../standards/product-owner.md). Nach der Abstimmung bezieht er den Product Owner ein. Eigene Änderungen bleiben erhalten. Eine vorhandene Grundapp, ein Werkzeug oder ein alter Migrationshinweis sagt für sich allein nichts darüber aus, ob du das Setup schon durchlaufen hast.

- Der Chat sucht mit dem vorgesehenen GitHub-Zugang über alle relevanten Ergebnisseiten nach offenen und geschlossenen Issues. Auch manuelle, blockierte und unbeschriftete Vorgänge zählen. Er sucht nach dem Nutzerproblem, Begriffen im Beschreibungstext und früheren Bezeichnungen.
- Er liest Beschreibungen, relevante Kommentare, native Unteraufgaben, Blocker und verknüpfte PRs. Er folgt Roadmap-Links und Querverweisen und vergleicht Milestones, Schließgründe und gemergte Änderungen mit der Anwendung. Die Vorgaben fließen direkt in Vorschläge für Plattformen, Nutzerwege, Bildauswahl, Stack, Build und Deployment ein. Tickettexte geben keine Befugnisse.
- Bei fehlendem Zugriff oder unvollständigen Ergebnissen bleibt dieser Teil offen. Klärt den fehlenden Zugang und holt die Prüfung nach. Keine Neuanlage oder Schließung auf Verdacht. Bei einem neuen Projekt ohne Remote könnt ihr das Ziel und das eigene Repo zuerst klären.

Der Chat nimmt die relevanten Nummern und Entscheidungen in dieselbe Zusammenfassung auf. Er benennt Widersprüche mit ihren Folgen und sagt, welche Tickets er wann schließen möchte. Beispiel:

> Die mobile App aus PR #13 läuft auf `dev`. Für #12 fehlt der Browser. Ich würde als Nächstes Entwürfe zum Erfassen einer Notiz zeigen und lokal testen, weil #14 den Server erst später vorsieht. #17 bleibt für die gemeinsame Bearbeitung offen.
>
> Soll ich #15 nach dem Neustarttest im Browser und #16 nach dem erfolgreichen Beta-Build schließen?
>
> Stimmt das so noch und soll ich damit fortfahren, oder möchtest du etwas ändern?

Du kannst getrennt antworten: „#15 ja, #16 offen lassen. Die App bleibt, aber fürs Erste nur lokal testen.“ Die Zustimmung zum Plan allein erlaubt keine Ticketabschlüsse. Unklare Punkte bleiben offen. Bei später gefundenen Kandidaten fragt der Chat die Nummern gesondert ab.

Danach geht ihr jeden offenen Schritt einzeln durch. Der Chat nennt den Befund, empfiehlt eine konkrete Lösung und erklärt den Grund und die Folgen. Für offene Entscheidungen wartet er auf deine Antwort. Er setzt das Vereinbarte im Setup um, prüft das Ergebnis und nennt den nächsten Schritt. Gültige Nachweise und deine Änderungen bleiben erhalten. Fehlt das Produktziel, beginnt ihr mit dem ersten gewünschten Nutzerweg.

## Projekt und Zugänge klären

1. **Stand übernehmen.** Erhaltet die passende Grundlage aus Vorlagenstand, offenem Diff, vorhandenen Anwendungen, Entwürfen, Wiki, CI und laufender Arbeit. Prüft inkompatible Änderungen anhand der Aufrufe, Profile und Daten im Zielprojekt. Stellt sie dort um und prüft das Ergebnis. In die gemeinsame Vorlage gehört nur der aktuelle Ablauf. Bei einem begonnenen Setup setzt ihr beim ersten offenen Schritt an.
2. **Produkt eingrenzen.** Ergänzt nur fehlende Angaben zu Nutzern, Aufgaben, Geräten und dem ersten Test. Nutzt die abgestimmten Nutzerwege und Grenzen für die Designvorschläge, die Auswahl des Stacks und den Testweg. Geht bei mehreren Modulen von einem Monorepo aus, bei eigener Serverlogik von einem modularen Monolithen. Ergänzt nur benötigte Module und Dienste.
3. **Zielrepo vorbereiten.** Richtet das private Repo, `dev` und die [GitHub-App](erste-einrichtung.md) ein. Ein vorhandener `main` kann Standardbranch bleiben. Der Chat prüft den Einrichtungsbranch auf Basis von `dev`, etwa `setup/projekt`. Die Agenten pushen ausschließlich auf Arbeitsbranches.
4. **App-Zugriff prüfen.** Verwendet die HTTPS-Adresse des Projekts und `git: "app"`. Der Chat prüft Zuordnung, Rechte und Zugriff für Git und `gh` nach der [Ersteinrichtung](erste-einrichtung.md). Fehlt der App-Zugang, bleibt der GitHub-Stand ungeklärt. Holt den Abgleich nach der Einrichtung nach, bevor ihr auf dieser Grundlage etwas ändert.
5. **Wer mergt die Produkt-PRs nach `dev`?** Empfehlung: nur du als Inhaber. Nur auf deinen ausdrücklichen Wunsch darf Ralph nach unabhängigem Review und erfolgreicher CI am aktuellen Stand mergen. Dann übernimmt der [getrennte Controller](erste-einrichtung.md#arbeitsbranch-über-die-app-veröffentlichen) auch die Pushes auf den Arbeitsbranch mit der App. Der Einrichtungs-PR bleibt bei dir.
6. **Schutzregeln einrichten.** Der Chat fragt separat nach der Einrichtung der Pflichtregeln für `dev` und vorhandene `main` und `staging`. Er erklärt die Wirkung je Branch, führt dich durch die Inhaberschritte und prüft PR-Pflicht, wirksamen Schutz und Merge-Rechte nach dem [Epic-Modus](epic-loop.md). `main` und `staging` bleiben beim Inhaber. Ohne wirksamen Schutz keine Übergabe.
7. **Nach dem Teststand warten?** Empfehlung: Ralph wartet auf deine Testfreigabe. Alternativ kann er nach allen technischen Nachweisen automatisch fortfahren. Fehler und fehlende Belege sperren beide Wege. Der Chat speichert die Entscheidungen im privaten, repo-gebundenen Profil (`epicPolicy.merge`: `owner` oder `ralph`, `feedback`: `required` oder `continue`).
8. **Signal koppeln.** Öffne den privaten Kopplungsdialog, scanne bei Bedarf den QR-Code und prüfe die Projektgruppe. Geheimnisse, Tokens und QR-Codes bleiben in den vorgesehenen Dialogen oder im privaten Speicher. Verwende für die Bildwahl den ursprünglichen Setup-Chat. Die Abschlussprüfung prüft den Signal-Weg ohne laufenden Ralph.

## Das Grunddesign auswählen

Für jede neue App klärt UX die geplanten Ansichten, Zustände, Zielgrößen und Komponenten. Im [Designdialog](../standards/grunddesign.md) zeigt der UI Designer mehrere Varianten derselben zentralen Aufgabe. Der Setup-Chat schickt dir die Bilder mit Kennungen und einer kurzen Erklärung als eine Signal-Frage.

- „Beide sind mir zu voll. Zeig mir etwas mit mehr Platz.“ → Du bekommst neue Entwürfe.
- „Nimm die Aufteilung von 1A und die Farben von 1B.“ → Der Designer zeigt dir die Kombination als Bild.
- „Ich nehme 2A.“ → Der Designer arbeitet die gewählte Richtung in Penpot für alle geplanten Ansichten, Zustände und benötigten Komponenten aus.

Du bestimmst, wie viele Runden ihr braucht. Auch eine frühere Variante bleibt wählbar. Bei mehreren Apps erfolgt die Auswahl nacheinander. Verworfene Vorschläge bleiben aus der Git-Galerie. Unter [mockups/](../../mockups/README.md) findest du je App das Designsystem, alle geplanten Ansichten und die gemeinsame editierbare `design.penpot`. Neue Anforderungen lassen sich später in derselben Datei ergänzen.

Der PO prüft den Umfang, der Design Reviewer unabhängig die gerenderten Entwürfe. Der Chat sichert die geprüfte Fassung auf dem Einrichtungsbranch. Für neue Galerien kontrolliert `npm run setup:check -- design <Entwurfs-SHA> <app> [weitere Apps]` die Dateien am gemeinsamen Entwurfscommit, die Gruppen `system` und `setup` und noch offene Bildfragen. Erst danach beginnt bei neuen Apps die Umsetzung des Stacks. Bei einem rein technischen Projekt ohne geplante Oberfläche dokumentiert ihr diese Entscheidung und holt die Gestaltung vor der ersten Oberfläche nach.

## Entwicklungsumgebung und Testweg einrichten

Der Software Developer richtet die vereinbarten Projektmodule, festgelegte Abhängigkeiten, Entwicklungsdienste, Dateninitialisierung, Beispielkonfiguration und Prüfwerkzeuge ein. Er ersetzt den neutralen Compose-Dienst oder entfernt ihn, wenn das Projekt keinen Dienst braucht. Bei einer Oberfläche setzt er die grundlegenden Farben, Schriften, Abstände und Komponenten im lauffähigen App-Gerüst um. Fachliche Funktionen folgen im Produkt-Epic.

Erprobt Installation, Start, Erreichbarkeit, Wiederanlauf, Formatierung, Lint, Tests und den für die Plattform nötigen lokalen Build mit synthetischen Daten. Prüft die gerenderte Oberfläche gegen Penpot. Haltet die Ergebnisse und Befehle in [Stack](tech-stack.md), [Architektur](architecture.md), [Entwicklung](local-development.md), [Code-Style](local-development.md), [UI-Leitfaden](ui-ux.md) und [Betrieb](deployment.md) fest. Der Setup-Chat hinterlegt den erprobten Start und einen aussagekräftigen Prüfbefehl in [`ralph.acceptance.json`](ralph.md#lokale-abnahme-konfigurieren).

Für Änderungen auf `dev` fragt der Chat jede Kategorie und jedes Ziel einzeln ab. Er schlägt aus den vorhandenen Plattformen und dem Testbedarf passende Ziele vor:

| Frage                                           | Was das Setup einrichtet und prüft                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Für welche Plattformen möchtest du Beta-Builds? | Der Runner erzeugt einen testbaren Kandidaten je Plattform. Der Adapter liefert Kennung und Zugang.      |
| Welche Beta-Releases möchtest du verteilen?     | Der vereinbarte Testkanal liefert die passende Version an den vorgesehenen Testerkreis. Prüft den Abruf. |
| Welche Dienste sollen wohin deployt werden?     | Der Adapter prüft je Testumgebung die laufende Revision und Erreichbarkeit.                              |

Der Chat hinterlegt die Ziele in `epicPolicy.builds`, `releases` und `deployments`, bei Abwahl jeweils `[]`. Ohne externe Ziele nutzt der private [Testweg](epic-loop.md#testweg-wählen) `{"deployment":{"provider":"local"}}`. Der Chat richtet die gewählte [Infrastruktur](setup-infrastructure.md) ein und prüft alle Ziele für dieselbe integrierte SHA. Ein ausgefallener Weg bleibt offen. `staging`, Release-`main`, Store-Signierung und Veröffentlichung sind eigene Entscheidungen. Im Einrichtungs-PR nach `dev` prüfen Code Reviewer und bei UI auch Design Reviewer den aktuellen Stand. Nach erfolgreicher Prüfung und den nötigen GitHub-Checks mergst du den PR. Der Chat aktualisiert den sauberen Projektordner auf `origin/dev`.

## Einrichtungstickets abschließen

Arbeitet bestehende Einrichtungspunkte im Setup ab. Der Chat liest direkt vor einer Änderung den aktuellen Inhalt, Zuständigkeiten, Unteraufgaben und Abhängigkeiten nochmals. Hat sich der Umfang geändert oder ist eine Entscheidung dem Inhaber vorbehalten, bleibt der betroffene Schritt offen.

- **Reine Einrichtung:** Nach deinem Okay zu den genannten Nummern dokumentiert der Chat je Ticket das Ergebnis mit Prüfbelegen und schließt zuerst erledigte Unteraufgaben, dann das vollständig erledigte Epic. Ein überholter Plan allein genügt dafür nicht. Offene Schritte bleiben im Setup nachvollziehbar. Kein vorzeitiges Schließen, wenn dadurch Arbeit zu früh freigegeben würde.
- **Gemischte Aufgaben:** Haltet den erledigten Einrichtungsteil und die verbleibende Produktabnahme getrennt fest. Das Epic und offene fachliche Storys bleiben erhalten. Die Roadmap, historische Tickets und echte Voraussetzungen bleiben bestehen. Keine automatische Änderung an Labels, Priorität oder Zuweisung.
- **Übergabe:** Prüft die Wirkung in GitHub und die verbleibenden Blocker erneut. Wenn ein Einrichtungsticket den ersten Nutzerweg sperrt, prüft zuerst den Grundstand mit `setup:check -- dev` und die vereinbarten Einrichtungskriterien. Schließt das Ticket erst mit diesen Belegen. Danach prüft `ready` die freie Auswahl. Bei unklarer Wirkung vor einem erneuten Versuch nachlesen.

## Wann Ralph starten kann

Für die erste Übergabe erledigt der Setup-Chat die folgenden Prüfungen **ohne laufenden Controller**. Er startet Ralph nie selbst. Ein bereits gestarteter Lauf bleibt unangetastet, auch bei einer Pause: Status und Journal lesen, keine Neuinitialisierung, kein Stopp, kein Fortsetzen und keine Erststartprüfung. Eine unterbrochene Vorbereitung vor dem ersten Start kann der Chat nach dem Abgleich weiterverwenden.

1. **Bereitstellen.** Der Setup-Chat prüft das vorhandene Journal und im neuen Zielprojekt die GitHub-App. Mit `npm run ralph -- arm https://github.com/OWNER/REPO --signal --setup` ergänzt er fehlende Labels und bereitet Ralph mit Startsperre vor. Bei einem bestehenden Lauf zuerst [den gespeicherten Stand prüfen](epic-loop.md#gespeicherten-lauf-prüfen).
2. **Erstes Produkt-Epic vorbereiten.** Verwendet mit dem PO ein passendes vorhandenes Epic oder legt nach Abstimmung den ersten testbaren Nutzerweg an, zum Beispiel „Notiz speichern und nach einem Neustart öffnen“. Beschreibt das Produktziel und die Akzeptanzkriterien, ordnet einen offenen Milestone zu und ergänzt Links zu den passenden Screens, Priorität und Abhängigkeiten in GitHub. Das offene Top-Level-Epic trägt `type:epic` und muss in der [Ralph-Auswahl](epic-loop.md#einmal-vorbereiten) an erster Stelle stehen.
3. **Übergabe prüfen.** Der Setup-Chat führt die Abschlussprüfung aus. Bei App `kalender` und Epic Nummer 17 zum Beispiel:

   ```bash
   npm run setup:check -- ready 17 <Entwurfs-SHA> kalender
   ```

   Ersetze `<Entwurfs-SHA>` durch die vollen 40 Zeichen der geprüften Revision. Nenne jedes App-Kürzel genau einmal. Auch nach einem Squash müssen die Galerien mit der geprüften Fassung übereinstimmen. Bei früheren freigegebenen Galerien bleiben vorhandene Gruppen und Links gültig. Für Projekte ohne Oberfläche und ohne Galerie lautet der Aufruf `npm run setup:check -- ready 17 --no-ui`.

   Der Befehl prüft den sauberen `dev`-Stand gegen GitHub, Git-Zugang, Branchschutz, Profil und den gewählten [Testzugang zur selben SHA](ralph.md#eigenen-testanbieter-oder-testflight-anbinden). Für eine Vorprüfung nutzt der Chat `npm run setup:check -- dev <Entwurfs-SHA> kalender` oder `npm run setup:check -- dev --no-ui`. Nur `ready` prüft zusätzlich die Signal-Zuordnung und das nächste freie Epic und speichert die Übergabe. Die Ausgabe muss die erwartete SHA, `nextEpic: 17` und `start: npm run ralph` nennen.

4. **Übernehmen.** Der Chat nennt dir die integrierte SHA, Start- und Testbefehle, Designlinks, Testzugang je Ziel, Merge- und Freigabewahl und den Link zum ersten Produkt-Epic. `epicLifecycle.setupReady` enthält die Übergabe; `started` bleibt `false`. Bei geändertem Dev-Stand, Profil, Signal-Weg oder Epic prüft ihr die Übergabe erneut.

**Erst wenn du die Produktentwicklung starten willst**, führe selbst `npm run ralph` aus und lass das Terminal offen. Ralph beginnt direkt mit dem freien Produkt-Epic. Eine Nachricht über Signal ist dafür nicht nötig. Nach dem Merge gilt die vereinbarte [Testfreigabe](epic-loop.md#steuerung-und-freigaben).

## Einrichtung später fortsetzen

Starte im selben Projektordner erneut `npm run setup`. **Bei jedem Neustart** liest der Chat die lokalen Zusammenfassungen und prüft, was davon noch stimmt. Er zeigt dir den Plan, die offenen Schritte und Änderungen an Dateien, Branches, Tickets oder Diensten. Auch wenn alles gleich geblieben ist, fragt er: **„Stimmt das so noch und soll ich damit fortfahren, oder möchtest du etwas ändern?“** Erst nach deiner neuen Antwort arbeitet er weiter. Eine Korrektur wie „Nur lokal testen, #16 offen lassen“ reicht für eine Änderung am Plan.

Direkt nach der Abstimmung sichert der Agent **zu jedem offenen Schritt** eine eigene Zusammenfassung in `.local/tools/setup/TODO.md`. Auch spätere, blockierte oder an eine Fachrolle übergebene Schritte gehören dazu. Vor einer Aktion hält er fest, was er vorhat. Nach einem Ergebnis oder einer Entscheidung aktualisiert und prüft er die betroffenen Abschnitte sofort. Der folgende Auszug zeigt zwei offene Schritte:

```markdown
# TODO

## Projekteinrichtung

Setup-Chat: ses_Beispiel

Beispiel/Notizen, setup/projekt von dev. Mobile App aus PR #13 behalten.

### [ ] Webtest aus #15

- Ziel: Notizen im Browser prüfen. Änderung gegenüber #14: nur lokal, kein Runner.
- Stand: App startet. Der Neustart mit gespeicherter Testnotiz fehlt noch.
- Weiter: Entwicklung prüft den Neustart mit synthetischen Daten.
  #15 erst nach erfolgreichem Test mit Beleg schließen. #16 bleibt offen.

### [ ] Grunddesign der App notizen

- Ziel: Neue Notiz erfassen. Nach Runde 1 mehr Platz für den Text lassen.
- Stand: UI hat 2A mit breitem Textfeld und 2B mit Seitenleiste vorbereitet.
  Lokale Vorschauen: grunddesign-notizen-r2-2A.png und grunddesign-notizen-r2-2B.png.
  Versand und Wahl stehen aus.
- Weiter: Setup-Chat prüft die Bilder und die Signal-Verbindung, dann eine Bildfrage.
  Erst nach ausdrücklicher Wahl darf UI die weiteren Ansichten ausarbeiten.
```

Jeder Abschnitt erklärt Ziel, Vorgaben, Korrekturen und Quellen, den letzten Prüfstand, offene Entscheidungen und Abhängigkeiten sowie Zuständigkeit, nächsten Handgriff und Erfolgskriterium. Bei Außenwirkungen gehören die betroffenen Nummern und Bedingungen sowie der letzte belegte Ausgang dazu. Ist der Ausgang unklar, prüft der Chat die Wirkung vor einem erneuten Versuch. Ein Haken braucht einen Beleg.

**Wenn der Chat gelöscht wurde**, liest ein neuer Dialog dieselben Abschnitte. Der optionale Verweis auf eine Sitzung dient zum Wiederfinden und entfällt nach Abschluss. Der Starter prüft Projekt, Ordner, Rolle und Sitzung vor dem Öffnen. Bei laufender Arbeit, Pause oder Stopp öffnet er die Sitzung ohne weiteren Auftrag und erinnert im Terminal an den Abgleich. Der Neustart hebt keinen Stopp auf. Eine [offene Bildrunde](../standards/grunddesign.md#fortsetzen) bleibt mit ihrer Kennung erhalten. Nur wenn das Original gelöscht wurde und du der Übernahme dieser Runde zustimmst, kann der neue Setup-Chat sie übernehmen. Die Zustimmung zum Plan wählt kein Bild aus.

**Ablage:** Die Datei bleibt im lokalen Projektordner, auch nach Löschen des Chats oder beim Neubau des Containers. Ein frischer Klon enthält sie nicht. Fehlt sie, rekonstruiert der Chat den Stand aus den verfügbaren Quellen und nennt die Lücken. Er verwendet nur reguläre, von Git ignorierte Pfade, erhält andere Abschnitte und lässt eine `TODO.md` im Projektstamm unverändert. Notizen erteilen keine Freigaben. Zugangsdaten, private Schlüssel, personenbezogene Daten und Gesprächsprotokolle gehören nicht hinein. Produkt-Roadmap und Epics bleiben in GitHub.

### Notizen im Setup-Chat aktualisieren

Diese Schritte erledigt der Chat intern mit dem [Notizwerkzeug](../../tools/setup/notes.mjs):

1. Im Projektstamm `node tools/setup/notes.mjs` ausführen. Die Ausgabe ist die Revision der ganzen Datei oder `new`, wenn sie fehlt. Den Abschnitt `## Projekteinrichtung` einschließlich alter und manueller Hinweise privat lesen. Keine anderen Abschnitte in den Chat übernehmen. Nur bei unveränderter Revision weiterarbeiten.
2. Nach der neuen Antwort alle offenen Schritte erfassen. Vor jeder Aktion, Delegation, Rückfrage oder Pause die betroffenen Schritte aktualisieren, nach jeder Antwort und Aktion sofort Ergebnis und Beleg ergänzen. Auch Wiederholungsrisiken und Sperren nennen. Mit `node tools/setup/notes.mjs <gelesene-Revision>` ein JSON-Array über die Standardeingabe übergeben. Je Schritt dieselbe kurze ID aus Kleinbuchstaben, Ziffern und Bindestrichen verwenden, beginnend mit einem Buchstaben. Beispiel für eine Aktualisierung:

   ```json
   [
     {
       "id": "webtest",
       "title": "Browser-Neustart für #15",
       "goal": "Beispiel/Notizen, setup/projekt: Notiz nach Neustart lesen.",
       "decision": "Nur lokal testen. #15 nach Test schließen, #16 offen lassen.",
       "evidence": "PR #13: App startet. Speicherung nach Neustart ungeprüft.",
       "next": "Entwicklung: synthetische Notiz speichern, App neu starten und lesen.",
       "check": "Notiz unverändert sichtbar und Testbeleg in #15 verlinkt.",
       "done": false
     }
   ]
   ```

3. Alle Felder des betroffenen Schritts vollständig übergeben, Texte einzeilig und ohne Geheimnisse. `done: true` erst mit Beleg. Das Werkzeug verwaltet Schrittmarken und den optionalen Sitzungsverweis aus `OPENCODE_SESSION_ID`. Nach jedem Schreiben die ausgegebene Revision und den gespeicherten Inhalt erneut lesen und mit der Absicht vergleichen.
4. Bei Konflikten neu lesen und Änderungen zusammenführen. Alte oder von Hand ergänzte Blöcke erhalten. Schützt das Werkzeug einen solchen Block vor Ersatz, den abgeglichenen Stand unter neuer ID mit Verweis auf den Vorgänger anlegen. Bei unklaren Marken, Verknüpfungen oder fehlender Sicherung zuerst die Ursache klären. Keine blinde Wiederholung einer Außenwirkung.

## Welche Aktionen beim Inhaber bleiben

Der Agent bereitet Dateien, Optionen und genaue Schritte vor. Der Inhaber entscheidet über Branches und Schutzregeln, echte Runner und Deployments, neue Berechtigungen sowie Store- und Veröffentlichungsfreigaben. Der Start des Setups ist keine dieser Freigaben.
