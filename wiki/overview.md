---
type: "Concept"
title: "wow-voiceover im Zusammenhang"
description: "Verbindet Produktarchitektur, Rollenprozess und die belegte Entwicklungsumgebung."
tags: ["project", "wow-voiceover"]
status: "stable"
scope: "project"
sources:
  - id: architecture
    resource: "project/architecture.md"
  - id: environment
    resource: "project/local-development.md"
  - id: penpot
    resource: "standards/penpot.md"
  - id: process
    resource: "standards/development-process.md"
  - id: adoption
    resource: "sources/repository-baseline.md"
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# wow-voiceover im Zusammenhang

[Projekt einrichten](project/project-initialization.md) · [Grunddesign](standards/grunddesign.md) · [Epic-Modus](project/epic-loop.md)

**wow-voiceover** erzeugt vertonte WoW-Dialoge und spielt sie als Addon ab. Die [Python-Generierung](project/architecture.md) liest MySQL-/VMaNGOS-Daten, ordnet NPC-Stimmen zu und ruft den getrennten TTS-Dienst auf. Das Vanilla-Datenmodul verbindet erzeugte Audiodateien und Lua-Lookups mit dem Player. Das [Benutzerhandbuch](project/user-manual.md) erklärt Einstieg und Bedienung.

## Von einer Änderung zum dokumentierten Bestand

Der aus der Vorlage übernommene Orchestrator koordiniert ausdrücklich beauftragte Entwicklungsgoals im Hauptchat. In Codex liefern sechs Fachrollen ihre Beiträge seriell: Product Owner, UX Designer, Tech Lead, Software Developer, Documentation Writer und Code Reviewer. In [OpenCode](project/opencode.md) können Aufgaben innerhalb der Story parallel laufen. Nutzerführung, visuelle Gestaltung und unabhängige Designprüfung haben eigene Rollen. Eine Story enthält Plan, Code, Tests und Dokumentation in einem PR. [Storyabschluss](concepts/story-delivery.md) erklärt das Zusammenspiel; [Entwicklungsprozess](standards/development-process.md) und [GitHub-Einrichtung](project/github-workflow.md) sind die maßgeblichen Detailseiten.

Direkte Analyse und ausdrücklich beauftragte Vorlagen-/Wikipflege bleiben direkte Aufträge. Es entstehen daraus keine künstlichen Tickets oder automatischen Goals.

## Tatsächliche Arbeitsumgebung

Der Python-3.10-Devcontainer behält sein Benutzer-Volume. Nach dem Rebuild stellt Docker-in-Docker im privilegierten Dev Container einen eigenen Docker-Daemon für [Penpot in OpenCode](standards/penpot.md) bereit. Erst `penpot_open` startet die Designdienste.

Starte MySQL über die bestehende Compose-Datei am Host. Der TTS-Server läuft separat. Feste Dienstadressen verhindern derzeit eine allein durch `.env` konfigurierbare Verbindung aus dem Container. [Projektentwicklung](project/local-development.md) beschreibt Befehle, Seiteneffekte und Prüfgrenzen.

Fragen, Bildwahl und Rückmeldungen gehören in den ursprünglichen OpenCode-Hauptchat. Fachrollen melden intern zurück. Erhalte bestehende Remote-Zugänge und private Kopplungen. In Codex bleibt der eigene Chat maßgeblich. Die [Umgebungssynthese](concepts/development-environment.md) beschreibt den Einsatz im Dev Container.

## Wissen und Evidenz

[Standards](standards/index.md) definieren Verfahren. [Projektseiten](project/index.md) dokumentieren Code, Konfiguration und Bedienung. GitHub enthält aktives Backlog, Release-Zuordnung und Status. Ein historischer Plan, vorhandene Client-TOCs oder ein erfolgreicher Syntaxcheck belegen keine funktionierende Retail-Unterstützung oder End-to-End-Generierung.

Neue Erkenntnisse werden nach dem [Wiki-Schema](schema.md) in Detailseiten, Quellen und abhängigen Synthesen fortgeschrieben. [Nachweise und Freigaben](concepts/evidence-and-publication.md) sowie [Qualität und Pflege](concepts/quality-and-maintenance.md) verbinden diese Regeln mit dem täglichen Änderungsprozess.
