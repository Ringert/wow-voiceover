---
type: Playbook
title: Penpot im Epic-Refinement
description: Gemeinsame editierbare App-Entwürfe lokal erstellen, mit ihren PNGs versionieren und bis zur Umsetzung vergleichen.
tags: [shared, ui-ux, penpot, mcp]
status: stable
scope: shared
sources:
  - id: penpot
    resource: ../sources/penpot.md
  - id: editor
    resource: ../../tools/penpot/browser.mjs
  - id: workspace
    resource: ../../tools/penpot/workspace.mjs
  - id: mcp
    resource: ../../tools/penpot/server.mjs
  - id: gallery
    resource: ../../tools/penpot/gallery.mjs
  - id: images
    resource: ../../tools/penpot/assets.mjs
  - id: ui
    resource: ui-ux.md
  - id: governance
    resource: governance.md#planungsartefakte-und-dauerhafte-dokumentation
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# Penpot im Epic-Refinement

Beim [Grunddesign im Setup](grunddesign.md) entsteht die gemeinsame Vorlage. Im [Epic-Refinement](development-process.md#epic-refinement-mit-oberfläche) wird sie für neue oder visuell geänderte Ansichten fortgeschrieben. PO und Entwicklung öffnen die verlinkten PNGs direkt auf GitHub. UI bearbeitet die gemeinsame Penpot-Datei im Dev Container. [Umfang und Größen](ui-ux.md#entwurfsumfang)

## Ein Designsystem je App

Verwende ein dauerhaftes Kürzel für die Oberfläche. Mobil und Desktop derselben Web-App gehören zusammen. Trenne eigenständige Apps mit abweichenden Plattformregeln. Übernimm gemeinsame Markenentscheidungen aus dem [Projektleitfaden](../project/ui-ux.md). Der erste Export legt den App-Ordner unter [mockups/](../../mockups/README.md) an.

- In `design.penpot` bleiben Seiten, Ebenen, Texte, Komponenten, deren Instanzen und semantische Tokens editierbar. Prüfe zunächst vorhandene Seiten und das Produkt. Führe eine gemeinsame Systemseite für Farbrollen, Schrift, Abstände und wichtige Komponenten mit ihren Zuständen. Nutze diese Bausteine in den Epic-Seiten wieder. Bei Änderungen eines Bausteins vergleiche auch eine frühere Verwendung vor und nach der Anpassung.
- Lege pro Ansicht, relevantem Zustand und Darstellungsgröße ein oberstes Board mit ganzzahligen Pixelmaßen an. Benenne es nach dem Schema `<gruppe> / <bildschirmkürzel>`. Verwende `system` für das Designsystem und `setup` für die gewählte Grundgestaltung, etwa `setup / wochenplan-mobil`. Für spätere Ergänzungen gibt es `epic-<nummer>`, `bug-<nummer>` und `direct` für Direktaufträge ohne Ticket. Nur so bezeichnete oberste Boards erhalten eine PNG-Vorschau. Jede übergabefähige Galerie enthält mindestens ein `system`-Board. Andere Ebenen bleiben **in der eingecheckten Datei**. Entferne verworfene Skizzen und prüfe auch ausgeblendete Inhalte, eingebettete Medien und Metadaten.
- App- und Bildschirmkürzel beginnen mit einem Kleinbuchstaben, danach sind `a–z`, `0–9` und `-` zulässig, insgesamt bis 80 Zeichen. Verwende keine Windows-Gerätenamen. Gleiche Namen auf verschiedenen Seiten kollidieren innerhalb derselben Gruppe. Bei einer Überarbeitung behält derselbe Screen seinen Pfad. Frühere Fassungen liegen in Git.
- `README.md` zeigt die Galerie mit Größen und enthält Prüfsummen für die Quelle und jedes PNG. Pfade und Prüfsummen entstehen beim Export. Zusätzliche Notizen, manuell ersetzte PNGs oder Dateien in den App-Ordnern verhindern die sichere Aktualisierung. Akzeptanz, Zuordnung und Reviewentscheidung gehören im Setup in den Einrichtungs-PR und später ins Ticket.

## Private Vorschläge für die Designwahl

1. Öffne die App und gestalte die Bilder nach den ersten drei Schritten [im Dev Container](#im-dev-container-gestalten). Verwende für jeden Vorschlag ein eigenes oberstes Board `vorschlag / Kurzname`. Halte Alternativen getrennt von den gemeinsamen Komponenten. Prüfe jedes Bild mit `penpot_export_shape`.
2. Rufe `penpot_prepare_round` mit der fortlaufenden positiven Zahl `round` und `boards` als Liste von ein bis vier Board-UUIDs in Bildreihenfolge auf. Das Werkzeug verwendet die geöffnete App und legt private PNGs unter `.local/screenshots/` ab. Für App `kalender`, Runde 2 und zwei Boards liefert es `grunddesign:kalender:2:2`, `grunddesign-kalender-r2-2A.png` und `grunddesign-kalender-r2-2B.png`. Verwende höchstens 24 Megapixel je Bild und insgesamt 12 MiB. Bei einer belegten Runde lass den Originalchat den Stand prüfen. Eine Überarbeitung erhält eine neue Nummer.
3. Öffne die PNGs und prüfe auch die Beschriftungen. Beim schnellen Seitenwechsel kann Penpot Text erst beim nächsten Öffnen der Seite setzen. `penpot_prepare_round` und `penpot_save` lassen die betroffenen Seiten vor dem Export neu berechnen. Übergib `choices` (Kennung, Board-ID und Titel), `blockerKey`, `screenshots` und `sha256` unverändert mit den sichtbaren Unterschieden und deiner Empfehlung an den Setup-Chat. Nur er stellt die [Bildfrage](grunddesign.md#bilder-auswählen-und-überarbeiten). Schließe mit `penpot_close` ohne Galerieexport. Die Arbeitsfassung lässt sich auf demselben Branch wieder öffnen.
4. Nach ausdrücklicher Wahl übernimm den gewählten Entwurf, entferne die übrigen Varianten und baue das System und die vereinbarten Screens aus. Standard ist der erste vollständige Nutzerweg, weitere folgen je Epic. Übernimm passende bestehende Screens. Beim Vollentwurf gestalte alle geplanten Wege im Setup. Verwende `system` und `setup`. `penpot_save` mit `{"group":"setup"}` exportiert die gesamte Datei und alle Gruppen. Das Werkzeug verweigert den Export, solange noch `vorschlag / …`-Boards in der App-Datei liegen. Prüfe auch unmarkierte, ausgeblendete und eingebettete Inhalte.

## Spontane Screenshots im Hauptchat

Für eine angeforderte Vorschau braucht der ursprüngliche Setup-Chat oder Orchestrator kein `penpot_open`. Lege nur eigene, ausdrücklich ausgewählte Projektbilder mit synthetischen Inhalten unter `.local/screenshots/` ab. Prüfe vorab jedes Bild auf fremde Daten, Geheimnisse, Benachrichtigungen und private Randbereiche. Verwende keine Links, Verzeichnislisten oder unbereinigten Bildschirmaufnahmen. Ermittle zur Sichtprüfung die Prüfsumme, etwa mit `sha256sum -- .local/screenshots/liste.png`. Die Bilddaten gelangen in den Sitzungsverlauf und können vom Modellanbieter verarbeitet werden.

Rufe `penpot_image_preview` mit `screenshots: ["liste.png"]`, `sha256: ["<64 Hexzeichen>"]` und `reviewed: true` auf. Ein bis vier PNG-, JPEG- oder WebP-Dateien, je maximal 24 Megapixel und zusammen bis 12 MiB vor und nach der Umwandlung. Der Adapter gibt neu kodierte PNGs als MCP-Bildinhalte zurück. Kontrolliere die Anzeige im Originalchat. Bei einer reinen Vorschau endet der Ablauf hier. Für eine Entscheidung gib bereits beim Aufruf `blockerKey: "bild:liste:1"` an und verwende anschließend die [native Fragekarte](grunddesign.md#bilder-auswählen-und-überarbeiten). Räume eigene entbehrliche Dateien nach dem Abgleich auf.

Auch bei spontanen Fragen gelten die [Regeln zur Wiederaufnahme](grunddesign.md#fortsetzen). `.local/image-rounds.sqlite` enthält neben der Zuordnung dauerhaft die gewählte Kennung oder den freien Antworttext beziehungsweise den Abbruchstatus. Halte die Datei privat (Modus `0600`) und aus Git, Exporten und Diagnoseprotokollen heraus. Nur der zugehörige Hauptchat darf eine verlorene Karte nach ausdrücklicher Entscheidung ohne Wahl abschließen. Ein erneuter Statusabruf stellt keine neue Frage.

## Im Dev Container gestalten

Nutze im [Python-Dev-Container](../project/local-development.md) die [OpenCode-CLI](../project/opencode.md) und den inneren Docker-Daemon. Wähle nach der Übernahme **Dev Containers: Rebuild Container**. Das Docker-in-Docker-Feature benötigt einen privilegierten Arbeitscontainer. Es bindet keinen Docker-Socket des Hosts ein. Im Projektstamm zeigt `opencode mcp list` die Verbindung zum lokalen Adapter `penpot`. Bei der ersten Initialisierung kann der Eintrag erst nach dem Laden des Projekts erscheinen. Fehlen in einem älteren Image die mitgelieferten Pakete wie `sharp`, führe **Dev Containers: Rebuild Container** aus. Die Verbindung allein startet keine Penpot-Dienste. Die folgenden Namen sind OpenCode-Werkzeuge; rufe sie nacheinander in derselben Designer-Sitzung auf.

1. **Öffnen.** Prüfe Branch, Arbeitskopie und Designauftrag. Übergib das App-Kürzel als `app` an `penpot_open`. Das Werkzeug lädt die lokale Arbeitsfassung (`local`), importiert die Quelle aus dem Checkout (`git`) oder legt beim ersten Entwurf eine Datei an (`new`). Bei `unexported: true` zuerst offene Änderungen und deren Zugehörigkeit klären. Der erste Start benötigt Platz für die Docker-Images und Zugriff auf die Registry.
2. **Bestand prüfen.** Lies `penpot_high_level_overview`. Schlage Typen und Eigenschaften mit `penpot_api_info` nach. Ermittle mit `penpot_execute_code` die Seiten über `penpot.currentFile.pages` und ihre obersten Ebenen über `page.root.children`.
3. **Gestalten.** Nutze die Plugin-API nur in dieser Datei. Öffne vor dem Erstellen der Boards die passende Seite mit `await penpot.openPage(page)`. Das gilt auch direkt nach `const page = penpot.createPage()`. Nutze die vorhandenen Tokens aus `penpot.library.local.tokens` und erzeuge weitere Instanzen mit `component.instance()` aus `penpot.library.local.components`.

   Prüfe die verfügbaren Schriften mit `return penpot.fonts.all.map(font => font.name)`. In der isolierten Testumgebung stand Source Sans Pro mit mehreren Schnitten bereit. Weise auf Abweichungen zur Produktschrift hin. Für einen klickbaren Weg verbinde die passenden Boards und nenne den Einstieg.

   Verknüpfe Eigenschaften mit `shape.applyToken(token, ["fill"])` oder der passenden Eigenschaft aus `penpot_api_info`. Ändere gemeinsame Details an der Hauptkomponente. Ein Überschreiben an einzelnen Instanzen kann die Verknüpfung lösen. Prüfe bei bestehenden Ebenen `shape.tokens`. Berücksichtige auch die Linienfarben von Icons.

   **Nach Änderungen am Token-Katalog** rufe `penpot_apply_tokens` mit `{}` auf. Mindestens ein Set muss aktiv sein. Penpot 2.20 kann den neuen Wert im Katalog speichern, während die Ebenen noch den bisherigen Wert zeigen. Das Werkzeug wendet die aktive Auswahl auf verknüpfte Ebenen aller Seiten an, lässt Textpositionen neu berechnen und kehrt zur Ausgangsseite zurück. Prüfe die gemeldeten Sets und Themes. Kontrolliere die Wirkung in einem anschließenden Aufruf und öffne auch einen früheren Screen. Freie Beschriftungen wie ausgeschriebene Farbwerte musst du selbst anpassen.

   Für freigegebene Fotos oder Illustrationen lege eine Arbeitskopie in `.local/penpot-assets/` ab. Übergib nur den Dateinamen als `file` an `penpot_import_image`. Das Werkzeug bettet ein einzelnes PNG, JPEG oder WebP als Bildfläche ohne Quelldateinamen und EXIF ein. Eingabe und umgewandeltes PNG dürfen jeweils bis 6 MiB groß sein. Ordne die Fläche mit der zurückgegebenen `shapeId` dem Board zu. Halte Texte und Bedienelemente separat editierbar. Entferne die Arbeitskopie nach dem geprüften Export. Die eingebetteten Pixel werden mit der App-Datei versioniert.

   Öffne jedes neue oder geänderte Board mit `penpot_export_shape` und `{"shapeId":"<Board-UUID>"}`. Vergleiche die ganze Ansicht mit der Produktreferenz und den benachbarten Schritten. Prüfe lange Texte, relevante Randfälle, Kontrast, Fokus, Bedienflächen und responsive Umbrüche. Korrigiere sichtbare Brüche im Entwurf.

4. **Exportieren.** Übergib die Gruppe als `group` an `penpot_save`. Mindestens ein Board muss dieser Gruppe angehören. Wird nur ein früherer Screen überarbeitet, nutze seine bisherige Gruppe und verlinke ihn im neuen Ticket. Das Werkzeug exportiert die gesamte App samt eingebetteten Bibliotheken und rendert alle gekennzeichneten Boards erneut. Ein unveränderter Stand behält seine Dateien. Prüfe `changed` und `removed` auch für frühere Epics. Übergib bei beabsichtigten Löschungen die geprüfte Liste der gemeldeten PNG-Pfade als `remove`. Das Werkzeug schreibt keine Commits.
5. **Übergeben.** Öffne die exportierten PNGs und prüfe den Diff einschließlich entfallender Bilder. Übermittle dem Orchestrator die Pfade je Story, Zustand, Größe, Vergleichsgrundlage und begründete Abweichungen. Rufe auch bei einem Abbruch `penpot_close` auf. Ein Schließen ohne Export lässt den Entwurf lokal. Die nächste Rolle braucht die versionierte Fassung.

## Stand prüfen und übergeben

```bash
npm --prefix tools run mockups:check
git status --short -- mockups/
```

`mockups:check` prüft alle vorhandenen Galerien im Checkout ohne Start von Penpot. Für eine einzelne App hänge `-- <app>` an. Die Prüfung umfasst Board-Zuordnung, Vorhandensein eines `system`-Boards, vorhandene Dateien, lesbare PNGs, Bildmaße und Prüfsummen. Beurteile die Vollständigkeit des Nutzerwegs und die visuelle Qualität selbst. Für Bewegungen oder Tastaturwege ergänze einen geeigneten Bediennachweis.

Die Entwicklung kann die Tokens im nativen Archiv `design.penpot` unter `files/<datei-id>/tokens.json` nachschlagen. Prüfe auch aktives Set, Theme und Verwendung. Für die manuelle Bearbeitung lässt sich `design.penpot` in eine kompatible lokale Penpot-Instanz importieren. Ein externer Import erzeugt eine getrennte Kopie. Führe gemeinsame Änderungen über die Designer-Sitzung und den vollständigen Export zurück.

Der Orchestrator sichert ausschließlich die zugehörigen Änderungen der App zusammen. Verlinke im Epic den passenden Abschnitt von `mockups/<app>/README.md` und in jeder Story die zugehörigen PNGs. Verwende GitHub-Links mit der vollständigen Commit-SHA. Prüfe die hochgeladene Revision und die Erreichbarkeit. Die Designfreigabe gilt für den geprüften Stand. Für die spätere Gegenüberstellung öffne diesen Commit, auch wenn der Branch inzwischen weiter ist. [Ablage vor dem Story-Branch](development-process.md#epic-refinement-mit-oberfläche) · [Unabhängige Prüfung](design-reviewer.md)

## Betrieb und Wiederaufnahme

Der [separate Compose-Stack](../../tools/penpot/compose.yaml) nutzt die offiziellen Penpot-Images und ein internes Netz ohne veröffentlichte Ports. Ein kurzlebiger Chromium-Prozess öffnet die Datei in der lokalen Instanz und verbindet das integrierte Plugin mit dem offiziellen MCP-Server. Er verwendet die Browserlaufzeit des Exporter-Images. Kein lokaler Desktop-Tab, externer Fontdienst oder Penpot-Cloudkonto ist nötig. Der verwendete Modellanbieter und GitHub bleiben eigenständige Datenwege. Verwende ausschließlich geeignete synthetische Inhalte. [Quellen und Versionsgrenzen](../sources/penpot.md)

- Im Test auf Linux/amd64 belegten die sechs Docker-Images zusammen rund 5,5 GB. Während der Bearbeitung waren rund 3,7 GiB RAM belegt. Plane zusätzlich Platz für Entwürfe und die laufende Anwendung ein. Die Werte hängen vom Entwurf und der Umgebung ab.
- Pro Worktree arbeitet eine Sitzung. Die Sitzungskennung dient der Zuordnung. Sie trennt keine Benutzer mit gemeinsamem Shell- und Docker-Zugriff. Das lokale Konto, Datenbankpasswort und der Serverschlüssel entstehen automatisch. Sie und die Zuordnung der Arbeitsfassungen liegen unter `~/.local/share/penpot-<kennung>/`. Datenbank und Assets liegen in benannten Docker-Volumes. Keine Zugangsdaten, Datenbankkopien, Profile oder Serverlogs einchecken.
- Nach 20 Minuten ohne Werkzeugaufruf wird die Instanz geschlossen. Öffne sie bei Bedarf erneut. Ist nach einem Prozessabbruch noch ein Stack aktiv, prüfe `docker compose ls` und beende ihn im betroffenen Worktree mit `npm --prefix tools run penpot:stop`. Bei laufender Bearbeitung schließt die zuständige Sitzung mit `penpot_close`. Erhalte die Volumes.
- Bei einem Timeout zuerst den Stand lesen. Ein Schreibvorgang kann bereits ausgeführt sein. Wechselt der Branch oder ändert sich die Galerie während der Arbeit, unterbrich den Export. Eine lokale Fassung lässt sich am gleichen Branch und Ausgangsstand wieder öffnen. Sichere offene Änderungen dort separat, bevor du sie auf die jüngste gemeinsame Datei überträgst. Binärkonflikte werden durch Übernahme der nötigen Gestaltungsänderungen in Penpot und erneuten Export gelöst. Vergleiche beide Ausgangsfassungen. Die geprüfte Git-Fassung ist der Übergabestand zwischen Arbeitsumgebungen.
- Bei einem harten Abbruch kann unter `mockups/.penpot-<app>-…/` ein Zwischenstand bleiben. Prüfe zuerst, dass kein Export läuft. Sichere den Ordner außerhalb des Checkouts. `previous/` enthält gegebenenfalls die bisherige Galerie, `next/` den begonnenen Export. Fehlt die App im Checkout, stelle die vollständige bisherige Galerie wieder her. Prüfe sie mit `mockups:check` und öffne dann die lokale Arbeitsfassung erneut. Lösche die Sicherung erst nach dem Abgleich.
- Bei einem Import-, Plugin- oder Exportfehler prüfe die [Versionen und Schnittstellen](../sources/penpot.md), Docker-Speicher, Board-Namen, ganzzahlige Abmessungen und eingebettete Medien. Pro Galeriedatei gilt eine Grenze von 32 MiB, für die geprüften entpackten Ebenen zusammen 128 MiB. Rasterbilder und Boards sind auf je 24 Megapixel begrenzt. Fehlt ein belastbarer Export, bleibt die betroffene Designprüfung offen.
