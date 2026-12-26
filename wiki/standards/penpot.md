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
  at: "2026-12-26T14:14:12Z"
---

# Penpot im Epic-Refinement

Bei neuen oder visuell geänderten Ansichten entsteht der Entwurf während des [Epic-Refinements](development-process.md#epic-refinement-mit-oberfläche). PO und Entwicklung öffnen die verlinkten PNGs direkt auf GitHub. UI bearbeitet die gemeinsame Penpot-Datei im Dev Container. Für unveränderte Wiederverwendung ist die bestehende Produktansicht ausreichend. [Umfang und Größen](ui-ux.md#entwurfsumfang)

## Ein Designsystem je App

Verwende ein dauerhaftes Kürzel für die Oberfläche. Mobil und Desktop derselben Web-App gehören zusammen. Trenne eigenständige Apps mit abweichenden Plattformregeln. Übernimm gemeinsame Markenentscheidungen aus dem [Projektleitfaden](../project/ui-ux.md). Der erste Export legt den App-Ordner unter [mockups/](../../mockups/README.md) an.

- In `design.penpot` bleiben Seiten, Ebenen, Texte, Komponenten, deren Instanzen und semantische Tokens editierbar. Prüfe zunächst vorhandene Seiten und das Produkt. Führe eine gemeinsame Systemseite für Farbrollen, Schrift, Abstände und wichtige Komponenten mit ihren Zuständen. Nutze diese Bausteine in den Epic-Seiten wieder. Bei Änderungen eines Bausteins vergleiche auch eine frühere Verwendung vor und nach der Anpassung.
- Lege pro Ansicht, relevantem Zustand und Darstellungsgröße ein oberstes Board mit ganzzahligen Pixelmaßen an. Benenne es nach dem Schema `<gruppe> / <bildschirmkürzel>`. Die Gruppen sind `system`, `epic-<nummer>`, `bug-<nummer>` und `direct` für Direktaufträge ohne Ticket. Verwende die GitHub-Nummer des Epics oder Bugs. Nur so bezeichnete oberste Boards erhalten eine PNG-Vorschau. Jede übergabefähige Galerie enthält mindestens ein `system`-Board. Andere Ebenen bleiben **in der eingecheckten Datei**. Entferne verworfene Skizzen und prüfe auch ausgeblendete Inhalte, eingebettete Medien und Metadaten.
- App- und Bildschirmkürzel beginnen mit einem Kleinbuchstaben, danach sind `a–z`, `0–9` und `-` zulässig, insgesamt bis 80 Zeichen. Verwende keine Windows-Gerätenamen. Gleiche Namen auf verschiedenen Seiten kollidieren innerhalb derselben Gruppe. Bei einer Überarbeitung behält derselbe Screen seinen Pfad. Frühere Fassungen liegen in Git.
- `README.md` zeigt die Galerie mit Größen und enthält Prüfsummen für die Quelle und jedes PNG. Pfade und Prüfsummen entstehen beim Export. Zusätzliche Notizen, manuell ersetzte PNGs oder Dateien in den App-Ordnern verhindern die sichere Aktualisierung. Akzeptanz, Zuordnung und Reviewentscheidung gehören ins Ticket.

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
