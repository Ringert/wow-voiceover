---
type: Concept
title: Eine Story vollständig abschließen
description: Verbindet fachliche Klärung, Rollenbeiträge, gemeinsamen PR und belastbaren Integrationsnachweis.
tags: [delivery, roles, documentation]
status: stable
scope: shared
sources:
  - id: process
    resource: ../standards/development-process.md
  - id: orchestration
    resource: ../standards/orchestrator.md
  - id: documentation
    resource: ../standards/documentation.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# Eine Story vollständig abschließen

Für neue Oberflächen klärt das [Setup](../standards/grunddesign.md) den Gestaltungsumfang. Im Refinement ergänzt UI fehlende Wege. Der Fork nutzt einen PR pro Story nach `master`. [Ralph](../project/epic-loop.md) bleibt deaktiviert.

Der [Entwicklungsprozess](../standards/development-process.md#ablauf-einer-story) bündelt alle Beiträge in einer Story und genau einem PR. Technische Schritte stehen im Storytext. Bearbeite jeweils eine Story eines Epics. In Codex arbeiten Fachrollen seriell. In [OpenCode](../project/opencode.md) dürfen unabhängige Beiträge zur Story parallel entstehen. Der [Orchestrator](../standards/orchestrator.md) koordiniert im Hauptchat und ersetzt keine Fachrolle.

Im [Epic-Refinement](../standards/development-process.md#epic-refinement-mit-oberfläche) klärt UX offene Nutzerwege und Texte. Bei neuer oder geänderter Gestaltung liefert UI die zusammengehörigen Screens in [Penpot](../standards/penpot.md). Die Story verweist auf die freigegebene Fassung unter `mockups/`. Der [Design Reviewer](../standards/design-reviewer.md) prüft Entwurf und Umsetzung unabhängig.

| Beitrag                                    | Verantwortliche Rolle                                                           | Ergebnis für den nächsten Schritt                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Fachlichkeit                               | [Product Owner](../standards/product-owner.md)                                  | Nutzen, Scope, Akzeptanz, UI-Relevanz und tatsächliche Voraussetzungen                   |
| Nutzerführung                              | [UX Designer](../standards/ux-designer.md)                                      | Ablauf, Zustände und UI-Texte, in Codex auch Gestaltung                                  |
| Neue oder geänderte Gestaltung in OpenCode | [UI Designer](../standards/ui-designer.md)                                      | Gerenderte, in der Story erreichbare Fassung                                             |
| Visuelle Prüfung in OpenCode               | [Design Reviewer](../standards/design-reviewer.md)                              | Unabhängige Designfreigabe vor Umsetzung und Integration oder Rückgabe zur Nachprüfung   |
| Technik                                    | [Tech Lead](../standards/tech-lead.md) in Codex, Software Developer in OpenCode | Lösung am realen Bestand, begründete Grenzen, ausführbarer Plan und notwendige Nachweise |
| Umsetzung                                  | [Software Developer](../standards/software-developer.md)                        | Vollständiger Code, sinnvolle Testpflege, Prüfevidenz und erstellter Story-PR            |
| Wissenspflege                              | [Documentation Writer](../standards/documentation.md)                           | Technische Bestandsdokumentation und Benutzerhandbuch im selben PR                       |
| Unabhängige Prüfung                        | [Code Reviewer](../standards/code-review.md)                                    | Anforderungsabgleich für den aktuellen vollständigen PR-Head                             |
| Integration                                | [Orchestrator](../standards/orchestrator.md)                                    | Belegter gemeinsamer Merge und Abschluss des tatsächlich beauftragten Scopes             |

Geeignete frühere Beiträge bleiben verwendbar, solange ihre Grundlagen passen. Eine Wiederaufnahme beginnt am ersten offenen oder ungültigen Ergebnis. Fachliche, gestalterische und technische Entscheidungen bleiben bei ihren zuständigen Rollen; lokale Implementierungsdetails liegen beim Developer.

## Wann ist der Beitrag integriert?

Ein erstellter PR belegt keine unabhängige Freigabe; ein Rollenmarker belegt keinen Merge. Vor Integration müssen aktueller Head, Review, erforderliche Checks und Developer-Evidenz denselben Gesamtstand tragen. Technische Dokumentation und Handbuch werden jeweils geprüft. Bei einem reinen Dokumentationsdelta kann unveränderte Codeevidenz gemäß [Merge-Vertrag](../standards/development-process.md#merge-nachweise) weitergelten.

Die Epic-Akzeptanz betrachtet zusätzlich das Zusammenspiel seiner Stories. Ein Storyziel umfasst keine Geschwister, ein Epicziel keinen vollständigen Release. [Nachweise und Veröffentlichung](evidence-and-publication.md) erklären die anschließenden Aussagegrenzen. Dauerhaftes Ergebniswissen fließt nach dem [Wiki-Pflegevertrag](../schema.md) zurück; Planung und Lieferstatus bleiben in GitHub.
