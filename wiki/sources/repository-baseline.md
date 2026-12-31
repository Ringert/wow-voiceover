---
type: "Source Summary"
title: "Übernahme der Codex-Projektvorlage"
description: "Fixiert die gelesene Vorlage und die bewussten Anpassungen an das vorhandene Projekt."
tags: ["wiki", "wow-voiceover"]
status: "stable"
scope: "wiki"
sources:
  - id: template
    resource: "https://github.com/Ringert/Codex-Projektvorlage/tree/b001e1b700d75aa0f31f6ced84381ba194b79582"
  - id: template-v4
    resource: "https://github.com/Ringert/Codex-Projektvorlage/tree/1fe918f7b08464855e54bfa8561648657c75f392"
  - id: project
    resource: "wow-voiceover-codebase.md"
  - id: fork
    resource: "../../tools/ralph/test/fork.test.mjs"
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-31T06:48:29Z"
---

# Übernahme der Codex-Projektvorlage

## Projektvorlage 4.0

Ausgangspunkt für das nächste Update ist [main `1fe918f7b084`](https://github.com/Ringert/Codex-Projektvorlage/tree/1fe918f7b08464855e54bfa8561648657c75f392). Die Übernahme umfasst [PR #50](https://github.com/Ringert/Codex-Projektvorlage/pull/50), [PR #51](https://github.com/Ringert/Codex-Projektvorlage/pull/51) zur Journalzuordnung und Push-Auswahl sowie [PR #52](https://github.com/Ringert/Codex-Projektvorlage/pull/52) zum Chat auf älteren Branches und zur Profilübernahme, jeweils abgeglichen mit dem bisherigen Stand [`a0d49aa95c7a`](https://github.com/Ringert/Codex-Projektvorlage/tree/a0d49aa95c7ab008c66ea89b034ceeac7c4d000d). Die folgenden Angaben zur Erstübernahme sind historisch. [PR #54](https://github.com/Ringert/Codex-Projektvorlage/pull/54) ergänzt die optionale [iPhone-Probe](../project/opencode-mobile.md) im Setup. Mit [PR #55](https://github.com/Ringert/Codex-Projektvorlage/pull/55) entfallen die gemeinsamen Vorlagentests. [PR #56](https://github.com/Ringert/Codex-Projektvorlage/pull/56) trennt im Epic-Modus den Neuanfang auf einem frischen Branch vom Verzicht auf das ganze Ticket. [PR #57](https://github.com/Ringert/Codex-Projektvorlage/pull/57) präzisiert den Einstieg. [PR #58](https://github.com/Ringert/Codex-Projektvorlage/pull/58) berücksichtigt geänderte Inhaberhinweise, unterbrochene Entscheidungen und private Belege der Vorgänger. [PR #59](https://github.com/Ringert/Codex-Projektvorlage/pull/59) bezieht spätere Korrekturen bis zur Übergabe ein und prüft die Belege im laufenden Journal.

Der Fork behält Python 3.10, Lua, Host-Compose, Home-Volume, die Projekt-App, [Story-Verknüpfung auf `master`](../project/github-workflow.md), Release-Workflows und Codex-Rollen. Das [Setup](../project/project-initialization.md) verwendet OpenCode. [Ralph](ralph.md) bleibt deaktiviert. `automation` enthält keine neuen Ziele. Die [alte Bridge](../standards/signal-integration.md) bleibt isoliert.

Die beiden [Prüfungen des öffentlichen Forks](../../tools/ralph/test/fork.test.mjs) bleiben erhalten. `node --test tools/ralph/test/fork.test.mjs` prüft das Profil auf `master` und die Sperre des Epic-Modus.

## Herkunft und Fassung

Die Quelle ist [Ringert/Codex-Projektvorlage](https://github.com/Ringert/Codex-Projektvorlage), gelesen am **20. September 2026** über einen separaten Git-Checkout. Übernommener Stand: [`b001e1b700d75aa0f31f6ced84381ba194b79582`](https://github.com/Ringert/Codex-Projektvorlage/tree/b001e1b700d75aa0f31f6ced84381ba194b79582). Die Originale bleiben über diese feste Revision abrufbar. Ein später geänderter Vorlagen-HEAD ändert die hiesigen Regeln nicht automatisch.

Die gemeinsame Wiki-Struktur folgt den von der Vorlage mitgelieferten [LLM-Wiki-](llm-wiki.md) und [OKF-Quellen](open-knowledge-format.md). Deren ältere Quellen- und Prüfvermerke beschreiben die Vorlagenarbeit; sie behaupten keine erneute unabhängige Prüfung dieses Projekts. Historische Quellenlinks auf `c183c509.../documentation/` in unveränderten Standards bleiben Herkunftsbelege der ursprünglichen Wiki-Migration.

## Übernahme und Anpassung

| Vorlagenbereich                             | Verwendung in wow-voiceover                                                                                                                               |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                                 | Ladematrix, Wissenspflege, serieller Rollenprozess und Nachweisregeln; ergänzt um konkrete Python-/Lua-Grenzen                                            |
| `.codex/agents/*.toml`                      | Sieben Rollen mit unveränderten Modellen, Reasoning und Schreibgrenzen                                                                                    |
| `.codex/config.toml`                        | Goal-/Agenteneinstellungen und sechs wiederverwendbare Fachrollenthreads; kein nicht verfügbarer Signal-MCP-Server                                        |
| `wiki/standards/`                           | Rollen, Governance, Engineering, Tests, Dokumentation und weitere gemeinsame Regeln; Branch-, Arbeitsumgebungs- und Signalannahmen ausdrücklich angepasst |
| `wiki/schema.md`, `wiki/concepts/`, Indizes | OKF-Format, Ingest/Query/Lint und zusammenhängende Wissenspflege; Synthesen auf das konkrete Projekt bezogen                                              |
| `wiki/project/`                             | Offene Vorlagenfelder durch quellengestützte Projektseiten ersetzt; tatsächlich ungeklärte Verantwortungs-/Betriebsfragen bleiben markiert                |
| PR-Vorlage und Issue-Workflows              | Ein Story-PR mit Code, Tests und Dokumentation; Default-Branch dynamisch statt fest `main`, Fallbackkürzel `WOWVO`                                        |
| Workflowtests                               | Vorhandene PR-Tests übernommen und an Branchkonvention angepasst; Branch-Erzeugung und Default-Branch-Verhalten gezielt abgesichert                       |
| Devcontainer / Compose                      | Bestehende Python-Basis und MySQL-Datei erhalten; kein Debian-/DinD-Austausch, kein neutraler `app`-Platzhalter                                           |
| Signal-Werkzeug / Skill                     | Nicht installiert und nicht aktiviert; optionale Quelle im [Signal-Standard](../standards/signal-integration.md) referenziert                             |
| Persönlicher Zustand / Skillcache           | Keine Kopie aus der Vorlage oder anderen Projekten                                                                                                        |

Die bestehende README behält ihren Inhalt und den vorhandenen Devcontainer-Einstieg; Wiki-Verweise und belegte CLI-Korrekturen ergänzen sie. Produktcode, JSON-/Audiodaten, bestehender Releasejob, Abhängigkeiten und persönliche Konten werden durch diese Übernahme nicht geändert.

## Projektquelle und Aussagegrenzen

[Codebasis und Eingangszustand](wow-voiceover-codebase.md) erklärt den getrennten Projektbeleg. Ein kopierter Standard, valides TOML oder ein bestandener lokaler Test belegt keine tatsächlich sichtbare Agentenauswahl, erfolgreich ausgeführte GitHub-Automatik, funktionierende TTS-Verbindung oder Ingame-Kompatibilität. Die Übernahme erzeugt keine Releases, Nachrichten, Roadmap oder vorgetäuschte Bestandsfreigabe.

Die [GitHub-Seite](../project/github-workflow.md) beschreibt Einrichtung und Updateverfahren. Gemeinsame Regeln und konkreter Projektbestand bleiben getrennt; Projektseiten nicht beim nächsten Vorlagenupdate überschreiben.
