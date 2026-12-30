---
type: Reference
title: Signal in Altprojekten
description: Historische Bridge und Schutz bestehender Zugänge beim Wechsel zu OpenCode.
tags: [signal, migration]
status: deprecated
scope: shared
sources:
  - id: previous
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/a0d49aa95c7ab008c66ea89b034ceeac7c4d000d/wiki/standards/signal-integration.md
  - id: current
    resource: ../project/ralph.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-29T11:48:08Z"
---

# Signal in Altprojekten

Der [frühere Signal-Skill](https://github.com/Ringert/Codex-Projektvorlage/blob/a0d49aa95c7ab008c66ea89b034ceeac7c4d000d/.opencode/skills/signal-communication/SKILL.md) bleibt zusammen mit seinem damaligen Laufzeitstand verfügbar.

Der [frühere Vertrag](https://github.com/Ringert/Codex-Projektvorlage/blob/a0d49aa95c7ab008c66ea89b034ceeac7c4d000d/wiki/standards/signal-integration.md) dokumentiert die damalige Signal-Bridge. Die aktuelle Vorlage nutzt [OpenCode für Rückfragen und Testfeedback](../project/ralph.md#rückfragen-und-feedback). Für Setup, Designwahl und Ralph ist keine Signal-Kopplung erforderlich.

Vor einer Umstellung prüfe im jeweiligen Altprojekt offene Fragen, Freigaben, laufende Aufträge und die benutzten Zugänge. Sichere privaten Zustand und Kopplungen getrennt vom Repository. Ein Rebuild mit der neuen Laufzeit kann die bisherige Bridge unzugänglich machen. Bis zum erfolgreichen iPhone-Endtest und einer ausdrücklichen Umstellungsentscheidung bleiben Altprojekte und private Bridge erhalten. Keine ungeprüfte Abschaltung, Löschung oder erneute Auswertung alter Nachrichten als Freigaben.
