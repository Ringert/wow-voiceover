---
type: Playbook
title: Grunddesign im Projektsetup
description: Der Nutzer wählt die Gestaltung anhand von Bildern in Signal. UI erstellt daraus die editierbare Penpot-Vorlage im Setup.
tags: [shared, setup, design, penpot, signal]
status: stable
scope: shared
sources:
  - id: setup
    resource: ../../.opencode/agents/project_setup.md
  - id: check
    resource: ../../tools/setup/check.mjs
  - id: resume
    resource: ../../tools/setup/design-session.mjs
  - id: selection
    resource: ../../tools/penpot/proposals.mjs
  - id: signal
    resource: ../../.opencode/skills/signal-communication/SKILL.md
  - id: penpot
    resource: penpot.md
  - id: process
    resource: development-process.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# Grunddesign im Projektsetup

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Die Designwahl gehört zur [Projekteinrichtung](../project/project-initialization.md). Der ursprüngliche Setup-Chat führt den Dialog zwischen Nutzer und Designer. Dafür ist kein GitHub-Ticket nötig. Ihr könnt bereits den Stack wählen. Bei neuen Apps beginnt seine Implementierung, sobald die gewählte Gestaltung als geprüfte, bearbeitbare Vorlage vorliegt.

## Den Entwurf vorbereiten

1. Kläre Zielgruppe, Kernaufgaben, Plattformen und Vorgaben. Prüfe `origin`, GitHub-Zugang und Signal-Gruppe. Wähle vor dem Öffnen von Penpot den autorisierten Einrichtungsbranch, zum Beispiel `setup/projekt`. Beauftrage mit [Promptinator](../project/opencode.md#aufträge-mit-promptinator) nacheinander die Fachrollen. Der Setup-Chat koordiniert ihre Arbeit und sichert das Ergebnis in Git.
2. Der PO prüft [vorhandene Arbeit](product-owner.md), frühere Entscheidungen und Mockups. Verwende eine passende offene Planung und eine bereits geprüfte Galerie weiter. Bestehende Produkte behalten ihre Gestaltung, solange der Nutzer keine Änderung wünscht. Stelle bei einer Lücke nur den fehlenden Teil zur Wahl.
3. Lass UX pro App alle geplanten Nutzerwege erfassen. Halte im Setup-Chat die Übersicht **Schritt → Ansicht und Zustand → Zielgrößen → Komponenten → späterer Galerie-Link** fest. Berücksichtige Navigation, Dialoge, Formulare und relevante Leer-, Lade-, Fehler-, Erfolgs- und Berechtigungsfälle. Beziehe geplante spätere Funktionen ein. Erfinde keine Funktionen für die Präsentation.

Nur bei einem ausdrücklich rein technischen Projekt ohne geplante Oberfläche dokumentierst du diese Grenze im [Projektleitfaden](../project/ui-ux.md). Dann entfallen die Bilder. Hole die Wahl, die Mockups und die Galerieprüfung vor der ersten späteren Oberfläche nach.

## Bilder auswählen und überarbeiten

**Vorschläge.** Gib `ui_designer` App-Kürzel, Runde, Zielgruppe, Hauptaufgabe, Inhalte, Geräte und Gestaltungsgrenzen. Beginne mit zwei bis drei deutlich verschiedenen, ausgereiften Entwürfen derselben aussagekräftigen App-Ansicht. Vergleiche etwa Informationsdichte, Navigation, Typografie, Anordnung und Farbwirkung bei gleichen synthetischen Inhalten. Jeder Vorschlag soll im konkreten Nutzungsmoment verständlich sein. Für gezielte Korrekturen genügt auch eine neue Variante. Vollständige Screens und Komponenten folgen erst nach der Wahl.

**Versand.** UI übergibt die [privaten PNGs](penpot.md#private-vorschläge-für-die-designwahl) und schließt Penpot. Öffne jedes Bild selbst. Prüfe App, Zuordnung, Lesbarkeit und Datenschutz. Nutze im ursprünglichen Setup-Chat den [Signal-Skill](../../.opencode/skills/signal-communication/SKILL.md). Bei mehreren Apps wähle die Richtung je App nacheinander. Sende mit `signal_signal_bridge_request` genau eine Frage für diese Runde:

- `category: functional_blocker`, `blockerKey` und `screenshots` aus `penpot_prepare_round` in unveränderter Reihenfolge. Die Dateinamen gehören ins Anhangsfeld. Ein Text, Pfad oder Link allein genügt nicht.
- `blocker`: App und sichtbare Unterschiede in Bildreihenfolge mit Kennungen aus `choices`. Beispiel: „Terminplan: Bild 1 (1A) zeigt eine ruhige Tagesliste, Bild 2 (1B) eine kompakte Wochenansicht.“
- `decision`: „Welche Variante soll die Vorlage werden? Du kannst auch Änderungen, eine Mischung oder ganz neue Entwürfe wünschen.“ `suggestion`: die zur Hauptaufgabe passende Empfehlung mit einem kurzen Grund.

Prüfe am `requestHandle` über `signal_signal_bridge_wait`, dass `delivery.state` den Wert `sent` und `delivery.screenshotCount` die Anzahl aller Bilder hat. Bei ausstehender oder unklarer Zustellung denselben Vorgang prüfen. Fehlt die Kopplung oder ist der Versand gestört, beschreibe den konkreten nächsten Schritt im Originalchat. Ein Wechsel zur Bildauswahl im Chat braucht den ausdrücklichen Wunsch des Nutzers und dort zugängliche Bilder. Keine zweite parallele Frage.

**Antwort.** Lies alle Antwortseiten. Ordne die Antwort anhand von App, Runde, sichtbaren Merkmalen und Kennung zu. Verwende `signal_signal_bridge_ack` gemäß [Antwortverfahren](../../.opencode/skills/signal-communication/SKILL.md#antworten-und-wiederaufnahme). `accepted` kann auch die Annahme eines Änderungswunsches bedeuten. Antworte kurz in der Gruppe, halte die getroffene Entscheidung und den nächsten Schritt fest und melde die aufgenommene Weiterarbeit mit `continued`.

| Nutzerantwort                                            | Nächster Schritt                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------- |
| „Keiner passt“ oder „Zeig mir etwas anderes“             | UI entwickelt neue Richtungen. Erhalte bekannte Vorgaben.              |
| „Die Struktur von 1B, aber heller wie 1A“                | Gib genau diese Kombination an UI. Zeige das Ergebnis als neues Bild.  |
| „Schon besser“, unklarer Bezug, widersprüchliche Angaben | Stelle mit `clarification` eine gezielte Rückfrage zum selben Vorgang. |
| „Ich nehme 2A“ oder eine gleich klare Wahl               | Gleiche das Bild ab und halte die Auswahl im Setup-Chat fest.          |

Wiederhole den Zyklus ohne feste Rundenzahl. Jede neue Bildrunde erhält die nächste Nummer und einen eigenen Schlüssel. Erhalte die Zuordnung auch zu früheren Vorschlägen. Bei einer Rückkehr zu einer früheren Variante vergleiche sie mit dem damals gezeigten PNG. Bei Pause, Schweigen, Versandfehler oder fehlender Wahl bleibt der Schritt offen.

## Fortsetzen

Sichere für jede offene App und jeden delegierten oder späteren Schritt den [lokalen Stand](../project/project-initialization.md#notizen-im-setup-chat-aktualisieren) mit `tools/setup/notes.mjs` in `.local/tools/setup/TODO.md`: Ziel und Ansichten, Branch, Runde, Kennungen, sichtbare Unterschiede, Board-IDs, PNG-Dateinamen in Reihenfolge, Arbeitsfassung und bisherige Wünsche. Vermerke vor dem Versand den `blockerKey`, danach `requestHandle`, Versandstand und Bildanzahl. Halte Wahl oder Änderungswunsch, bereits umgesetzte Wirkung und nächsten Schritt getrennt fest. Aktualisiere vor und nach jeder Aktion die Zusammenfassung und lies sie zurück. Keine Chatprotokolle, Kontodaten oder Signal-Kennungen in GitHub.

1. `npm run setup` sucht bei einer offenen Bildfrage den ursprünglichen Setup-Chat. Prüfe auch schon angenommene Antworten auf ausstehende Wirkung. Vergleiche bei jedem Start zunächst nur lesend Arbeitsfassung, PNGs und Galerie mit den bisherigen Vorgaben. Folge dem [Einstiegsdialog](../project/project-initialization.md#was-ist-schon-eingerichtet): Übersicht, zuerst gefundene reine Einrichtungstickets mit Nummern und Nachweisen, dann die Frage nach Änderungen am Stand. Warte auch im selben Chat auf die neue Antwort. Vorher kein Versand, ACK oder Wechsel der Zuordnung. Bei laufender Arbeit gibt es keinen zweiten Auftrag.
2. Nur bei belegter Löschung des Originals nenne im neuen Setup-Chat App, Runde und die vorgesehene Übernahme derselben Bildfrage. **Erst nach ausdrücklicher Zustimmung dazu** verwende `signal_signal_bridge_resume_design` (Bridge-Werkzeug `signal_bridge_resume_design`) mit dem vom Starter gefundenen Handle und `evidence` zum vereinbarten Umfang. Ein gelöschter lokaler Verweis, eine Pause oder ein nicht erreichbarer Dienst belegen keine Löschung. Bei Unsicherheit bleibt die Runde offen. Erfinde keine neue Zuordnung und versende keine zweite Bildfrage.
3. Prüfe im zuständigen Chat Bindung, Inbox, Handle, Zustellung und alle Antwortseiten. `requiresReconciliation` verlangt den Abgleich mit der bisherigen Wirkung. Weder erneut anwenden noch neu versenden. Kläre bei fehlendem Beleg für die Bildwahl die konkrete Variante mit dem Nutzer. Die Rückfrage zum Projektstand ersetzt keine Auswahl.

## Die gewählte Richtung ausarbeiten

1. Übermittle UI die ausdrückliche Auswahl je App, das zugehörige Bild und die vollständige Übersicht. Lass **alle geplanten Ansichten und alle benötigten Komponenten** in der gemeinsamen Penpot-Datei ausarbeiten. Verwende editierbare Ebenen und Texte, verknüpfte Tokens, Hauptkomponenten, Varianten und Instanzen. Prüfe die Übergänge und bei responsiven Oberflächen mindestens die schmale und breite Fassung. Entferne verworfene Entwürfe, auch aus ausgeblendeten Ebenen und Bibliotheken.
2. Lass UI für jede App die `system`- und `setup`-Boards mit `penpot_save` und `group: "setup"` exportieren. Prüfe `npm --prefix tools run mockups:check`, die PNGs und den vollständigen Diff. Sichere die Galerien samt `design.penpot` in einem eigenen Commit auf dem Einrichtungsbranch. Prüfe nach dem Push die volle SHA. Ordne die Galerie-Links und PNGs den geplanten Wegen zu.
3. Lass den PO die Übersicht auf Lücken und `design_reviewer` den gerenderten Entwurf unabhängig gegen Wahl, Nutzerwege, Größen und Komponenten prüfen. Halte Richtung, Umfang und Galerie im [UI-Leitfaden](../project/ui-ux.md) fest. Dokumentiere Urteil, geprüfte SHA und Belege im Einrichtungs-PR. Bei Veto oder Lücken neu exportieren und nachprüfen. Ändert sich die gewählte Richtung, erneut Bilder zur Wahl vorlegen.
4. Führe für neue Entwürfe `npm run setup:check -- design <Entwurfs-SHA> <app> [weitere Apps]` aus. Nenne den gemeinsamen geprüften Commit und alle App-Kürzel. Die Prüfung kontrolliert offene Bildfragen, System und Ansichten, vollständige Ablage und Vergleich mit der gewählten Git-Fassung. Auswahl, visuelles Urteil und Vollständigkeit des geplanten Umfangs prüft das Team. Danach richtet der Setup-Chat den Stack ein.
5. Übernimm die geprüfte Fassung im Einrichtungs-PR nach `dev`. Prüfe bei einem Squash die Übereinstimmung der Galerie und nutze für dauerhafte Links den erreichbaren integrierten Commit: `https://github.com/OWNER/REPO/blob/SHA/mockups/APP/README.md#grunddesign`. Verlinke die passenden Screens in den Produkt-Epics und zugehörigen Storys. Räume nur eigene, entbehrliche Vorschaubilder auf.

Die Mockups sind eine **veränderbare Designvorlage**. Im [späteren Refinement](development-process.md#epic-refinement-mit-oberfläche) verwendet ihr passende Entwürfe weiter. Bei neuen Anforderungen aktualisiert UI die gemeinsame Datei und die betroffenen Screens. Prüft Änderungen an gemeinsam genutzten Komponenten auch in früheren Ansichten. Verlinkt nach erneuter Prüfung die neue Fassung. Der [Projektleitfaden](../project/ui-ux.md) unterscheidet vereinbarte Gestaltungsziele und schon umgesetzte Elemente.
