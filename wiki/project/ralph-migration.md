# Projekt-Setup und Ralph

Stand der übernommenen Setup-Dateien und gemeinsamen Arbeitsregeln: [Codex-Projektvorlage `be7ce07`](https://github.com/Ringert/Codex-Projektvorlage/tree/be7ce07b708cbd37a28e9b1ef425b2b4161123df). Das ist kein identischer Laufzeitstand: Die vorhandene Containerbasis und der Produkttest bleiben projektspezifisch.

Dieses Projekt hat auf dem Zielbranch keinen verwendbaren Ralph-Controller. Es erhält zuerst den Setup-Einstieg; der Agent plant die Nachrüstung, ohne bestehende OpenCode- oder Build-Konfiguration zu ersetzen.

`npm run setup` startet die projektbezogene Einrichtung. Der Dialog prüft die vorhandene Architektur und alte Branches, bevor er Änderungen vorschlägt. Offene Arbeit bleibt in `.local/tools/setup/TODO.md`. Die aktuelle Vorlagenlaufzeit biegt GitHub-HTTPS im geeigneten Container auf die Projekt-App um, prüft Signal im Leerlauf alle fünf Sekunden, protokolliert Ein- und Ausgänge im Projektterminal und gibt freie Fragen an OpenCode weiter. Diese Funktionen erst gemeinsam übernehmen, nachdem der Container und seine Build-Befehle berücksichtigt sind. Der Setup-Einstieg allein stellt sie nicht bereit und aktiviert sie nicht. Keine laufenden Signal-Daten, Journale oder Secrets zwischen Projekten kopieren. Vor einer produktiven Nutzung GitHub-App, Signal-Bindung und echtes Deployment im jeweiligen Container testen.

Bestehende Release-Branches bleiben unverändert. `dev` und `staging` nur von einem ausgewählten Ausgangscommit einrichten; `main` ist die Release-Linie. Die Workflow-Beispiele sind inaktiv.
