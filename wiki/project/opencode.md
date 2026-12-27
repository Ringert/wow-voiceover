---
type: Project Context
title: OpenCode und Codex im Projekt
description: Zehn OpenCode-Rollen, Fast Mode, parallele Aufgaben und unabhängige Prüfung von Entwurf und Umsetzung im Unterschied zum seriellen Codex-Ablauf.
tags:
  - project
  - opencode
status: stable
scope: project
sources:
  - id: template
    resource: https://github.com/Ringert/Codex-Projektvorlage/tree/3e7f22d8c0ad41cc79ff7ae9e63f41922fabbc29
  - id: opencode-rollen
    resource: https://github.com/Ringert/Codex-Projektvorlage/tree/b86c3c419350d98d2aee38d5f0b3f64ed2d067fd/.opencode/agents
  - id: persistent
    resource: https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/variant.ts
  - id: opencode
    resource: ../../opencode.json
  - id: codex
    resource: ../../.codex/config.toml
  - id: workflow
    resource: ../standards/development-process.md
  - id: openchamber
    resource: ../../.devcontainer/opencode-shared-service/configure-openchamber.mjs
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T16:59:01Z"
---

# OpenCode und Codex in wow-voiceover

Beim [Epic-Refinement](../standards/development-process.md#epic-refinement-mit-oberfläche) verwendet UI in OpenCode [Penpot](../standards/penpot.md). Der separate Codex-Ablauf bleibt erhalten.

## Einstieg und Fast Mode

Der [Dev Container](../../.devcontainer/devcontainer.json) liefert OpenCode 2.6.7. OpenChamber und das Terminal verwenden denselben Dienst. Prüfe ihn mit `opencode service status`. Außerhalb des Containers brauchst du eine eigene OpenCode-Installation im `PATH`.

Nach dem Update wähle einmal **Dev Containers: Rebuild Container**. Der Container prüft beim Start die Remote-Einstellungen im vorhandenen Benutzer-Volume. Bei leerer oder fehlender `openchamber.apiUrl` setzt er `openchamber.useSharedOpenCodeService` auf `true` und `openchamber.opencodeBinary` auf `/usr/local/bin/opencode`. Eine eigene API-URL hat Vorrang. Um zum gemeinsamen Dienst zu wechseln, leere die URL in den Remote-Einstellungen und starte den Container neu.

VS Code vermerkt den ersten Installationsversuch schon vor dem Download. Fehlt OpenChamber danach in der Erweiterungsliste, entfernt der [Containerstart](../../.devcontainer/opencode-shared-service/configure-openchamber.mjs) beim nächsten Start nur den leeren Installationsmarker. Beim Verbinden holt VS Code die in `devcontainer.json` vorgesehenen Erweiterungen nach. Installierte Erweiterungen und das Benutzer-Volume bleiben erhalten. Bei einem abgebrochenen Erststart behebe die gemeldete Ursache und wähle **Dev Containers: Rebuild Container**. Prüfe danach OpenChamber unter den Erweiterungen im Container und `opencode service status` im Terminal.

Öffne das Projekt im Stammverzeichnis und wähle den Orchestrator im Hauptchat. Lade das Projekt nach einer Aktualisierung neu. Prüfe mit `opencode debug agents --standalone`, ob alle zehn [Projektrollen](../../.opencode/agents/) geladen sind. Für [OpenCode mit ChatGPT-Abo](https://learn.chatgpt.com/docs/sign-in-with-chatgpt) muss die Nutzung des Plans beim Verbinden erlaubt sein. Prüfe die Verfügbarkeit für das verbundene Konto in `/models`. Melde fehlende Modelle mit der betroffenen Rolle. Wechsle weder Anbieter noch Abrechnungsart.

Die [Rollen der Vorlage](https://github.com/Ringert/Codex-Projektvorlage/tree/b86c3c419350d98d2aee38d5f0b3f64ed2d067fd/.opencode/agents) verwenden diese OpenAI-Modelle. Die [Projektkonfiguration](../../opencode.json) fordert für alle drei Fast Mode über `serviceTier: priority` an.

| OpenCode-Rollen                                             | Modell        | Reasoning    |
| ----------------------------------------------------------- | ------------- | ------------ |
| Product Owner, UX Designer, UI Designer, Software Developer | GPT-6.3 Astra | `persistent` |
| Orchestrator, Project Setup                                 | GPT-6.3 Astra | `max`        |
| Code Reviewer                                               | GPT-6.3 Astra | `xhigh`      |
| Documentation Writer                                        | GPT-6.3 Astra | `high`       |
| Developer Assistant                                         | GPT-6.1 Sol   | `max`        |
| Design Reviewer                                             | GPT-6.2 Astra | `xhigh`      |

Die [bestehenden Codex-Profile](../../.codex/agents/) behalten ihre Modellwahl und die serielle Übergabe. In Codex gilt die [Projekteinstellung](../../.codex/config.toml) `service_tier = "priority"`. Codex muss die Projektkonfiguration als vertrauenswürdig laden. Die Verbindung muss das jeweilige Modell und Fast Mode unterstützen. Fast Mode kann mehr Credits verbrauchen. Bestehende Budgetgrenzen gelten weiter.

### Persistent

Product Owner, UX Designer, UI Designer und Software Developer starten neue Sitzungen mit `openai/gpt-6.3-astra#persistent`. Beim Fortsetzen derselben Rolle bleibt die gespeicherte Variante erhalten. Der Developer Assistant bleibt auf `max`.

Der zusätzliche Eintrag `disabled` in der Reasoning-Liste von GPT-6.3 Astra stellt in OpenCode die [Variante `persistent`](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/variant.ts#L119-L126) zur Auswahl. Sie weist die Rolle an, ihren Auftrag bis zum geprüften Ergebnis zu verfolgen. Zeitlimits, Auftragsgrenzen und Stopps gelten weiter.

## Werkzeuge für OpenCode

`npm run setup` startet in einem interaktiven Terminal die Rolle [Project Setup](../../.opencode/agents/project_setup.md) über den [lokalen Einstieg](../../tools/setup/initialize-project.mjs). Sie prüft den vorhandenen Projektstand und offene Einrichtungsschritte. [Projektentwicklung](local-development.md) und Container bleiben projektspezifisch. Die [Projekteinrichtung](project-initialization.md) klärt die Signal-Kopplung und die [Ralph-Voraussetzungen](epic-loop.md#einmal-vorbereiten). Sie startet Ralph nicht.

Prüfe vor der ersten Nutzung, ob OpenCode die [lokalen Skills](../../.opencode/skills/) für die Weitergabe von Aufträgen, systematische Fehlersuche und verhaltenserhaltendes Refactoring findet. Die [Auswahlregeln](../standards/skills.md) gelten für die fachliche Eignung. OpenCode verwendet seine eigenen Projektpfade. Der lokale Prüfstatus von Codex bleibt getrennt.

## Eine Story in OpenCode

Beachte die [Projektgrenzen](../../AGENTS.md) und den [Storyablauf](../standards/development-process.md#ablauf-einer-story). In OpenCode haben die folgenden Regeln für Rollen, Parallelität und Kommunikation Vorrang vor den seriellen Codex-Vorgaben.

1. Bearbeite genau eine Story. Der Orchestrator holt die fachlichen Grundlagen ein. Für offene Wege, Zustände und UI-Texte beauftragt er den [UX Designer](../standards/ux-designer.md). Bei unveränderter Wiederverwendung genügen die passende Referenz und die übliche UI-Prüfung.
2. Bei neuer oder geänderter Gestaltung erstellt der [UI Designer](../standards/ui-designer.md) einen gerenderten Entwurf. Der Orchestrator beauftragt getrennt davon den unbeteiligten [Design Reviewer](../standards/design-reviewer.md). Erst die unabhängige Designfreigabe der konkreten Entwurfsfassung erlaubt die Umsetzung der Ansicht.
3. Für die technische Planung beauftragt der Orchestrator den Software Developer nach dem [Auftrag des Tech Leads](../standards/tech-lead.md). Der Developer zeichnet die Entscheidung und den Plan in der Story auf. In Codex bleibt der Tech Lead eine eigene Rolle.
4. Erst nach den geforderten Grundlagen vergibt der Orchestrator `implementation-ready`. Der Developer setzt die Story in einem Branch mit einem PR nach `master` um. Der Documentation Writer prüft im selben PR die technische Dokumentation und das Handbuch. Für beide hält er fest, was er aktualisiert hat oder warum der bisherige Stand ausreicht. Nenne bei jeder Rückgabe Ergebnis, Stand, Nachweise, offene Fragen und den nächsten Schritt.
5. Der Orchestrator lässt den aktuellen vollständigen Head unabhängig vom Code Reviewer prüfen. Bei neuer oder geänderter Gestaltung bewertet der Design Reviewer zusätzlich die gerenderte Umsetzung am aktuellen Head gegen den freigegebenen Entwurf. Beide Urteile müssen vor der Integration zum selben Head gehören. Alle Merge- und Freigabevorgaben bleiben in Kraft.
6. Ein Veto oder eine offene Designprüfung blockiert den jeweiligen Schritt. Der Orchestrator veranlasst die Korrektur oder fordert fehlende Belege ein und beauftragt die unabhängige Nachprüfung. Halte Entwurfsfassung bzw. volle Head-SHA, Urteil und Belege in Story und PR fest. Für [direkte Aufträge](../standards/ui-ux.md#unabhängiges-design-review) ohne Ticket oder PR dient der Hauptchat als Nachweis.
7. OpenCode nutzt nach dem Container-Rebuild die [Signal-Bridge](../standards/signal-integration.md) aus dem Image. Nur der ursprüngliche Hauptchat koppelt sie auf Wunsch und prüft die Projektgruppe. Ohne Kopplung bleiben gewöhnliche Rückfragen im Hauptchat. Die Bildwahl und die erste Ralph-Übergabe warten auf den geprüften Kanal. Die Codex-Konfiguration bleibt getrennt.

### Unabhängige Untersuchungen

Prüfe bei einer komplexen Aufgabe selbstständig, welche Beiträge unabhängig voneinander sind. Trenne sie nur, wenn das die Lieferung beschleunigt oder die Prüfung verbessert. Jede Übergabe enthält Frage, Stand, Zuständigkeit und erwarteten Beleg. Für kleine Änderungen reicht häufig ein Bearbeiter.

| Auftraggeber          | Gleichzeitige direkte Aufträge je Sitzung | Zuständige Rollen                                                                                                 |
| --------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Orchestrator          | 5                                         | Product Owner, UX Designer, UI Designer, Design Reviewer, Software Developer, Documentation Writer, Code Reviewer |
| Software Developer    | 3                                         | Je eine Sitzung der technischen Hilfsrolle `developer_assistant` pro Teilfrage                                    |
| Project Setup         | 1                                         | Product Owner, UX Designer, UI Designer, Design Reviewer, Software Developer, Code Reviewer                       |
| Weitere Projektrollen | 0                                         | Bedarf über den Auftraggeber melden                                                                               |

Die [technische Hilfsrolle](../../.opencode/agents/developer_assistant.md) kann etwa die Fehlerursache eingrenzen, Testcode in der Antwort entwerfen oder API-Aufrufer untersuchen. Der Developer beurteilt die Ergebnisse, integriert die Änderungen und führt die Tests aus. Bei überlappenden Schreibbereichen arbeitet jeweils nur eine Rolle. Das unabhängige Urteil zum fertigen Head holt der Orchestrator beim unbeteiligten Code Reviewer ein.

Verwende für jede Übergabe [Promptinator](#aufträge-mit-promptinator). Überlasse die Modellwahl dem Rollenprofil. Verwende eine zurückgegebene `sessionID` nur für die Fortsetzung desselben Auftrags mit derselben Rolle. Stelle unabhängige Anfragen parallel. Bei voller Belegung warte auf die nächste Rückmeldung oder bearbeite andere Teile des laufenden Auftrags selbst. Starte keine Ausweichsitzung. Engere Projekt-, Kosten- und Laufgrenzen haben Vorrang.

#### Technische Grenzen

Die [Projektkonfiguration](../../opencode.json) erlaubt allen Agenten sämtliche Werkzeuge ohne Rückfrage. Die [Rollenprofile](../../.opencode/agents/) beschreiben, wer welche Aufgabe übernimmt. Die [Delegationstiefe](https://opencode.ai/docs/config/#subagent-depth) liegt bei zwei. Das [lokale OpenCode-Plugin](../../tools/quality/delegation/index.mjs) begrenzt die direkten Hintergrundaufträge pro Elternsitzung beim Aufruf von `subagent`. Es reserviert Plätze während des Starts und liest den Stand der Kind-Sitzungen einschließlich weiterer Ergebnisseiten. Ein laufender Auftrag belegt seinen Platz auch nach der ersten Werkzeugantwort. Bei unklarem Sitzungsstand wird der neue Auftrag abgelehnt.

Die Begrenzung gilt in der OpenCode-Instanz mit geladenem Plugin. Getrennte Hauptchats, weitere Rechner und das Gesamtbudget liegen außerhalb dieser Zählung. Bei einem Ladefehler keine parallelen Aufträge erteilen. Mit `opencode debug agents --standalone` lassen sich die geladenen Rollen anzeigen. Der [Werkzeugablauf in OpenCode 2.6.7](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/tool/plugin/subagent.ts), die [Sitzungszeiten](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/schema/src/session.ts) und die [Server-Hooks](https://opencode.ai/docs/build/plugins/server) bilden die Grundlage.

### Aufträge mit Promptinator

Wer einem anderen Agenten Arbeit überträgt, wendet vor dem Versand selbst den Projektskill [`@promptinator`](../../.opencode/skills/promptinator/SKILL.md) im Modus **Promptverbesserung** an. Das gilt beim Start einer Fachrolle sowie bei neuen oder korrigierten Aufträgen an ihre bestehende Sitzung. Eine reine Statusabfrage erteilt keinen Arbeitsauftrag.

1. Bestimme, welches Ergebnis der Empfänger liefern soll, welche Entscheidung er selbst treffen darf und woran du die Lieferung prüfen wirst. Stelle aus dem aktuellen Nutzerauftrag und den belegten Projektquellen die dafür wirksamen Anforderungen, Korrekturen und Grenzen zusammen.
2. Arbeite mit Promptinator daraus **einen direkt ausführbaren Auftrag** für einen Empfänger ohne bisherigen Chatverlauf aus. Nenne Rolle, Ziel, nötigen Ausgangsstand und konkrete Arbeitsschritte. Gib die relevanten Eingaben mit oder verweise auf die genaue, für diesen Empfänger erreichbare Fassung. Kennzeichne Annahmen und Quellmaterial. Benenne erlaubte Änderungen, zu erhaltende Verträge, einen aussagekräftigen Prüffall und die erwartete Rückgabe. Bei einer Wiederaufnahme gehören der bereits belegte Stand und die noch offene Aufgabe in den Prompt. [Anleitung für eigenständige Übergaben](../../.opencode/skills/promptinator/references/standalone-prompts.md)
3. Lies die Fassung aus Sicht des Empfängers. Gleiche sie mit dem Auftrag ab und korrigiere fehlende Voraussetzungen, veraltete Entscheidungen und unbelegte Zusätze. Sende **genau den fertigen Prompt** im Nachrichtenfeld des Agentenaufrufs. Der Entwurf und die Anweisung, ihn zu verbessern, gehören zur Arbeit des Absenders. Verwende Promptinator dafür im eigenen Kontext. Falls der Skill im Katalog fehlt, öffne die mitgelieferte `SKILL.md` über den direkten Verweis und wende sie an.
