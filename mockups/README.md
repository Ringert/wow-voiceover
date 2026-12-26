# Mockups

Der erste [Penpot-Export](../wiki/standards/penpot.md) legt `mockups/<app>/` mit der bearbeitbaren `design.penpot`, den PNGs und einer Galerie in `README.md` an. Verwende dieselbe App-Datei über alle Epics hinweg.

Prüfe die Galerie im Dev Container mit `npm --prefix tools run mockups:check` und öffne die betroffenen Bilder. Verlinke die geprüfte Fassung am Entwurfscommit im Epic und in den Storys.

Hierher gehören nur Entwürfe mit synthetischen Inhalten und geeigneten Medienrechten. Produktbuilds und öffentliche Auslieferung schließen diesen Ordner aus.
