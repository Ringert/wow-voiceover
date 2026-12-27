# Ralph im Projektordner

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Epic-Läufe arbeiten im vorhandenen Projekt-Checkout. Die lokale
Abnahme verwendet einen getrennten Prüfstand der integrierten Revision.
Vor der Übergabe an OpenCode wechselt Ralph auf den
Epic-Branch. Bei lokalen Änderungen oder einem unerwarteten Branch wechselt
er nicht. Während eines laufenden Epics den Branch nicht manuell wechseln.
Direkt-Pushes auf `dev`, `staging` und `main` sind nicht Teil des Ablaufs.

Starte im Projektterminal `npm run setup`. Der [Setup-Chat](../../wiki/project/project-initialization.md)
prüft die Übergabe bei ausgeschaltetem Ralph. Nach erfolgreichem Setup gibst
du selbst mit `npm run ralph` die Arbeit am ersten Epic unmittelbar frei.
Lass das Terminal offen. `npm run ralph -- status` zeigt den aktuellen Stand.

## Zugänge und Freigaben

Der Inhaber richtet die GitHub-App des Projekts und den
Branchschutz ein. Die [Ersteinrichtung](../../wiki/project/erste-einrichtung.md)
beschreibt den App-Zugang über HTTPS und den optionalen
[getrennten Controller](../../wiki/project/erste-einrichtung.md#getrennten-controller-einrichten).
Im Dev Container verwenden Git und `gh` nur diese App. Bei automatischem
Merge übernimmt der Controller den Push des Epic-Branches über
`node tools/ralph/push-branch.mjs`. Sein Schreibzugang bleibt auf dem Host.
Der Inhaber mergt den Einrichtungs-PR vor der Registrierung eines neuen
Pflichtstatus `ralph/epic-review`.

Das [private Profil](../../wiki/project/epic-loop.md#testweg-wählen) regelt
Merge und Testfreigabe unabhängig. Im Inhaberprofil mergst du den geprüften
Epic-PR. Nur bei `merge: "ralph"` darf der Controller nach Freigabe durch den
separaten Review-Bot und erfolgreicher Pflicht-CI den geprüften Head nach
`dev` mergen. Bei `feedback: "required"` wartet Ralph auf deine
[Testfreigabe](../../wiki/project/epic-loop.md#steuerung-und-freigaben).
Bei `continue` braucht er die lokale Abnahme und alle
[Testnachweise](../../wiki/project/setup-infrastructure.md#beispiel-für-den-privaten-adapter)
derselben Merge-Revision.

Schreib in die gekoppelte Signal-Gruppe, was dir beim Testen auffällt.
Ohne andere Angabe gilt der neueste `dev`-Build. Du kannst mehrere Nachrichten
schicken. Mit „Du kannst weitermachen“ schließt du die Runde ab. Ralph ordnet
offene Punkte dem Backlog zu und zieht nötige Korrekturen vor. Auch eine
Freigabe direkt nach dem Merge bleibt bis zum geprüften Teststand gespeichert.
Eine Buildnummer, ein Start- oder ein Abschlussbefehl sind dafür nicht nötig.

Nach Übernahme der neuen Signal-Bridge den Dev Container einmal mit dem
bisherigen Home-Volume neu bauen. Starte Ralph im Terminal wieder selbst.
Frühere Chatnachrichten werden beim Update nicht als Freigaben neu bewertet.

## Neustart und Wiederanlauf

Du kannst die OpenCode-Hauptsitzung von Ralph löschen, um den Chatkontext
zu leeren. Beim nächsten regulären Prüfschritt erkennt Ralph die fehlende
Sitzung und legt für den laufenden Auftrag einen frischen Chat an. Das
Journal, der Branch, der PR und offene Signal-Fragen bleiben erhalten.
Ein erneuter Startauftrag ist dafür nicht nötig. Ein archivierter oder
pausierter Chat und ein vorübergehender Verbindungsausfall lösen keinen
Wechsel aus.

Bei einer offenen Rückfrage prüft der Ersatzchat eines klassischen Laufs
zuerst nur die Frage und die zugehörigen Antworten. Bei Signal müssen die
Auflösung der Frage und die Übernahme im Chat vorliegen. Erst danach erhält
der neue Chat den Arbeitsauftrag mit dem gesicherten Fortschritt und einer
eventuell laufenden Reparatur. Eine Abschlussmeldung führt zur Prüfung.
Geht die Zustellquittung vor einer weiteren Frage verloren, prüft Ralph
die Übernahme durch den Chat oder liest den Auftrag anhand seiner Kennung
in der Warteschlange und im Verlauf nach. Einen bereits angenommenen
Auftrag sendet Ralph nach der Antwort kein zweites Mal.

Im laufenden Epic prüft Ralph auch während `waiting` den bestehenden PR.
Ein abgesendetes Änderungsreview oder ein inhaltliches Kommentarreview
des Inhabers löst einen Arbeitsauftrag in derselben OpenCode-Sitzung aus.
Ralph lädt den Stand vor der Übergabe erneut. Hat sich der Branch während
einer Wartezeit verschoben, gleicht OpenCode neu eingegangene Änderungswünsche
mit der neuen Revision ab. Eine frühere Freigabe gilt nur für ihren Commit.
Offene Signal-Fragen mit `--request` brauchen weiterhin die zugehörige
Antwort und die Übernahme durch OpenCode. Währenddessen merkt Ralph das
Review vor. Bei einem bloßen Kommentar ohne Codeänderung dokumentiert
OpenCode die Antwort mit `progress`.

Im Leerlauf folgen reguläre Prüfungen nach 30 Sekunden, kurze Signal-Prüfungen
bei aktiver Verbindung nach spätestens fünf Sekunden zwischen den Arbeitsschritten.
Alle fünf Minuten zeigt das Terminal Phase, Verbindung und Zeit seit der
letzten Prüfung. Nach einem fehlgeschlagenen Poll wächst die Pause von
fünf auf höchstens 60 Sekunden. Ein hängender Signal-Schritt erhält 60 Sekunden,
ein regulärer Schritt 180 Sekunden. Abnahme und Testauslieferung behalten
ihre eigenen Zeitgrenzen. Ein laufender OpenCode-Auftrag darf länger dauern.

Nach einer Aktualisierung muss der laufende Epic-Branch die neuen
Ralph-Dateien enthalten. Beende den Vordergrundprozess, übernimm den
aktualisierten Integrationsstand in den Epic-Branch und starte im selben
Projektordner wieder `npm run ralph`. Behalte Journal, Home-Volume
und Signal-Bindung. Eine Pause oder Testsperre bleibt erhalten.
Der Setup-Chat lässt bestehende Läufe und ihre Profile unverändert.

Ist nur das lokale Ralph-Journal verloren, gleicht Ralph den Stand mit GitHub
ab: den vorhandenen Epic-Branch übernehmen, einen offenen PR weiterführen oder
bei einem nachgewiesenen Merge den exakten Beta-Build abwarten. Die
Projektkonfiguration, GitHub-App und Signal-Einrichtung müssen verfügbar sein.
Bei manueller Testfreigabe prüft Ralph den GitHub-Beleg für genau diesen Build.
Er enthält die Zuordnung zu Epic, Commit und Build ohne den Feedbacktext.
Im Epic-Modus enthält der Review-Status der Projekt-App am geprüften
Head die PR-Nummer, die Freigabeart und einen Fingerabdruck der vereinbarten
Git-, Merge- und Testoptionen. Der Wiederanlauf prüft diese Angaben, den
Merge-Akteur und die Integration auf `dev`. Bei einer Abweichung zuerst das
ursprüngliche Profil wiederherstellen und die offene Freigabe prüfen.
Bei einem unklaren jüngsten Merge bleibt der Wiederanlauf stehen.
Für wiederhergestellte externe Testziele mit `epicPolicy` führt Ralph
nur `lookup` aus. Fehlt der Auftrag, zuerst [beim Anbieter abgleichen](../../wiki/project/setup-infrastructure.md#beispiel-für-den-privaten-adapter).
Für einen Branch vor dem ersten PR liegt der Profilbeleg als
`branch-<Epic>-<Runde>.json` beim privaten Journal. Bei fehlendem Beleg
zuerst die vorhandene Arbeit und das ursprüngliche Profil abgleichen.
Eine neue Konfiguration ersetzt keine ausstehende Testentscheidung.
Ohne Beleg für ein laufendes oder integriertes Epic bleibt der Start gesperrt.
Prüfe mit `npm run setup` den Stand und die Übergabe erneut. Das gilt auch
für ein vor der ersten Übergabe verlorenes Journal.

Vorhandene lokale Änderungen im Epic-Branch sind Teil der Übergabe an OpenCode.
Ralph setzt den Checkout nicht zurück und überschreibt keine kollidierenden
Dateien beim Branchwechsel. OpenCode entscheidet anhand des Diffs, welche
Änderungen passend, unvollständig oder überholt sind.
