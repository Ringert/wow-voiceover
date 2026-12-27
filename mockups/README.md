# Mockups

Die Vorschläge zur [Designwahl im Setup](../wiki/standards/grunddesign.md) bleiben bis zur Auswahl lokal und in der vorgesehenen Signal-Gruppe. Erst für die gewählte Richtung legt der [Penpot-Export](../wiki/standards/penpot.md) `mockups/<app>/` mit der bearbeitbaren `design.penpot`, den PNGs und einer Galerie in `README.md` an. Die Datei enthält alle geplanten Ansichten und benötigten Komponenten. Entwickle diese Vorlage über die Epics hinweg weiter.

Im Setup liegen System und gewählte Ansichten in `system/` und `setup/`. Prüfe die Galerie im Dev Container mit `npm --prefix tools run mockups:check` und öffne die betroffenen Bilder. Verlinke die geprüfte Fassung am Entwurfscommit im Einrichtungs-PR und später die passenden Screens in Epic und Storys. Ein vorhandener Screen behält auch bei Änderungen seinen Pfad.

Hierher gehören nur Entwürfe mit synthetischen Inhalten und geeigneten Medienrechten. Produktbuilds und öffentliche Auslieferung schließen diesen Ordner aus.
