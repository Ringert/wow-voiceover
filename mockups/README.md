# Mockups

Private Vorschläge zur [Designwahl im Setup](../wiki/standards/grunddesign.md) und spontane Screenshots gehören nur in den ursprünglichen OpenCode-Hauptchat und den lokalen Arbeitsbereich. Erst für die gewählte Richtung legt der [Penpot-Export](../wiki/standards/penpot.md) `mockups/<app>/` mit der bearbeitbaren `design.penpot`, den PNGs und einer Galerie in `README.md` an. Standardmäßig entstehen Grunddesign und erster Nutzerweg im Setup. Weitere Wege folgen je Epic. Übernimm geeigneten Bestand oder gestalte auf Wunsch alle geplanten Wege im Vollentwurf. Bei `--no-ui` entfällt die Galerie.

Im Setup liegen System und gewählte Ansichten in `system/` und `setup/`. Prüfe die Galerie im Dev Container mit `npm --prefix tools run mockups:check` und öffne die betroffenen Bilder. Verlinke die geprüfte Fassung am Entwurfscommit im Einrichtungs-PR und später die passenden Screens in Epic und Storys. Ein vorhandener Screen behält auch bei Änderungen seinen Pfad.

Hierher gehören nur Entwürfe mit synthetischen Inhalten und geeigneten Medienrechten. Produktbuilds und öffentliche Auslieferung schließen diesen Ordner aus.
