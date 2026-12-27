---
type: Playbook
title: Projekt-Setup und Ralph
description: Vorhandene Arbeit erhalten und die Projekteinrichtung nach dem Container-Update fortsetzen.
tags: [setup, ralph, opencode]
status: stable
scope: project
sources:
  - id: starter
    resource: ../../tools/setup/initialize-project.mjs
  - id: journal
    resource: ../../tools/ralph/cli.mjs
  - id: limits
    resource: ../../AGENTS.md
  - id: template
    resource: https://github.com/Ringert/Codex-Projektvorlage/tree/d21b2a99ed83c780c9b5c70c06e61a466f9ba4f6
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# Projekt-Setup und Ralph

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Der Werkzeugstand stammt aus der [Vorlage `d21b2a9`](https://github.com/Ringert/Codex-Projektvorlage/tree/d21b2a99ed83c780c9b5c70c06e61a466f9ba4f6). Der Dev Container enthält die OpenCode-Bridge. Baue ihn nach der Übernahme einmal neu und erhalte das Home-Volume. Die erste Nutzung kann das Signal-Datenbankschema aktualisieren. Die [Signal-Anleitung](../standards/signal-integration.md) beschreibt die Voraussetzungen.

Mit `npm run setup` prüfst du den [bisherigen Stand](project-initialization.md). Der Chat klärt den nächsten Schritt und legt lokale Zusammenfassungen unter `.local/tools/setup/TODO.md` ab. Projekt-SSH, GitHub-App, Schutzregeln, Signal und ausgewählte Testwege brauchen eigene Nachweise. [Ersteinrichtung](erste-einrichtung.md) · [Epic-Modus](epic-loop.md) · [Wiederanlauf](../../tools/ralph/README.md#neustart-und-wiederanlauf)
