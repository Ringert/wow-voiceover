---
type: Policy
title: UI/UX-Regeln
description: Verbindet vertraute Nutzerwege und eigenständige visuelle Gestaltung mit der unabhängigen Prüfung von Entwurf und gerenderter Umsetzung.
tags:
  - shared
  - ui-ux
status: stable
scope: shared
sources:
  - id: projektvorlage-29
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/59f80fa296ddfd81a82281a2e7bcf1d2157b56d6/wiki/standards/ui-ux.md
  - id: original
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/c183c5095191ea9cb2baa38af8a4c5fddd05ecec/documentation/standards/ui-ux.md
    title: "Vorlage vor der Wiki-Migration: standards/ui-ux.md"
  - id: gestaltungsgrundlagen
    resource: references.md#ux-designer
  - id: penpot
    resource: penpot.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# UI/UX-Regeln

Diese Regeln gelten für die im Auftrag benötigten Benutzeroberflächen. Sie schreiben keine Website, kein Portal, keine Markenrichtung und kein Komponentenframework vor. Erlebnisziel, gemeinsame Gestaltung und umgesetzte Oberflächen stehen im [UI-Leitfaden des Projekts](../project/ui-ux.md).

Die hier beschriebene Aufteilung zwischen UX, UI und unabhängiger Designprüfung gilt in [OpenCode](../project/opencode.md). Im seriellen [Codex-Ablauf](ux-designer.md#gestaltung-in-codex) verantwortet der UX Designer auch den visuellen Entwurf. Die zusätzlichen OpenCode-Rollen entfallen dort.

## Gemeinsame Designsprache

Wer in zwei Produktbereichen dieselbe Aufgabe ausführt, soll den vertrauten Weg wiedererkennen und sein Wissen unmittelbar anwenden können. Bewahre bei passenden Abläufen die tragenden Beziehungen von Inhalten, Aktionsorten und Bedienung. Das gilt auch für rein funktional formulierte Aufträge. Bestehende Produktvorgaben bleiben verbindlich.

Der [UX Designer](ux-designer.md) klärt Nutzerwege, Texte und Zustände. Der [UI Designer](ui-designer.md) verantwortet die visuelle Gestaltung. Beide beachten Produkt-, Marken- und Plattformvorgaben. Begründe Abweichungen anhand der Aufgabe, des Zustands, der Plattform, der Barrierefreiheit oder des angestrebten Produkterlebnisses. Begrenze sie auf den betroffenen Teil. Enthält die Referenz einen Fehler oder eine Barriere, führe die geeigneten Teile fort und begründe die Korrektur. Ein gemeinsames Bedienelement allein legt den Aufbau einer neuen Ansicht nicht fest.

Nutze innerhalb dieses Aufbaus vorhandene semantische Tokens und Komponenten. Für wiederkehrende Typografie, Farbrollen, Abstände und Interaktionen gelten die Verwendungsregeln des Produkts. Neue Muster oder Varianten werden anhand ihres Nutzens und betroffener Verwendungsstellen entschieden. Eine gemeinsame Änderung wird mit ihren Auswirkungen geplant. Der Leitfaden referenziert maßgebliche Token-/Komponentenquellen, statt deren Werte manuell zu duplizieren. Neue Entscheidungen stehen zunächst in der Story. Der Documentation Writer dokumentiert wiederkehrende, umgesetzte Entscheidungen im selben PR gemäß [Dokumentationsstandard](documentation.md).

## Nutzerfluss und Gestaltung

Folge dem Nutzerweg vom regulären Einstieg bis zum Ergebnis. Öffne plausible Vergleichsansichten im Produkt, auch in anderen Modulen und Epics. Entscheide **je betroffenem Schritt** anhand von Nutzerziel, Entscheidung oder Handlung, Bedienfolge und Informationsbedarf einschließlich Zustand und Inhaltsumfang. Die Referenz für eine Auswahl kann aus einem anderen Fachbereich stammen als die Referenz für den anschließenden Abschluss. Begründe die Wahl knapp, wenn mehrere Ansichten ernsthaft passen. Fehlt ein geeignetes Gegenstück, leite den Entwurf aus Produkt- und Plattformregeln ab. Halte fest, welcher Bestand fehlt oder unzugänglich war und was sich deshalb nicht vergleichen ließ.

Betrachte jede maßgebliche Referenz als ganze Ansicht. Übernimm die passende Aufteilung und Begrenzung ihrer Flächen, die Zuordnung und Reihenfolge der Inhalte, die Informationshierarchie und die Platzierung der Aktionen. Bewahre die für diese Aufgabe tragenden Beziehungen, etwa gemeinsame Text- und Bildkanten, über Spalten fluchtende Elemente, Abstände und die Verankerung einer Aktion bei unterschiedlich hohen Inhalten. Diese Beziehungen bestimmen, wo sich Handlungen wiederfinden und worauf sie wirken.

- Jede Ansicht beantwortet eine erkennbare Hauptfrage und bietet einen verständlichen nächsten Schritt. Informationshierarchie, Sprache und Interaktion machen Systemzustand und mögliche Aktionen klar.
- Konkrete, sichtbare Überschriften und Beschriftungen erklären die Ansicht auch ohne Produktvorwissen. Nötige Feld- und Handlungshilfen stehen am Ort der Aufgabe. Hover und das HTML-`title`-Attribut tragen keine notwendige Erklärung. Die verbindlichen redaktionellen und prüfbaren Einzelregeln stehen im [UX-Rollenvertrag](ux-designer.md#verständliche-ui-texte-entwerfen).
- Verwende für wiederkehrende Handlungen die vertrauten Begriffe. Passe Informationsdichte und Komposition dort an, wo es die konkrete Nutzungssituation erfordert.
- Responsives Verhalten folgt Inhalt und Arbeitsablauf. Kleine Ansichten werden nicht durch bloßes Zusammenschieben einer Desktopansicht erzeugt.
- Kerninhalte und zentrale Handlungen hängen nicht von dekorativer Bewegung, Canvas oder WebGL ab. Öffentliche Informationsinhalte sollen auch bei fehlender Clientausführung zugänglich sein. Grenzen zwingend interaktiver Funktionen werden verständlich erklärt.
- Sichtbarkeit, Bearbeitungsstand, Freigabe und Lebenszyklus werden im zuständigen Arbeitsbereich erkennbar. Andere Nutzer sehen ausschließlich für sie zulässige Informationen, ohne Hinweise auf verborgenen internen Bestand.
- Formulare fragen nur benötigte Daten ab, behalten Eingaben nach behebbaren Fehlern und zeigen verständliche Feldfehler sowie bei Bedarf eine fokussierbare Fehlerzusammenfassung. Ein unklarer Ausgang einer wirksamen Aktion braucht Statusabgleich vor erneuter Ausführung.

## Entwurfsumfang

**Grunddesign.** Bei neuen Projekten bestimmt der Nutzer die Richtung im [Dialog mit dem Designer](grunddesign.md). Erst nach der Bildauswahl erstellt UI die editierbare Vorlage für alle geplanten Ansichten und benötigten Komponenten. Beim ersten Produktauftrag ist der geprüfte Entwurf die Referenz, auch wenn noch keine Produktansicht vorliegt.

**Direkte Wiederverwendung.** Sind Ablauf, Texte und Darstellung geklärt und bleibt die Gestaltung unverändert, arbeitet der Developer direkt mit der bestehenden Ansicht. Es braucht keinen pauschalen UX-, UI- oder Design-Review-Auftrag. Die Prüfung der betroffenen Ansicht im Produkt bleibt bestehen. Eine offene Frage allein zu Text oder Bedienung geht an UX.

**Offene Nutzerführung.** UX entscheidet über Kernablauf, Inhaltsbedarf, UI-Texte und relevante Initial-, Lade-, Leer-, Erfolgs-, Fehler-, Offline-, Wiederholungs- oder Berechtigungszustände. Bereits geklärte Entscheidungen aus der Story oder dem Produkt werden weiterverwendet.

**Neue oder visuell veränderte Ansichten.** UI gestaltet die betroffenen Screens und neuen Zusammensetzungen und öffnet den gerenderten Entwurf neben der maßgeblichen Referenz. Eine produktionsreife Gestaltung hat eine erkennbare, zur Aufgabe passende Idee. Komposition, Typografie, Farbe, Rhythmus und Bildsprache unterstützen sie bis in die Details. Gruppierung, Ausrichtung und Aktionsplätze sind in der Ansicht selbst erkennbar. UI korrigiert sichtbare Brüche vor der Übergabe. Neue Muster, Animationen und Komponenten brauchen einen konkreten Nutzen.

Bilde den bekannten Gesamtumfang des Features mit repräsentativen, realistischen synthetischen Inhalten ab, etwa mit mehreren unterschiedlich langen Einträgen trotz eines einzigen Eintrags im ersten Lieferschritt. Vergleiche responsive Entwürfe und ihre Umsetzung mindestens breit und schmal, je Größe mit vergleichbarem Zustand, Inhalt und verfügbarem Platz. Weitere Größen richten sich nach einer konkreten Frage. Verändern spätere Inhalte, Schritte oder Varianten den gemeinsamen Ablauf wesentlich, prüfe seine Gesamtwirkung erneut. Bei einer lokalen Textkorrektur ohne Layoutwirkung genügt die gezielte Prüfung der betroffenen Stelle im Kontext.

Im [Epic-Refinement](development-process.md#epic-refinement-mit-oberfläche) entstehen in OpenCode neue und geänderte Ansichten in [Penpot](penpot.md). Halte pro App eine bearbeitbare Datei mit gemeinsamen Komponenten und Tokens sowie PNG-Vorschauen unter `mockups/` aktuell. Öffne vorhandene Screens auch aus benachbarten Epics. Vergleiche die Folge der Ansichten auf konsistente Navigation, Aktionsplätze, Typografie, Farbe, Abstände und Rückmeldungen. Begründe neue Varianten anhand des Nutzerwegs.

Verlinke die Galerie im Epic sowie die passenden Screens und Entscheidungen je Story am geprüften Commit. Die Mockups bleiben eine veränderbare Designvorlage. Bei geänderten Anforderungen entwickle die betroffenen Entwürfe und gemeinsamen Komponenten in Penpot weiter. Prüfe die Folgen für bisherige Verwendungen, hole für sichtbare Änderungen eine neue Designfreigabe ein und aktualisiere die Verweise auf den neuen Commit. Der Projekt-UI-Leitfaden beschreibt die übergreifenden, umgesetzten Grundlagen. Verwende bei fehlenden Medien oder Texten sichere Entwurfsalternativen und kennzeichne die noch nötige Verwendungsfreigabe. Für weitere Prototypen gelten die [Ablageregeln](governance.md#planungsartefakte-und-dauerhafte-dokumentation).

## Unabhängiges Design Review

Bei einem direkten Auftrag ohne Ticket oder PR hält der Orchestrator Entwurfsfassung, erreichbare Belege und Urteile im Auftragschat fest.

In OpenCode koordiniert der Orchestrator bei neuer oder veränderter Gestaltung zwei Prüfzeitpunkte. Vor der Umsetzung prüft der [Design Reviewer](design-reviewer.md) den gerenderten Entwurf. Anschließend vergleicht er die gerenderte Umsetzung am aktuellen Head mit der freigegebenen Referenz. Beide Schritte benötigen für ihren jeweiligen Stand eine Designfreigabe. Ein begründetes Veto führt zur Korrektur und Nachprüfung. Bei „Prüfung offen“ fehlt ein entscheidender Beleg. Der Orchestrator koordiniert die Rückgabe und hält das Urteil bei der zugehörigen Fassung fest. Das unabhängige Code Review bleibt bestehen.

## Accessibility

Für Weboberflächen ist WCAG 2.2 AA das gemeinsame interne Qualitätsziel für vollständige Kernabläufe. Bei anderen Oberflächen gelten entsprechende Plattformstandards. Konkrete zusätzliche Anforderungen werden im Projektkontext geklärt. Qualitätsziel, automatischer Prüfbericht und vollständiger Konformitätsnachweis bleiben unterschiedliche Aussagen.

Semantische Struktur, logische Überschriften, verständliche programmatische Namen, sichtbarer Fokus, Tastaturbedienung, geeignete Sprungnavigation, Kontraste, Reflow und Zoom bis 400 Prozent gehören zum Entwurf. Dialoge haben nachvollziehbare Fokusführung, eine geeignete Schließaktion und Fokus-Rückgabe. Information wird nie ausschließlich über Farbe, Position, Hover oder Bewegung vermittelt.

Fokussierte Elemente dürfen nicht vollständig durch eigene fixierte Flächen oder Überlagerungen verdeckt werden. Ziele für Zeigerbedienung erfüllen die zutreffenden WCAG-Regeln zu Größe beziehungsweise Abstand einschließlich ihrer Ausnahmen. Das sichtbare Icon allein beschreibt nicht zwingend die bedienbare Fläche.

`prefers-reduced-motion` und statische Alternativen werden unterstützt. Kein Scroll-Hijacking, Cursor-Ersatz, Autoplay-Ton, blockierendes Intro oder zeitkritischer Kernablauf ohne Alternative. Automatisierte Prüfungen ergänzen gezielte manuelle Tastatur-, Zoom- und Screenreader-Prüfungen.

## Performance und Nachweis

Prüfe die Eigenschaft dort, wo eine Abweichung erkennbar wird. Für inhaltsabhängige Ausrichtung variiere gezielt Textlänge, Eintragszahl oder optionale Abschnitte. Für Bedienung und Übergänge öffne die gerenderte Anwendung über den regulären Einstieg. Führe die betroffenen Schritte einschließlich relevantem Erfolg und Fehler aus. Ändert sich ein gemeinsam verwendeter Zustand, prüfe die betroffenen Nutzerwege in der relevanten Größe, bei zwei Ansichten also beide. Führe bei geänderter Interaktion auch den Tastaturweg mit Fokus und sichtbarer Rückmeldung aus. Ändert sich ein gemeinsam genutzter Layoutbaustein, vergleiche auch eine bestehende Verwendung unter vergleichbaren Bedingungen mit **ihrem Stand vor der Änderung**. Ein Vergleich zweier vom selben Umbau betroffener Ansichten kann eine gemeinsame Regression verdecken.

Verknüpfe die Gestaltungsgrundlage im UX-Abschnitt der Story und die Umsetzungsnachweise im PR. Die nächste Rolle muss die Belege erreichen und ihnen die wesentliche Beobachtung, den Entwurfs- oder Codestand und die entscheidenden Darstellungsbedingungen zuordnen können. Ein Bildpaar zeigt räumliche Beziehungen am bezeichneten Stand. Ein Komponentenverweis oder ein erfolgreicher Build genügt dafür nicht. Für einen Übergang braucht es eine geeignete Aufzeichnung oder einen nachvollziehbaren Bediennachweis am zugänglichen Ablauf. Nach Änderungen entscheidet deren Wirkung, für welche Darstellung ein früherer Nachweis noch gilt. Korrigierte Ansichten werden erneut gerendert und geprüft. Bei einem reinen Dokumentationsdelta ohne UI-Wirkung können die Aufnahmen vom benannten Codestand weiter gelten. Begründe die Wiederverwendung anhand des Deltas und ordne das nötige Urteil dem aktuellen Head zu.

Medien besitzen geeignete Dimensionen und belastbare Fallbacks. Effekte werden nur geladen, wenn ihr sichtbarer Nutzen die Kosten trägt, und blockieren weder Interaktion noch Lesbarkeit. Performance- und Accessibility-Budgets brauchen Methode und reale Messumgebung. Regressionen werden nicht durch gelockerte Grenzwerte verdeckt.

Automatische Tests ergänzen die Sicht- und Bedienprüfung bei konkreten, stabilen Regressionsrisiken auf der passenden Ebene der [Testpyramide](testing.md). E2E bleibt auf wenige zentrale Nutzerwege mit zusätzlichem Integrationsrisiko begrenzt. Visuelle Baselines brauchen einen stabilen visuellen Vertrag. Beurteile das neue Bild inhaltlich an der vereinbarten Referenz, bevor du es als Soll übernimmst. Wortlauttests an Regeldateien belegen die Anwendung dieser Regeln nicht.

## Prototypen

Ein Prototyp benennt ausführbare Ansichten, simulierte Zustände, Speicherverhalten und Prüfgrenzen im zugehörigen Ticket. Simulierte Anmeldung, getrennte Ansichten, Formulare oder Dateien beweisen weder Autorisierung noch Zustellung, Persistenz oder sichere Dateiverwaltung. Synthetische Daten und Assets mit belegten Rechten sind der Default. Interaktive Verknüpfungen innerhalb der Penpot-Datei bleiben erhalten. Separate ausführbare Prototypen bleiben temporär außerhalb des Checkouts. Darstellung und Prüfung erfolgen bei Bedarf mit vorhandenen Werkzeugen im laufenden Container. Dafür werden weder Projektinfrastruktur noch öffentliche Hostingwege eingerichtet.
