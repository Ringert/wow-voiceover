---
type: "Concept"
title: "Arbeitsumgebung und Projektbetrieb"
description: "Verbindet vorhandenen Python-Container, getrennte Dienste und bewusste Werkzeugausführung."
tags: ["project", "wow-voiceover"]
status: "stable"
scope: "project"
sources:
  - id: environment
    resource: "../standards/local-development.md"
  - id: project
    resource: "../project/local-development.md"
  - id: signal
    resource: "../standards/signal-integration.md"
  - id: adoption
    resource: "../sources/repository-baseline.md"
  - id: mobile
    resource: ../project/opencode-mobile.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-30T04:56:43Z"
---

# Arbeitsumgebung und Projektbetrieb

Im eigenen Projekt startet `npm run setup` die [Einrichtung](../project/project-initialization.md) mit Bestandsabgleich, Zugängen, Design und Testweg. Nach der Übernahme den Dev Container mit unverändertem Home-Volume neu bauen. Die [Ralph-Übergabe](../project/epic-loop.md) unterliegt den Projektfreigaben und startet keine Entwicklung.

Die [lokale Entwicklungsregel](../standards/local-development.md) trennt feste Arbeitsbasis und Produktbetrieb. Hier ist die Arbeitsbasis der vorhandene Python-3.10-Devcontainer. Er enthält Projektbibliotheken und Entwicklungswerkzeuge sowie Docker-in-Docker für Penpot. Synthese und Modellbetrieb finden ausschließlich im separaten TTS-Webservice statt; die Arbeitsumgebung benötigt dafür weder Modellbibliotheken noch GPU-Konfiguration. Die [Projektanleitung](../project/local-development.md) ist für konkrete Pfade und Befehle maßgeblich.

## Start und Zugriff

Das Öffnen des Containers startet weder MySQL noch TTS oder Audiogenerierung. `docker compose up -d` wird auf dem Host aus dem Checkout ausgeführt und startet ausschließlich MySQL. Der bestehende Port 3306 und feste Containername sind dokumentierter Altbestand. Neue Dienste folgen den gemeinsamen Port-/Restart-Grenzen.

Die TTS-Adresse ist über `.env` konfigurierbar; die MySQL-Adresse bleibt fest codiert. Deshalb ist die manuell gestartete Datenbank am Host nicht automatisch aus dem Arbeitscontainer erreichbar. Ein Konfigurationsfile oder installiertes Paket belegt keine funktionierende Ende-zu-Ende-Kette. Reale Verbindung und Generierung erhalten eigene Nachweise.

## Werkzeuge und Zustand

[Penpot](../standards/penpot.md) läuft bei Gestaltungsaufträgen im inneren Docker-Daemon mit eigenem Editor und MCP-Server. Die Dienste starten erst beim Öffnen einer App-Datei. Die [Entwürfe](../../mockups/README.md) können alle Beteiligten unabhängig davon in GitHub ansehen.

Nur Codex-Login-Port 1455 ist fest weitergeleitet. Home-Volume und MySQL-Volume halten unterschiedliche Zustände; Persistenz ist kein Backup. Persönliche Anmeldungen verbleiben außerhalb des Checkouts. Rebuild, Kontozugang und tatsächliche Editorfunktion sind getrennte Prüfgegenstände.

Der [Skill-Standard](../standards/skills.md) fordert konkrete Abdeckung statt vorsorglicher Installationen. Für Workflowtests wird bei Bedarf Node.js in der laufenden Umgebung genutzt; das macht Node nicht zum Produktstack. Produktprüfungen benötigen die jeweils passenden Python-/MySQL-/WoW-Komponenten.

Fragen, Bildwahl und Rückmeldungen gehören in den ursprünglichen OpenCode-Hauptchat. Fachrollen melden intern zurück. Erhalte bestehende Remote-Zugänge und private Kopplungen. In Codex bleibt der eigene Chat maßgeblich. [Einrichtung und spätere Änderungen](../project/project-initialization.md) erfolgen mit `npm run setup`. [Mobile Geräte](../../README.md#windows-und-handy-verbinden) können denselben Chat öffnen. Die [iPhone-Probe](../project/opencode-mobile.md) prüft den Zugang zur Frage am Sperrbildschirm. **Always Notify** gilt pro Chat.
