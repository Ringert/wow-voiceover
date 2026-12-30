---
type: Playbook
title: Grunddesign im Projektsetup
description: Der Nutzer wählt im ursprünglichen OpenCode-Chat anhand von Bildern die Gestaltung. UI entwickelt die geprüfte Penpot-Vorlage je Epic weiter.
tags: [shared, setup, design, penpot, opencode]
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
  - id: chat
    resource: ../../tools/penpot/chat.mjs
  - id: rounds
    resource: ../../tools/penpot/rounds.mjs
  - id: answer
    resource: ../../tools/penpot/save-answer.mjs
  - id: penpot
    resource: penpot.md
  - id: process
    resource: development-process.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-29T12:00:00Z"
---

# Grunddesign im Projektsetup

Der ursprüngliche Setup-Chat führt die [Projekteinrichtung](../project/project-initialization.md) mit dem Nutzer durch. Nur dieser Chat zeigt die Vorschläge und stellt die Frage. Der Stack kann bereits gewählt werden. Bei einer neuen Oberfläche beginnt die Implementierung nach der unabhängigen Prüfung des vereinbarten Entwurfs. Für die Einrichtung ist kein eigenes Ticket nötig.

## Den Entwurf vorbereiten

Kläre Zielgruppe, Kernaufgaben, Geräte und Vorgaben. Prüfe `origin`, GitHub-Zugang und Einrichtungsbranch. Beauftrage mit [Promptinator](../project/opencode.md#aufträge-mit-promptinator) den PO mit dem [Bestandsabgleich](product-owner.md#fachliche-ticketinhalte) und UX mit den relevanten Nutzerwegen. Halte die Entscheidung unter `design` in `project.config.json` und den Umfang je App im Setup-Chat fest:

- **Schrittweise (`incremental`, Standard):** Grunddesign, wiederverwendbare Komponenten und den ersten vollständigen Nutzerweg im Setup ausarbeiten. Weitere Wege im jeweiligen [Epic-Refinement](development-process.md#epic-refinement-mit-oberfläche) vor der Umsetzung gestalten und unabhängig prüfen.
- **Bestand übernehmen (`existing`):** Auf ausdrücklichen Wunsch eine passende bestehende Richtung fortführen. Prüfe vorhandene Belege, Galerie und Arbeitsfassung. Ergänze Lücken für den vereinbarten Weg. Nur bei einer offenen Gestaltungsentscheidung neue Varianten vorlegen.
- **Vollentwurf (`complete`):** Auf Wunsch alle geplanten Wege, Ansichten und benötigten Komponenten im Setup ausarbeiten.
- **Ohne Oberfläche (`none`):** Nur bei einem Projekt ohne geplante UI im [Projektleitfaden](../project/ui-ux.md) dokumentieren. Keine Bilder oder Galerie. Bei `setup:check` für `dev` und `ready` statt SHA und Apps `--no-ui` verwenden. Vor einer späteren Oberfläche Wahl, Entwurf und Prüfung nachholen.

Ordne jedem Schritt Ansicht und Zustand, Zielgrößen, Komponenten und später den Galerie-Link zu. Berücksichtige Navigation, Dialoge, Formulare und relevante Leer-, Lade-, Fehler-, Erfolgs- und Berechtigungsfälle. Halte spätere Wege separat fest.

## Bilder auswählen und überarbeiten

Gib `ui_designer` App-Kürzel, Runde, Zielgruppe, Hauptaufgabe, Inhalte, Geräte und Gestaltungsgrenzen. Beginne mit zwei bis drei ausgereiften Entwürfen derselben aussagekräftigen App-Ansicht. Vergleiche etwa Navigation, Typografie, Anordnung und Farbwirkung bei gleichen synthetischen Inhalten. Für eine gezielte Korrektur genügt eine Variante. UI prüft die [privaten PNGs](penpot.md#private-vorschläge-für-die-designwahl) und schließt Penpot.

1. **Zuordnung:** Sichere im Originalchat den [lokalen Stand](../project/project-initialization.md#einrichtung-später-fortsetzen). Lies die Revision mit `node tools/setup/notes.mjs`. Übergib die Schrittliste als JSON über die Standardeingabe an `node tools/setup/notes.mjs <Revision>` und prüfe den Eintrag `Setup-Chat` in der Notiz. Prüfe `penpot_image_status {}`. Nur bei `none` eine neue Runde beginnen. Bearbeite mehrere Apps nacheinander.
2. **Vorschau:** Öffne selbst jedes PNG. Prüfe App, Zuordnung, Lesbarkeit und Datenschutz. Übernimm `screenshots`, `sha256` und `blockerKey` unverändert aus `penpot_prepare_round` in `penpot_image_preview` und setze nach der Prüfung `reviewed: true`. Das Werkzeug braucht keinen offenen Editor. Es liefert die Bilder und `handle`. Speichere die Kennung. Für [spontane Screenshots](penpot.md#spontane-screenshots-im-hauptchat) gibt es auch die reine Vorschau ohne Frage.
3. **Anzeige:** Desktop und iPhone brauchen Zugriff auf dieselbe Sitzung und einen Client, der die PNG-Inhalte des Werkzeugergebnisses anzeigt. Lokale Pfade, eine Push-Meldung und ein erfolgreicher Werkzeugaufruf belegen keine Anzeige. Fehlen Bilder, kläre die Anzeige im Originalchat. Keine externe Ablage oder parallele Frage.
4. **Eine native Karte:** Rufe nach der Vorschau einmal `penpot_image_question` auf, etwa mit `{"handle":"<Kennung>","title":"Kalender · Runde 1","question":"Welche Vorlage möchtest du? Für schnelle Orientierung empfehle ich 1A.","captions":["Ruhige Tagesliste","Kompakte Wochenansicht"]}`. Die Karte bietet in Bildreihenfolge `1A`, `1B` usw., Überarbeitung, neue Vorschläge und eine eigene Antwort. Kein zusätzlicher Aufruf eines Fragewerkzeugs.
5. **Antwort:** `penpot_image_status {"wait":true}` wartet bis zu zehn Minuten auf dieselbe Karte. Bei `pending` bleibt die Karte offen. Bei `answered` lies `answer.choice` und prüfe Bezug und Wirkung. Sichere die Antwort und den nächsten Schritt vor `penpot_image_finish {"handle":"<Kennung>"}`. Auch bei `cancelled` darfst du nach Dokumentation die Karte schließen. Ein Abschluss allein gibt keine Gestaltung frei.

Eine klare Wahl wie „Ich nehme 2A“ gilt für das zugehörige Bild. Bei „Struktur von 1B, heller wie 1A“, `refine` oder `new` übergib den Wunsch an UI und zeige das Ergebnis mit der nächsten Rundennummer. Bei unklarem Bezug oder „Schon besser“ kläre gezielt, was noch fehlt. Bei Rückkehr zu früheren Varianten vergleiche die damaligen PNGs. Wiederhole bis zur ausdrücklichen Wahl. Schweigen, Abbruch, Überarbeitung oder ungeklärte Anzeige lassen die Auswahl offen.

## Fortsetzen

Halte in `.local/tools/setup/TODO.md` pro App Ziel, Umfang, Branch, Runde, Kennungen, Unterschiede, Board-IDs, Dateinamen und Prüfsummen in Reihenfolge, Arbeitsfassung, Schlüssel, Handle und Kartenstand fest. Trenne Wahl oder Änderungswunsch, bereits umgesetzte Wirkung und nächsten Schritt. Aktualisiere vor und nach Aktionen und lies die Zusammenfassung zurück. Keine Chatprotokolle, privaten Medien oder Sitzungskennungen in GitHub.

`npm run setup` sucht zuerst den zuständigen Chat aus `.local/image-rounds.sqlite`. Bei laufender Arbeit, offener Karte oder Pause nur wieder verbinden. Erhalte die Karte und ordne ihre Antwort vor weiteren Fragen zu. Beachte den [Einstiegsdialog](../project/project-initialization.md#was-ist-schon-eingerichtet). Die Frage zum Projektstand ersetzt keine Bildwahl.

Lies im Originalchat `penpot_image_status {}`. Bei `preview` prüfe, ob die Bilder im Verlauf stehen, und verwende denselben Handle für die noch fehlende Karte. Bei `pending` warte auf diese Karte. Gleiche eine vorhandene Antwort vor dem Abschluss mit den Notizen und ihrer bisherigen Wirkung ab. Bei falscher Zuordnung, fehlender Sitzung oder Dienstausfall bleibt die Runde gesperrt. Keine Übernahme, keine zweite Frage, keine Löschung der lokalen Zuordnung. Prüfe bei einem Vorlagenwechsel vorher ältere offene Vorgänge im zugehörigen Originalchat.

OpenCode 2.6.7 hält Formulare im Arbeitsspeicher. Eine Antwort ist dort nur zehn Minuten abrufbar. Die Bildrunde speichert vor dem Erstellen der Karte die ID `frm_image` mit der Kennung ohne Bindestriche. Die Karte trägt `metadata.kind: "question"`. Bei `form.replied` und `form.cancelled` ruft das Server-Plugin im Projektstamm `node --no-warnings tools/penpot/save-answer.mjs <sessionID> <formID>` auf. Der Handler liest die Karte aus dem laufenden Dienst. Auch `penpot_image_status` und `penpot_image_finish` sichern die Antwort oder den Abbruch beim Abruf. So bleibt das Ergebnis in der privaten SQLite-Datei auch nach dem Schließen verfügbar. Prüfe bei unterbrochenem Erstellen zuerst den Status derselben ID.

**Bei `uncertain`:** Die Antwort fehlt. Prüfe im Originalchat den Verlauf, die Notizen und offene Karten. Warte bei offener Karte auf die Klärung. Fehlt die Karte und möchte der Nutzer die ungeklärte Runde ausdrücklich ohne Wahl beenden, rufe frühestens 30 Sekunden nach dem Erstellungsversuch `penpot_image_finish {"handle":"discard:<Kennung>"}` auf. Das Werkzeug prüft erneut, ob eine Antwort oder offene Karte vorliegt. Nur `discarded` beendet diesen Vorgang ohne Auswahl. Dokumentiere den Verlust. Eine weitere Bildfrage braucht einen neuen Auftrag und die nächste Rundennummer.

## Die gewählte Richtung ausarbeiten

1. Übergib UI die Wahl mit Referenzbild und vereinbarter Übersicht. Nutze editierbare Ebenen und Texte, verknüpfte Tokens, Hauptkomponenten, Varianten und Instanzen. Prüfe Übergänge sowie bei responsiven Oberflächen mindestens die schmale und breite Fassung. Entferne verworfene Varianten auch aus ausgeblendeten Ebenen und Bibliotheken.
2. Exportiere `system` und `setup` über `penpot_save` mit `group: "setup"`. Prüfe `npm --prefix tools run mockups:check`, die PNGs und den vollständigen Diff. Sichere Galerie und `design.penpot` zusammen auf dem Einrichtungsbranch. Prüfe nach dem Push die volle SHA und ordne die Galerie-Links den Wegen zu.
3. Lass den PO auf Lücken und `design_reviewer` den gerenderten Entwurf unabhängig gegen Wahl, Umfang, Nutzerwege, Größen und Komponenten prüfen. Halte Richtung und Umfang im [UI-Leitfaden](../project/ui-ux.md) fest. Dokumentiere Urteil, geprüfte SHA und Belege im Einrichtungs-PR. Bei Veto oder Lücken neu exportieren und nachprüfen. Bei geänderter Richtung erneut Bilder zur Wahl vorlegen.
4. Führe für neue Entwürfe `npm run setup:check -- design <Entwurfs-SHA> <app> [weitere Apps]` aus. Die Prüfung kontrolliert offene Bildrunden, System, Ansichten und Ablage gegen Git. Auswahl, visuelles Urteil und Vollständigkeit des vereinbarten Umfangs prüft das Team.
5. Prüfe nach Integration die Galerie auf `dev`. Verwende dauerhafte Links am erreichbaren Commit wie `https://github.com/OWNER/REPO/blob/SHA/mockups/APP/README.md#grunddesign`. Verlinke passende Screens in Epics und Storys. Prüfe bei Änderungen gemeinsamer Komponenten frühere Ansichten erneut. Räume nur eigene entbehrliche Vorschaubilder auf.
