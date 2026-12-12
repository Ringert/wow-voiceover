---
type: Project Context
title: OpenCode und Codex im Projekt
description: Auswahl der Projektrollen, Fast Mode, technische Planung und unabhängige Prüfung innerhalb einer Story.
tags:
  - project
  - opencode
status: stable
scope: project
sources:
  - id: template
    resource: https://github.com/Ringert/Codex-Projektvorlage/tree/3e7f22d8c0ad41cc79ff7ae9e63f41922fabbc29
  - id: opencode
    resource: ../../opencode.json
  - id: codex
    resource: ../../.codex/config.toml
  - id: workflow
    resource: ../standards/development-process.md
generated:
  by: codex
  at: '2026-12-12T22:31:09Z'
---
# OpenCode und Codex in wow-voiceover

## Einstieg und Fast Mode

Öffne das Projekt im Stammverzeichnis mit OpenCode 2.4.2 und wähle den Orchestrator im Hauptchat. Nach einer Aktualisierung lade das Projekt neu. Prüfe mit `opencode debug agents --standalone` die sieben Rollen und mit `node --test tools/quality/test/*.test.mjs` die Regeln. Die [Vorlage 3e7f22d](https://github.com/Ringert/Codex-Projektvorlage/tree/3e7f22d8c0ad41cc79ff7ae9e63f41922fabbc29) ergänzt die Agenten, die Delegationsprüfung und die zugehörigen Skills. Der [lokale Entwicklungsablauf](local-development.md) und die Container bleiben projektspezifisch.

Die [OpenCode-Konfiguration](../../opencode.json) fordert für alle Projektrollen GPT-6.3 Astra mit `serviceTier: priority` an. In Codex gilt für die [bestehenden Profile](../../.codex/agents/) die [Projekteinstellung](../../.codex/config.toml) `service_tier = "priority"`. Codex muss die Projektkonfiguration als vertrauenswürdig laden. Die genutzte Verbindung muss Modell und Fast Mode unterstützen. Fast Mode kann mehr Credits verbrauchen. Bestehende Budgetgrenzen gelten weiter.

| Rolle | Reasoning |
| --- | --- |
| Orchestrator, Software Developer, technische Hilfsrolle in OpenCode | `max` |
| Product Owner, UX Designer, Code Reviewer, Tech Lead in Codex | `xhigh` |
| Documentation Writer | `high` |

## Werkzeuge für OpenCode

Prüfe vor der ersten Nutzung, ob OpenCode die [lokalen Skills](../../.opencode/skills/) für die Weitergabe von Aufträgen, systematische Fehlersuche und verhaltenserhaltendes Refactoring findet. Die [Auswahlregeln](../standards/skills.md) gelten für die fachliche Eignung. OpenCode verwendet seine eigenen Projektpfade. Der lokale Prüfstatus von Codex bleibt getrennt.

## Eine Story in OpenCode

Beachte die [Projektgrenzen](../../AGENTS.md) und den [Storyablauf](../standards/development-process.md#ablauf-einer-story). In OpenCode haben die folgenden Regeln für Rollen, Parallelität und Kommunikation Vorrang vor den seriellen Codex-Vorgaben.

1. Bearbeite genau eine Story. Der Orchestrator holt die fachlichen Grundlagen und bei UI-Arbeit die Gestaltung ein. Für die technische Planung beauftragt er den Software Developer nach dem [Auftrag des Tech Leads](../standards/tech-lead.md). Der Developer zeichnet die Entscheidung und den Plan in der Story auf. In Codex bleibt der Tech Lead eine eigene Rolle.
2. Erst nach den geforderten Grundlagen vergibt der Orchestrator `implementation-ready`. Der Developer setzt die Story in einem Branch mit einem PR nach `master` um. Der Documentation Writer prüft im selben PR die technische Dokumentation und das Handbuch. Für beide hält er fest, was er aktualisiert hat oder warum der bisherige Stand ausreicht. Nenne bei jeder Rückgabe Ergebnis, Stand, Nachweise, offene Fragen und den nächsten Schritt.
3. Der Orchestrator lässt den aktuellen vollständigen Head unabhängig vom Code Reviewer prüfen. Bei Korrekturen aktualisiert der Developer die Nachweise. Alle Merge- und Freigabevorgaben bleiben in Kraft.
4. Rückfragen in OpenCode bleiben im Hauptchat. Diese Übernahme startet keine Dienste, koppelt kein Konto und richtet in OpenCode keine Signal-Bridge ein. Die bisherigen Codex-Einstellungen bleiben für Signal maßgeblich.

### Unabhängige Untersuchungen

Prüfe bei einer komplexen Aufgabe selbstständig, welche Beiträge unabhängig voneinander sind. Trenne sie nur, wenn das die Lieferung beschleunigt oder die Prüfung verbessert. Jede Übergabe enthält Frage, Stand, Zuständigkeit und erwarteten Beleg. Für kleine Änderungen reicht häufig ein Bearbeiter.

| Auftraggeber          | Gleichzeitige direkte Aufträge je Sitzung | Erlaubte Ziele                                                                      |
| --------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------- |
| Orchestrator          | 5                                         | Product Owner, UX Designer, Software Developer, Documentation Writer, Code Reviewer |
| Software Developer    | 3                                         | Je eine Sitzung der technischen Hilfsrolle `developer_assistant` pro Teilfrage      |
| Weitere Projektrollen | 0                                         | Bedarf über den Auftraggeber melden                                                 |

Die [technische Hilfsrolle](../../.opencode/agents/developer_assistant.md) nutzt `read`, `glob` und `grep`. Sie kann etwa die Fehlerursache eingrenzen, Testcode in der Antwort entwerfen oder API-Aufrufer untersuchen. Der Developer beurteilt die Ergebnisse, integriert die Änderungen und führt die Tests aus. Bei überlappenden Schreibbereichen arbeitet jeweils nur eine Rolle. Das unabhängige Urteil zum fertigen Head holt der Orchestrator beim unbeteiligten Code Reviewer ein.

Verwende für jede Übergabe [Promptinator](#aufträge-mit-promptinator). Überlasse die Modellwahl dem Rollenprofil. Verwende eine zurückgegebene `sessionID` nur für die Fortsetzung desselben Auftrags mit derselben Rolle. Stelle unabhängige Anfragen parallel. Bei voller Belegung warte auf die nächste Rückmeldung oder bearbeite andere Teile des laufenden Auftrags selbst. Starte keine Ausweichsitzung. Engere Projekt-, Kosten- und Laufgrenzen haben Vorrang.

#### Technische Grenzen

Die [Projektkonfiguration](../../opencode.json) setzt die [Delegationstiefe](https://opencode.ai/docs/config/#subagent-depth) auf zwei. Die [Rollenprofile](../../.opencode/agents/) legen die zulässigen Zielrollen fest. Das [lokale OpenCode-Plugin](../../tools/quality/delegation/index.mjs) begrenzt die direkten Hintergrundaufträge pro Elternsitzung beim Aufruf von `subagent`. Es reserviert Plätze während des Starts und liest den Stand der Kind-Sitzungen einschließlich weiterer Ergebnisseiten. Ein laufender Auftrag belegt seinen Platz auch nach der ersten Werkzeugantwort. Bei unklarem Sitzungsstand wird der neue Auftrag abgelehnt.

Die Begrenzung gilt in der OpenCode-Instanz mit geladenem Plugin. Getrennte Hauptchats, weitere Rechner und das Gesamtbudget liegen außerhalb dieser Zählung. Bei einem Ladefehler keine parallelen Aufträge erteilen. Prüfe `opencode debug agents --standalone` und `node --test tools/quality/test/*.test.mjs`. Der [Werkzeugablauf in OpenCode 2.4.2](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/core/src/tool/plugin/subagent.ts), die [Sitzungszeiten](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/schema/src/session.ts) und die [Server-Hooks](https://opencode.ai/docs/build/plugins/server) bilden die Grundlage. Bei einem OpenCode-Update auch den Start und die Wiederfreigabe mit einem lokalen Testprovider prüfen.

### Aufträge mit Promptinator

Wer einem anderen Agenten Arbeit überträgt, wendet vor dem Versand selbst den Projektskill [`@promptinator`](../../.opencode/skills/promptinator/SKILL.md) im Modus **Promptverbesserung** an. Das gilt beim Start einer Fachrolle sowie bei neuen oder korrigierten Aufträgen an ihre bestehende Sitzung. Eine reine Statusabfrage erteilt keinen Arbeitsauftrag.

1. Bestimme, welches Ergebnis der Empfänger liefern soll, welche Entscheidung er selbst treffen darf und woran du die Lieferung prüfen wirst. Stelle aus dem aktuellen Nutzerauftrag und den belegten Projektquellen die dafür wirksamen Anforderungen, Korrekturen und Grenzen zusammen.
2. Arbeite mit Promptinator daraus **einen direkt ausführbaren Auftrag** für einen Empfänger ohne bisherigen Chatverlauf aus. Nenne Rolle, Ziel, nötigen Ausgangsstand und konkrete Arbeitsschritte. Gib die relevanten Eingaben mit oder verweise auf die genaue, für diesen Empfänger erreichbare Fassung. Kennzeichne Annahmen und Quellmaterial. Benenne erlaubte Änderungen, zu erhaltende Verträge, einen aussagekräftigen Prüffall und die erwartete Rückgabe. Bei einer Wiederaufnahme gehören der bereits belegte Stand und die noch offene Aufgabe in den Prompt. [Anleitung für eigenständige Übergaben](../../.opencode/skills/promptinator/references/standalone-prompts.md)
3. Lies die Fassung aus Sicht des Empfängers. Gleiche sie mit dem Auftrag ab und korrigiere fehlende Voraussetzungen, veraltete Entscheidungen und unbelegte Zusätze. Sende **genau den fertigen Prompt** im Nachrichtenfeld des Agentenaufrufs. Der Entwurf und die Anweisung, ihn zu verbessern, gehören zur Arbeit des Absenders. Verwende Promptinator dafür im eigenen Kontext. Falls der Skill im Katalog fehlt, öffne die mitgelieferte `SKILL.md` über den direkten Verweis und wende sie an.
