---
type: Policy
title: Entwicklungsprozess und Rollen
description:
  Planung, Rollenverteilung in OpenCode und Codex, unabhängige Prüfungen und ein PR für Code, Tests und Dokumentation.
  PR für Code, Tests und Dokumentation.
tags:
  - shared
  - development-process
status: stable
scope: shared
sources:
  - id: template-adoption
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/b001e1b700d75aa0f31f6ced84381ba194b79582/wiki/standards/development-process.md
  - id: original
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/c183c5095191ea9cb2baa38af8a4c5fddd05ecec/documentation/standards/development-process.md
    title: "Vorlage vor der Wiki-Migration: standards/development-process.md"
  - id: penpot
    resource: penpot.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T16:59:01Z"
---

# Entwicklungsprozess und Rollen

Die Angaben zur seriellen Rollenfolge und zum separaten Tech Lead gelten in Codex. Für OpenCode regelt der [Projektvertrag](../project/opencode.md) die Zuständigkeiten und gleichzeitigen Aufträge innerhalb einer Story. Die fachlichen Nachweise und Freigaben gelten für beide Werkzeuge.

GitHub ist die einzige Quelle für Roadmap, Release-Zuordnung, Priorität, Abhängigkeiten, Status und Ticketchronik. Dieser Vertrag definiert die Storyschleife. Autorisierung, externe Freigaben und die Grenze zwischen Planung und Bestandsdokumentation stehen in [Governance](governance.md).

## Planungshierarchie

| Ebene   | GitHub-Repräsentation                                                           | Zweck                                                                                                                   |
| ------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Release | Milestone                                                                       | Gemeinsames messbares Release-Ziel                                                                                      |
| Roadmap | Top-level Issue mit `type:roadmap`                                              | Geordneter Überblick; kein Parent der Epics                                                                             |
| Epic    | Top-level Issue mit `type:epic` und Milestone                                   | Zusammengehöriges Feature mit Nutzerergebnis und Gesamtakzeptanz                                                        |
| Story   | Natives direktes Sub-Issue eines Epics mit `type:story` und demselben Milestone | Eigenständig wertvoller, reviewbarer Entwicklungsauftrag einschließlich technischem Plan, Code, Tests und Dokumentation |

Unter einer Story werden keine weiteren Tickets angelegt. Technische Arbeitsschritte und ihre Nachweise stehen im technischen Abschnitt derselben Story; es gibt weder einen weiteren Issue-Typ noch Branches, PRs oder Rollenübergaben pro Schritt. Vorhandene technische Alttickets werden nicht automatisch gelöscht oder geschlossen; ausführungsrelevante Vorgaben werden bei einer Wiederaufnahme in der maßgeblichen Story zusammengeführt, ohne den genehmigten Umfang zu verändern.

Ein Epic wird Story für Story umgesetzt. Der Product Owner verantwortet fachlichen Zuschnitt, Priorisierung und tatsächliche Dependencies nach seinem [Ticketvertrag](product-owner.md#fachliche-ticketinhalte). Eine Dependency besteht nur, wenn ein konkretes Vorgängerergebnis zur sinnvollen Erstellung oder Abnahme fehlt; Priorität und Arbeitsreservierung sind keine Dependencies. Epics bleiben top-level, die Roadmap verlinkt sie. Der [Orchestrator](orchestrator.md) steuert Auswahl, Reservierung und nötige Wechsel innerhalb des beauftragten Ziels.

## Inhalte und Zuständigkeiten

GitHub-Artefakte sind werkzeug- und akteursneutral: Sie beschreiben nicht, ob ein Mensch, eine KI oder ein bestimmtes Werkzeug die Arbeit ausführt. Sie enthalten Bedarf, Ergebnis, Scope/Nicht-Ziele, relevante Regeln, überprüfbare Akzeptanz, Priorität, Status und sachliche Voraussetzungen. Die technische Story-Ausarbeitung darf Einstiegspunkte, Lösungen, Testauftrag und Befehle enthalten. Goals, Prompts, Agentenanweisungen, Chatprotokolle und interne Übergabemarker gehören nicht in Titel, Beschreibungen, Kommentare, Labels, Milestones oder Projects.

| Rolle                                              | Verantwortet                                                                                                              | Maßgeblicher Vertrag                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Orchestrator                                       | Goal-Scope, Koordination, GitHub-Zuordnung, Integration und belegter Abschluss                                            | [Orchestrator](orchestrator.md)             |
| Product Owner                                      | Produktnutzen, Epic-/Story-Scope, Akzeptanz, Prioritäten, Dependencies und fachliche Vorgaben für das Handbuch            | [Product Owner](product-owner.md)           |
| UX Designer                                        | Nutzerwege, Interaktionen, Zustände und UI-Texte, in Codex auch die visuelle Gestaltung                                   | [UX Designer](ux-designer.md)               |
| UI Designer in OpenCode                            | Gerenderter Entwurf für neue oder geänderte Gestaltung                                                                    | [UI Designer](ui-designer.md)               |
| Design Reviewer in OpenCode                        | Unabhängiges Urteil zur Entwurfsfassung und zur Umsetzung am aktuellen Head                                               | [Design Reviewer](design-reviewer.md)       |
| Tech Lead in Codex, Software Developer in OpenCode | technische Entscheidung, Bestandsanalyse, ausführbarer Storyplan, Risiken/Nachweise und technische Dokumentationsvorgaben | [Tech Lead](tech-lead.md)                   |
| Software Developer                                 | vollständige Story-Implementierung, lokales Refactoring, Testpflege, Story-PR und Codekorrekturen                         | [Software Developer](software-developer.md) |
| Documentation Writer                               | technische Bestandsdokumentation und Benutzerhandbuch für menschliche Entwickler, Tester und Anwender                     | [Dokumentation](documentation.md)           |
| Code Reviewer                                      | unabhängiger Abgleich des vollständigen PRs mit Anforderungen und betroffenen bestehenden Verträgen                       | [Code Review](code-review.md)               |

Die Rollenprofile für [Codex](../../.codex/agents/) und [OpenCode](../../.opencode/agents/) bestimmen Modell und Reasoning. In Codex arbeiten Fachrollen seriell und delegieren keine Aufträge weiter. Notwendige fachliche, gestalterische oder technische Rückfragen laufen gezielt über den Orchestrator, ohne zusätzliche obligatorische Beratungs- oder Freigaberunde. Reversible Details entscheidet die zuständige Rolle in ihrem Spielraum; lokale Developer-Entscheidungen sind in dessen Vertrag abgegrenzt.

## Grunddesign im Projektsetup

Der [Setup-Chat](../project/project-initialization.md) führt von der Vorlagenübernahme bis zum geprüften, startbaren Grundstand auf `dev`. Er koordiniert die Projekt-App als einzigen GitHub-Zugang im Dev Container, GitHub-Schutz, die getrennten Entscheidungen über Merge und Testfreigabe, Signal, [Grunddesign](grunddesign.md), Stack, Entwicklungsumgebung und gewählte Beta-Builds, Beta-Releases und Deployments. Bei neuen Oberflächen wartet die Stack-Implementierung auf die ausdrückliche Bildauswahl, die vollständige bearbeitbare Vorlage, den fachlichen Abgleich und die unabhängige Designfreigabe. Der Einrichtungs-PR durchläuft das unabhängige Code Review und bei UI die visuelle Prüfung. Dafür gibt es keine neuen Einrichtungs- oder Testtickets. Ralph bleibt aus. Der Nutzer startet nach der Übergabe mit `npm run ralph` das erste fachliche Epic.

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

## Epic-Refinement mit Oberfläche

Verwende passende Entwürfe und Komponenten aus dem Grunddesign weiter. Pflege Änderungen in derselben Datei und verlinke die geprüfte Fassung.

Prüfe beim Refinement in OpenCode, welche Ansichten des Epics neu entstehen, sich sichtbar ändern oder unverändert weiterverwendet werden. Plane den gemeinsamen Nutzerweg vor dem ersten betroffenen Implementierungsauftrag. Für Epics ohne UI oder direkte Wiederverwendung genügen die passenden vorhandenen Nachweise. Eine offene Text- oder Bedienfrage allein geht an UX.

1. **Nutzerweg abgrenzen.** Der PO ordnet den Storys die Schritte, Akzeptanzkriterien und relevanten Grenzfälle zu. UX ergänzt konkrete Texte, Zustände, Übergänge und passende Referenzansichten. Führe gemeinsame Schritte nur einmal aus und verweise aus den betroffenen Storys darauf.
2. **Branch vor dem Öffnen wählen.** Im eingerichteten Ralph-Epic-Modus verwendet der Orchestrator den zugewiesenen Feature-Branch und den gemeinsamen Epic-PR nach `dev`. Bei einem bestehenden Arbeitsbranch für die Änderung bleibe dort. Der reguläre Story-Workflow setzt `implementation-ready` voraus. Nutze deshalb vor dem ersten Story-Branch einen eigenen Entwurfsbranch vom aktuellen Zielstand: `design/epic-<nummer>` oder `design/bug-<nummer>`. Er enthält nur die zugehörigen Mockups.
3. **Zusammen gestalten.** UI entwirft die neuen oder geänderten Screens mit [Penpot im Dev Container](penpot.md). Nutze die App-Datei samt Designsystem über Epic-Grenzen hinweg. Koordiniere pro App einen Schreibauftrag. Pro Worktree kann eine Penpot-Sitzung gleichzeitig arbeiten. Die Galerie zeigt zusammengehörige Ansichten bei vergleichbaren Inhalten und Größen.
4. **Entwurfsstand sichern und prüfen.** Der Orchestrator prüft Quelle, Galerie und Diff, committet das Design separat und prüft nach dem Push die volle SHA. Verlinke die Galerie am Commit im Epic und die jeweiligen Screens im UX-Abschnitt der Storys. Der PO gleicht die Screens mit der fachlichen Akzeptanz ab. Der Design Reviewer prüft unabhängig den Entwurf als zusammenhängenden Ablauf. Halte Urteil, SHA und betroffene Ansichten fest.
5. **Für die Umsetzung übernehmen.** Im regulären Storyablauf setzt der Orchestrator `implementation-ready` erst nach der Designfreigabe und den übrigen Voraussetzungen. Übernimm aus einem Entwurfsbranch die geprüften Mockup-Änderungen in den ersten betroffenen regulären Story-Branch. Vergleiche die Dateien mit der freigegebenen Fassung. Bei zwischenzeitlichen Änderungen an derselben App führe die Entwürfe in Penpot zusammen, exportiere und prüfe das betroffene Delta erneut. Der reguläre PR nimmt die Dateien mit. Spätere Storys referenzieren denselben Stand, solange er passt.

Ein reiner Refinement-Auftrag endet mit den vereinbarten Entwürfen und Ticketbelegen. Er startet keine Produktentwicklung. Für Direktaufträge ohne Ticket gelten der vorgesehene Arbeitsbranch und die Übergabe im [Auftragschat](ui-ux.md#unabhängiges-design-review).

## Ablauf einer Story

1. **Fachliche Grundlage:** Der Product Owner erstellt oder refinert die ausgewählte Story im Featurekontext. Nutzen, Scope, nummerierte beobachtbare Akzeptanz, UI-Relevanz und reale Voraussetzungen müssen entscheidbar sein. Spätere Stories werden nur so weit ausgearbeitet, wie ihre Priorisierung es erfordert.
2. **Gestaltung.** Bei direkter Wiederverwendung einer unveränderten Ansicht genügen eine passende Referenz und die übliche UI-Prüfung. Bei offenen Nutzerwegen oder Texten liefert UX die [Grundlage im Ticket](ux-designer.md#ux-inhalte-im-ticket). In OpenCode beauftragt der Orchestrator für neue oder geänderte Gestaltung den UI Designer und separat den Design Reviewer. Vor `implementation-ready` braucht die konkrete gerenderte Fassung eine [Designfreigabe](design-reviewer.md). In Codex gilt der [erweiterte UX-Auftrag](ux-designer.md#gestaltung-in-codex).
3. **Technischer Plan:** Der Tech Lead (in OpenCode der Software Developer) untersucht reale Codepfade und Auswirkungen und ergänzt die Story nach seinem [Ticketvertrag](tech-lead.md#technischer-ticketvertrag). Der Plan enthält Entscheidung, Gründe, verbindliche Grenzen, Einstiegshilfen, geordnete Schritte, relevante Patterns/Refactorings, echte Voraussetzungen und risikogerechte Nachweise. Es werden keine technischen Sub-Issues erstellt.
4. **Umsetzung bis zum PR:** Nach vorliegenden und gespeicherten Grundlagen setzt der Orchestrator `implementation-ready` und bereitet den nativ verknüpften Story-Branch aus `master` vor. Der Developer erhält die gesamte Story als zusammenhängenden Auftrag. Er erledigt ihre Schritte seriell, pflegt Code und Tests gemeinsam, prüft den gesamten Story-Diff und erstellt beziehungsweise aktualisiert genau einen Story-PR gegen `master`. Erst dann meldet er sich mit `DEV_HANDOFF`, veröffentlichtem Head und Prüfevidenz beim Orchestrator zurück; Dokumentation und unabhängiges Review stehen noch aus. Eine echte notwendige Entscheidung darf diesen Auftrag gezielt unterbrechen.
5. **Dokumentation im selben PR:** Der Documentation Writer ergänzt technische Dokumentation und Benutzerhandbuch anhand des tatsächlichen geprüften Codes, vorhandener Entscheidungen und Nachweise im bestehenden Story-Branch/PR. Es gibt keinen nachgelagerten Dokumentations-PR. Er übergibt aktualisierte Dokumente und Nachweise oder ein begründetes Nicht-Erfordernis nach dem [Dokumentationsvertrag](documentation.md). TL und PO bleiben inhaltliche Entscheidungsinstanzen; ihre erneute Beauftragung erfolgt nur bei einer konkreten offenen Frage.
6. **Unabhängiges Review:** Der Code Reviewer prüft den vollständigen PR mit Code, Tests und betroffener Dokumentation für den aktuellen Head. Belegte Findings gehen gesammelt über den Orchestrator an den Developer für Code/Tests beziehungsweise den Documentation Writer für Dokumente. Bei neuer oder geänderter Gestaltung prüft in OpenCode der Design Reviewer zusätzlich die gerenderte Umsetzung am vollen aktuellen Head gegen die freigegebene Fassung.
7. **Gezielte Korrektur:** Korrekturen erfolgen im selben Branch/PR. Die betroffenen Rollen aktualisieren Nachweise; Verhaltensänderungen werden gegebenenfalls in der Dokumentation nachgeführt. Der Reviewer prüft das Delta, frühere Findings und betroffene Zusammenhänge und bestätigt den neuen Gesamtstand. Geeignete unveränderte Erkenntnisse bleiben verwendbar.
8. **Integration und Abschluss:** Der Orchestrator prüft die [Merge-Nachweise](#merge-nachweise), merged und bestätigt die tatsächliche Aufnahme von Code und Dokumentation auf `master`. Erst bei erfüllter Story-Akzeptanz und vollständigem Dokumentationsabschluss folgt die nächste Story. Ein geöffneter PR oder automatisch geschlossenes Issue allein beweist keinen Erfolg.

Jede erforderliche Phase benötigt einen tatsächlichen Beitrag ihrer zuständigen Rolle. Ein bereits vorhandener Beitrag erfüllt die Phase ohne erneuten Rollenaufruf, wenn Auftrag/Anforderungen, maßgebliche Entscheidungen, relevante Codebasis und Abhängigkeiten ihn weiterhin tragen. Die Zuordnung von Beitrag, geprüftem Stand und Evidenz muss vorliegen; ein Label oder bloßer Fertigmarker genügt nicht. Bei geänderter Grundlage wird nur der betroffene Anteil erneut beauftragt. Wiederaufnahme beginnt am ersten offenen oder ungültig gewordenen Schritt, nicht automatisch am Anfang.

## Übergabevertrag

Jede Übergabe nennt Artefakt/Story, verantwortete Dateien, geprüften Stand, konkretes Ergebnis, verwendete Evidenz und offene Grenzen. Codebezogene Übergaben nennen Branch, Base/Head und PR-Link. Gültige Ergebnisse werden referenziert, statt volle Chatprotokolle, Tickettexte oder Prüfberichte zu kopieren. Der [Orchestrator-Kontextvertrag](orchestrator.md#übergaben-und-sparsamer-kontext) bestimmt Thread-Wiederverwendung und Kontextumfang.

| Marker, ausschließlich lokal                                         | Bedeutung                                                                                                                                                              |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PO_REFINED` / `PO_REVIEWED_NO_CHANGE`                               | abgeschlossener fachlicher Auftrag mit benanntem Umfang: Backlogbereich, Epic oder Story; erst eine entscheidbare Story geht weiter                                    |
| `UX_DESIGN_READY` / `UX_NOT_REQUIRED`                                | nutzbare, erforderlichenfalls visuell geprüfte Gestaltungsgrundlage oder belegte fehlende UI-/UX-Relevanz                                                              |
| `TECH_PLAN_READY`                                                    | technisch ausführbare Story-Ausarbeitung; keine bloße Beratung oder ungeklärte Grundentscheidung                                                                       |
| `DEV_HANDOFF`                                                        | vollständige Implementierung mit PR/Head und erforderlicher Prüfevidenz beziehungsweise gezielte Rückgabe bei echter Entscheidungsgrenze; keine eigene Review-Freigabe |
| `DOCS_UPDATED` / `DOCS_REVIEWED_NO_CHANGE`                           | technische Dokumentation und Benutzerhandbuch geprüft; pro Bereich Änderung oder begründeter unveränderter Stand, Quellstand und Evidenz                               |
| `CODE_REVIEW_APPROVED:<sha>` / `CODE_REVIEW_CHANGES_REQUESTED:<sha>` | unabhängige Freigabe beziehungsweise belegte Findings für den benannten Head                                                                                           |

Ein UX-Entwurf belegt weder implementierte UI noch vollständige Accessibility-Konformität. Fachliche/technische Marker allein ersetzen keine gespeicherten GitHub-Grundlagen für `implementation-ready`. Ein Dokumentationsmarker belegt noch keine Integration. Wesentliche offene Prüfgrundlagen werden konkret zurückgegeben, ohne erfundene Fehler- oder Erfolgsmarker.

Fehlt einer Rolle geeigneter GitHub-Schreibzugriff, übergibt sie vollständige veröffentlichungsfertige Inhalte und konkrete Zuordnungen beziehungsweise vorbereitete Anhänge. Der Orchestrator speichert sie im bestehenden autorisierten Kontext und verifiziert das Ergebnis. Vorbereitete Inhalte und lokale Pfade werden nicht als veröffentlichte Artefakte ausgegeben.

## Auf PR-Review-Kommentare im Thread antworten

Antworte zu Beginn der Bearbeitung in jedem betroffenen GitHub-Review-Thread direkt und kurz. „Mach ich.“ genügt, wenn das Vorgehen klar ist; sonst nenne in einem Satz, wie du den Punkt angehst. Ist er beim ersten Antworten schon erledigt, genügt eine kurze Antwort mit dem Ergebnis. Wenn du anders vorgehst, nichts änderst oder blockiert bist, sag knapp warum.

Eine PR-Zusammenfassung ersetzt die Antworten in den Threads nicht. Wiederhole eine bereits gegebene Empfangsbestätigung nicht und schließe Threads nicht automatisch. Kannst du technisch nicht direkt antworten, benenne das mit einem Link zum betroffenen Thread, statt eine Antwort vorzutäuschen.

## Merge-Nachweise

Bei neuer oder geänderter Gestaltung in OpenCode gehört die [Designfreigabe](design-reviewer.md) für den aktuellen Head zu den Nachweisen. Ein Veto oder eine offene Prüfung verhindert die Übernahme bis zur unabhängigen Nachprüfung. Halte den sichtbaren Befund und die beurteilte Fassung fest. Das gilt auch bei direkten Änderungen. Nur der Code Reviewer gibt die technische Freigabe.

Unmittelbar vor dem Merge müssen aktueller PR-Head, unabhängige Review-Freigabe, erforderliche GitHub-Prüfungen und erfolgreiche Developer-Prüfevidenz denselben Gesamtstand tragen. Technische Dokumentation und Benutzerhandbuch müssen nach dem [Dokumentationsvertrag](documentation.md#nachweis-und-abschluss) für diesen Stand geeignet sein. Bestehende Branchschutzregeln bleiben verbindlich.

Ein neuer Head verlangt keine mechanische Wiederholung aller Prüfungen. Bei einem reinen Dokumentationsdelta können Developer-Ergebnisse für den letzten geprüften Code-Head weitergelten: Code-Head und neuer Head werden benannt, das Delta wird geprüft, und Code-, Konfigurations-, Build- und Testverträge müssen unverändert bleiben. Dies benötigt keinen weiteren Developer-Aufruf allein wegen neuer Dokumentationscommits. Ändert sich eine dieser Grundlagen oder ist ihre Wirkung unklar, liefert der Developer die konkret betroffenen Nachweise nach. Das unabhängige Review bestätigt immer den aktuellen vollständigen Head.

Developer und Reviewer verwenden [Testing](testing.md), vorhandene [Projektbefehle](../project/local-development.md) und passende Evidenz. Ausgeführte Befehle/Ergebnisse, übernommene Nachweise, Codeabgleich und reale Bedienprüfung werden unterschieden. Qualitätsnachweise autorisieren keine Veröffentlichung; externe Gates folgen [Governance](governance.md).

## Native GitHub-Zuordnung

Ein Story-Branch heißt `issue/<PROJECT_KEY>-<story>` und zielt mit genau einem PR auf `master`. `link-issue-branch.yml` reagiert auf `implementation-ready` beziehungsweise einen manuellen Aufruf mit Storynummer. Er prüft die Story direkt unter einem top-level Epic im selben Milestone, erstellt den Branch mit `createLinkedBranch` und prüft die native Development-Zuordnung. Ein vorhandener nicht zugeordneter Branch ist ein Fehler. Rechte: `contents: write`, `issues: write`.

`link-issue-pr.yml` prüft interne PRs zum Standardbranch (hier `master`) bei `opened`, `reopened`, `edited`, `synchronize` und `ready_for_review`. Die Story-Prüfung greift bei `issue/`-Branches, Schließverweisen sowie `Refs`, `Implements` oder `Documents` mit Ticketnummer. Reine Vorlagenpflege ohne Story-Bezug braucht keine Zuordnung.

Der PR schließt genau seine Story mit `Closes #<story>`, nennt genau ein Parent-Epic mit `Refs #<epic>`, hat die passende native Story-Zuordnung und keinen zweiten verknüpften PR für dieselbe Story. Technische Untertickets und `Implements`-Zeilen werden nicht verwendet. Dokumente sind Teil des einen Story-PRs; die [PR-Vorlage](../../.github/pull_request_template.md) enthält dessen Nachweise. Rechte des PR-Workflows: ausschließlich `contents: read`, `issues: read`, `pull-requests: read`.

Beide Workflows verwalten GitHub-Metadaten. Sie führen keine Produktbuilds, Produkttests oder Auslieferung aus; deren Anforderungen bleiben unabhängig davon bestehen. Die Vorlage konfiguriert keinen automatischen Merge. Ein eingeschränkter GitHub-Zugriff ist eine konkrete externe Grenze; lokale Ergebnisse bleiben bearbeitbar.

## GitHub-Einrichtung

Dieses Repository verwendet derzeit `master` als Default-Branch. Die übernommenen Workflows ermitteln den tatsächlichen Default-Branch über GitHub; eine Umbenennung ist nicht erforderlich. Für den Storyprozess braucht das Repository aktivierte Actions sowie `type:roadmap`, `type:epic`, `type:story` und `implementation-ready`. Milestones, Priorisierung und native Sub-Issues/Dependencies werden im tatsächlichen Backlog gepflegt. Kopieren der Vorlage erzeugt keine Tickets oder anderen externen Änderungen.

Beide Workflows verwenden das Repository des Ereignisses und die Repository-Variable `PROJECT_KEY` unter **Settings → Secrets and variables → Actions → Variables**; ohne Variable gilt hier `WOWVO`. Das Kürzel besteht aus Großbuchstaben und Ziffern und beginnt mit einem Buchstaben. Lege es vor dem ersten Story-Branch fest; ändere es bei bestehenden Branches nicht beiläufig. Die Zuordnung steht in [Projektidentität](../project/project-identity.md). Workflow- oder Containeränderungen sind für ein eigenes Kürzel nicht nötig.

## Zielabschluss und wiederkehrende Pflege

Ein Storyziel endet nach deren vollständigem Abschluss. Ein Epic endet, wenn alle erforderlichen Storybeiträge integriert, seine Akzeptanz am Zusammenspiel erfüllt und die Dokumentation aktuell sind. Ein Milestone endet nach seinen vollständigen Epics und erfüllter integrierter Release-Akzeptanz. Einzelne Story-/Epicziele lösen keinen zusätzlichen Releaseabschluss aus; eine eigene integrierte Abnahme erhält nur bei entsprechendem Umfang ein Epic. Es werden keine erfüllten Kriterien aus bloß geschlossenen Issues abgeleitet.

Die [regelmäßige Dokumentationspflege](documentation.md#umfang-und-wiederkehrende-pflege) wird mit der betroffenen Story und zum Epic-Abschluss möglichst mit dessen letzter Story integriert. Ein Merge löst keine zweite Dokumentationsrunde aus. Größere eigenständige Pflege erfolgt im ausdrücklich beauftragten Kontext beziehungsweise einer eigenen fachlich begründeten Story mit einem PR, nicht als zusätzlicher PR zur bereits abgeschlossenen Story.

Skill-Einrichtung und Wartung folgen ausschließlich [skills.md](skills.md); eine spätere Signal-Anbindung dem [Signal-Standard](signal-integration.md). Sie erzeugen weder zusätzliche Fachphasen noch künstliche Backlogelemente. Für alle Arbeiten gelten die feste [Containerbasis](local-development.md), gezieltes Kontextladen und die unveränderten nativen Goal-Grenzen.
