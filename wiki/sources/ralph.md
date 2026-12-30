---
type: Source Summary
title: Ralph-Schleife und Plattformschnittstellen
description: Herkunft der Schleifenidee und Zuständigkeiten von OpenCode, GitHub und TestFlight in der Projektvorlage.
tags: [ralph, opencode, github, testflight]
scope: wiki
status: stable
sources:
  - id: upstream
    resource: https://github.com/fstandhartinger/ralph-wiggum/tree/3f15f0fb83b8c2e0ac8d11abdae0e83ab8204981
  - id: opencode-client
    resource: https://opencode.ai/docs/build/client/
  - id: opencode-skills
    resource: https://opencode.ai/docs/skills/
  - id: github-projects
    resource: https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects
  - id: github-dependencies
    resource: https://docs.github.com/en/rest/issues/issue-dependencies
  - id: testflight
    resource: https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-29T11:48:04Z"
---

# Ralph-Schleife und Plattformschnittstellen

Die Projektvorlage übernimmt aus Ralph Wiggum die Idee, jeweils eine abgegrenzte Aufgabe auszuführen, das Ergebnis zu prüfen und anschließend neu auszuwählen. Das Original beschreibt einen Shell-Loop mit Spezifikationsdateien und einem Abschlussmarker des Modells. Die lokale Implementierung liest GitHub-Issues, bewahrt eine OpenCode-Sitzung und prüft Git-Stand, lokale Abnahme und ein konfiguriertes Testziel. Sie wird im Vorlagenrepository eigenständig gepflegt. Die verlinkte Fassung des Originals steht unter MIT und dient als Konzeptquelle. [Original in fester Revision](https://github.com/fstandhartinger/ralph-wiggum/blob/3f15f0fb83b8c2e0ac8d11abdae0e83ab8204981/README.md) · [Lizenz](https://github.com/fstandhartinger/ralph-wiggum/blob/3f15f0fb83b8c2e0ac8d11abdae0e83ab8204981/LICENSE)

OpenCode V2 lädt einen Skill über seine pfadbasierte, groß-/kleinschreibungsabhängige ID. Der Client spricht mit dem vorhandenen Projektserver. Live-Ereignisse haben kein Replay. Das begründet den Zustandsabgleich bei Wiederverbindung. Maßgeblich für die ausgelieferte Version ist der Client im Paketmanifest. [Skill-Referenz](https://opencode.ai/docs/skills/) · [JavaScript-Client](https://opencode.ai/docs/build/client/) · [Paketmanifest](../../tools/runtime/package.json)

GitHub Projects stellt Felder und Einträge über GraphQL bereit, native Issue-Voraussetzungen stehen auch über die REST-API zur Verfügung. Eine GitHub-Umgebung kann die Testauslieferung als Deployment verfolgen. Apple unterscheidet verfügbare Builds und ihre Verteilung an Testergruppen. Diese Plattformen bestimmen die Daten, die ein Projektadapter als Beleg zurückgeben kann. Auf dieses Repository angewendet wird der Vertrag im [Betriebsleitfaden](../project/ralph.md). [GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects) · [Issue-Abhängigkeiten](https://docs.github.com/en/rest/issues/issue-dependencies) · [GitHub-Deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments) · [Interne TestFlight-Gruppen](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)

Die veränderlichen Anbieterreferenzen wurden am 29. November 2026 gelesen. Sie erklären die Schnittstellen. Ein projektspezifischer Auslieferungsnachweis benötigt den integrierten Commit und den Zustand seines Testziels.
