# Projekt-Setup und Ralph

Dieses Projekt hat auf dem Zielbranch keinen verwendbaren Ralph-Controller. Es erhält zuerst den Setup-Einstieg; der Agent plant die Nachrüstung, ohne bestehende OpenCode- oder Build-Konfiguration zu ersetzen.

`npm run setup` startet die projektbezogene Einrichtung. Der Dialog prüft die vorhandene Architektur und alte Branches, bevor er Änderungen vorschlägt. Offene Arbeit bleibt in `.local/tools/setup/TODO.md`. Keine laufenden Signal-Daten, Journale oder Secrets zwischen Projekten kopieren. Vor einer produktiven Nutzung GitHub-App, Signal-Bindung und echtes Deployment im jeweiligen Container testen.

Bestehende Release-Branches bleiben unverändert. `dev` und `staging` nur von einem ausgewählten Ausgangscommit einrichten; `main` ist die Release-Linie. Die Workflow-Beispiele sind inaktiv.
