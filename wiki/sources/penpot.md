---
type: Source Summary
title: Penpot Self-Hosting und MCP
description: Belegt den lokalen Editor, die Verbindung zum MCP-Plugin und die Versionsgrenzen des Imports und Exports.
tags: [sources, penpot, mcp]
status: stable
scope: shared
sources:
  - id: compose
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/docker/images/docker-compose.yaml
  - id: plugin
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/mcp/README.md
  - id: editor
    resource: https://help.penpot.app/mcp/#keep-the-penpot-tab-active
  - id: api
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/plugins/libs/plugin-types/index.d.ts
  - id: tokens
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/frontend/src/app/main/data/workspace/tokens/library_edit.cljs
  - id: libraries
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/frontend/src/app/main/data/workspace/libraries.cljs
  - id: propagation
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/frontend/src/app/main/data/workspace/tokens/propagation.cljs
  - id: text
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/frontend/src/app/main/ui/workspace/shapes/text/viewport_texts_html.cljs
  - id: archive
    resource: https://github.com/penpot/penpot/blob/4651a5962ffe83925d775d1b80af4e702e9fab81/backend/src/app/rpc/commands/binfile.clj
  - id: opencode
    resource: https://opencode.ai/docs/mcp-servers
  - id: client
    resource: https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/mcp/client.ts
  - id: local
    resource: ../../tools/penpot/compose.yaml
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-26T10:54:20Z"
---

# Penpot Self-Hosting und MCP

Penpot 2.20.0 liefert [Compose-Dienste](https://github.com/penpot/penpot/blob/2.20.0/docker/images/docker-compose.yaml) und einen [MCP-Server mit Editor-Plugin](https://github.com/penpot/penpot/blob/2.20.0/mcp/README.md). Der Server leitet Gestaltungsbefehle an das verbundene Plugin weiter. Die [Penpot-Hilfe](https://help.penpot.app/mcp/#keep-the-penpot-tab-active) (Abruf 26. Dezember 2026) beschreibt, weshalb der Editor währenddessen aktiv bleiben muss. Diese Aufgabe übernimmt in der Vorlage Chromium im Container.

Die [Plugin-API](https://github.com/penpot/penpot/blob/2.20.0/plugins/libs/plugin-types/index.d.ts) bietet unter anderem Seiten, Boards, Text, Komponenten und Tokens. Das [Plugin](https://github.com/penpot/penpot/blob/2.20.0/mcp/packages/plugin/src/task-handlers/ExecuteCodeTaskHandler.ts) wartet im geöffneten Arbeitsbereich nach erfolgreicher Ausführung auf das Speichern.

Penpot stößt den [Bibliotheksabgleich](https://github.com/penpot/penpot/blob/2.20.0/frontend/src/app/main/data/workspace/libraries.cljs) fünf Sekunden nach der letzten Katalogänderung an. Die Aktivierung eines Themes oder Sets löst das [Anwenden der aktiven Werte](https://github.com/penpot/penpot/blob/2.20.0/frontend/src/app/main/data/workspace/tokens/library_edit.cljs) auf die Ebenen aus. Dabei [entfernt Penpot die Textpositionen](https://github.com/penpot/penpot/blob/2.20.0/frontend/src/app/main/data/workspace/tokens/propagation.cljs) auf inaktiven Seiten. Beim Öffnen [berechnet der Editor fehlende Positionen neu](https://github.com/penpot/penpot/blob/2.20.0/frontend/src/app/main/ui/workspace/shapes/text/viewport_texts_html.cljs). `penpot_apply_tokens` berücksichtigt die Verzögerung, verwendet die bestehende Auswahl und öffnet dafür auch Seiten mit Text. Vor der Übergabe prüft der Adapter zusätzlich, ob die Dateirevision während des Exports gleich geblieben ist.

Die [OpenCode-Dokumentation](https://opencode.ai/docs/mcp-servers) (Abruf 26. Dezember 2026) und der [Client 2.6.7](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/mcp/client.ts) beschreiben lokale stdio-Server und die Sitzungszuordnung per `ai.opencode/sessionID`. Die [Projektkonfiguration](../../opencode.json) registriert einen lokalen Adapter. Er nutzt das im [Containerimage](../../.devcontainer/Dockerfile) installierte MCP-SDK, `fflate` für Archive und `sharp` für Bilder aus dem [Werkzeugpaket](../../tools/runtime/package.json). Bildwahl und Screenshots gehen über den [OpenCode-Hauptchat](../standards/penpot.md#spontane-screenshots-im-hauptchat).

Der [lokale Ablauf](../standards/penpot.md) automatisiert Anmeldung, Dateiauswahl und Plugin-Verbindung im internen Netz. Diese Automatisierung, die Board-Namen und die Git-Galerie sind Entscheidungen der Vorlage. Der Browser greift auf interne Methoden von Penpot 2.20.0 zu, darunter [Import und Export](https://github.com/penpot/penpot/blob/2.20.0/backend/src/app/rpc/commands/binfile.clj). Deren JSON- und Ereignisformate, Editor-Bedienelemente, der Aufbau des nativen ZIP-Exports und die Playwright-Installation im Exporter-Image können sich ändern. Die MCP-Schnittstelle allein sichert diese Details nicht zu.

Bei einem Versionswechsel die zusammengehörigen Penpot-Images gemeinsam prüfen: frisches Konto, lokale Wiederaufnahme, Bearbeitung per MCP, mehrere Seiten mit Komponente und Token, PNG-Export, nativer Export und Import in ein leeres Projekt. Öffne eine frühere Galerie und vergleiche die gerenderten Boards nach dem Import. Ändere in einer Kopie eine gemeinsame Farbe und prüfe ihre Wirkung auf allen betroffenen Seiten. Prüfe den Abbruch bei geänderter Quelle, das Beenden ohne Volumenverlust und den unveränderten Anwendungsstart.
