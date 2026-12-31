# Ralph im Projektordner

`npm run setup:check -- mobile` zeigt den aktuellen [Mobilstatus](../../wiki/project/opencode-mobile.md). Auf dem iPhone aktivierst du **Always Notify** im jeweiligen Chat. Die Probe ist im Setup möglich. Ralph bleibt hier aus.

Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.

Ralph arbeitet im Projekt-Checkout auf dem Branch des Epics oder eigenständigen Bugs. Vor dem Wechsel prüft er Branch und lokale Änderungen. Wechsle während eines Auftrags den Branch nicht manuell. Die lokale Abnahme verwendet einen getrennten Prüfstand der integrierten Revision.

- `npm run setup -- --status` zeigt den lokalen Bestand einschließlich Lücken und gespeicherter Profile.
- `npm run setup` öffnet den [Setup-Chat](../../wiki/project/project-initialization.md). Nur beim Erststart bereitet er die [Übergabe](../../wiki/project/epic-loop.md#start-im-neuen-projekt) mit `arm --setup` und `ready` vor.
- Nur du startest `npm run ralph` im Projektterminal. Lass es offen. Bei leerem Backlog wartet Ralph. [Status, Pause und Stopp](../../wiki/project/ralph.md#starten-und-wieder-übernehmen)
- [Spätere Profiländerungen](../../wiki/project/project-initialization.md#laufendes-projekt-ändern) prüfst du mit `npm run setup:check -- apply` vom integrierten `dev`. Die Vormerkung gilt ab der sicheren Auftragsgrenze. `hold` sperrt neue Ralph-Merges oder Lieferungen sofort, `release` hebt die jeweilige Sperre auf. Bereits ausgelöste Jobs laufen weiter. `discard` verwirft die Vormerkung. Integrierte Änderungen nimmst du über einen geprüften Revert zurück.

## Zugänge und Freigaben

Im Dev Container verwenden Git, `gh`, OpenCode und Ralph dieselbe
[Projekt-App über HTTPS](../../wiki/project/erste-einrichtung.md).
Arbeitsbranches lassen sich direkt mit `git push` veröffentlichen.
Für Änderungen an `.github/workflows/` erteilst du der App in GitHub
**Workflows: Read and write**. GitHub setzt die Branchregeln durch.

[project.config.json](../../project.config.json) regelt [Merge und Testfreigabe](../../wiki/project/epic-loop.md#steuerung-und-freigaben) unabhängig. Der Bootstrap erzeugt `app-profile.json`. Private Adapter und GitHub-Project-Felder stehen in `config.json`. Nur aktive erforderliche Lieferziele auf `dev` brauchen den [Adapter](../../wiki/project/setup-infrastructure.md#beispiel-für-den-privaten-adapter). Die lokale Abnahme in `ralph.acceptance.json` ist Pflicht.

Ralph öffnet pro Versuch einen PR nach `dev`. Ein unbeteiligter Code Reviewer prüft den aktuellen Head. Der Orchestrator meldet die Freigabe mit `progress --review <PR>:<SHA>`. Bei `merge: owner` mergst du. Bei `merge: ralph` meldet Ralph genau diese SHA an GitHub zum Merge. Interne Reviews ersetzen keine von GitHub verlangte persönliche Freigabe.

Bei `feedback: required` wartet Ralph zusätzlich auf deine Testfreigabe. Bei `continue` braucht er die lokale Abnahme und alle Pflichtnachweise derselben Merge-Revision. Schreib [Feedback oder Rückfragen](../../wiki/project/ralph.md#rückfragen-und-feedback) in den dauerhaften Ralph-Hauptchat in OpenCode. Ohne andere Angabe gilt der neueste `dev`-Build.

## PR ohne Merge geschlossen

Ein ohne Merge geschlossener PR beendet den Versuch. Der Branch bleibt erhalten. Ralph öffnet den PR nie wieder und setzt die Arbeit auf diesem Branch nicht fort. Willst du am selben PR Änderungen, lass ihn offen und nutze **Request changes**.

Im Epic-Modus zeigt `npm run ralph -- status` bei `active.phase: "closed-pr"` das Ticket, den PR und die verfügbaren Befehle. Der Hauptchat prüft deine Vorgaben, das Ticket, den Schließgrund und spätere Korrekturen. Bleibt die Absicht unklar, fragt Ralph einmal nach. Auch bei offener Frage prüft der Hauptchat neue Hinweise des Inhabers in Ticket, PR und Reviews. Er bleibt bei derselben Frage. Beispiel für Ticket #17 und PR #42:

- **„Setz #17 neu um.“** `active.retry` lautet `npm run ralph -- retry 17:42`. #17 bleibt reserviert. Wenn der Hauptchat frei ist, beginnt Ralph auf `feature/epic-17-retry-42` vom aktuellen `origin/dev`. Ein neuer PR und ein unabhängiges Review folgen. Auch bei einem weiteren Versuch stammt die Endnummer vom zuletzt geschlossenen PR. Bei Bugs bleibt der GitHub-Zyklus getrennt, etwa `feature/bug-17-r2-retry-42`.
- **„Verwirf das ganze Epic #17.“** `active.cancel` lautet `npm run ralph -- cancel 17:42`. Ralph nimmt diese Ticketrunde dauerhaft aus der Auswahl im Journal und prüft das nächste freie Ticket. Ein auf GitHub als **Not planned** geschlossenes Ticket erkennt er selbst. Wenn eine ausstehende Lieferung die Korrektur braucht, kläre die Bindung im Hauptchat. Ralph gibt die Lieferung durch einen Verzicht nicht frei.

Bei einer Rückfrage oder erneuten Auswertung enthalten die Befehle im Status zusätzlich `--request <Stand>`. Verwende jeweils den vollständigen Befehl. Eine neue Antwort macht den früheren Befehl ungültig. Ralph gleicht die Inhaberhinweise auf GitHub auch nach einer Kartenauswahl und direkt vor der Entscheidung ab. Haben sie sich geändert, prüft der Hauptchat die zeitliche Reihenfolge und die jüngste eindeutige Vorgabe. Das gilt auch, wenn der Neuanfang an einer offenen Voraussetzung hängt.

Findet Ralph beim ersten Befehl noch ungelesene Inhaberhinweise, wartet er auf die Auswertung im Hauptchat. Bei einer erneuten Auswertung oder frei formulierten Kartenantwort zeigt der Status die neuen Befehle ab der Vorbereitung der Übergabe. Ralph nimmt die Entscheidung erst an, wenn der zugehörige Auftrag samt vorliegender Antwort den Hauptchat erreicht hat. Fehlt die Quittung, prüft Ralph den Eingang direkt in OpenCode.

Unterbrechen Pause oder Stopp eine laufende Auswertung, erhält der Hauptchat sie beim Fortsetzen mit einer neuen Kennung. Das gilt auch für eine frei formulierte Kartenantwort. Die frühere Antwort dient nur als Kontext. Eine noch ungelesene Korrektur bleibt erhalten, auch wenn sie zusammen mit einer Statusfrage oder unmittelbar vor einer Pause eingeht. Ohne eine eigene eindeutige Vorgabe bleibt dieselbe Frage offen.

Bis OpenCode den Arbeitsauftrag annimmt, prüft Ralph auch einen bereits gewählten Neuanfang erneut. Blockieren zum Beispiel lokale Änderungen den Branchwechsel und du änderst danach deine Vorgabe im Hauptchat oder am PR, geht dieselbe Entscheidung zurück an den Hauptchat. Ein inzwischen als **Not planned** geschlossenes Ticket prüft Ralph erneut vor dem Verwerfen. Bei einer frühen Fortschrittsmeldung oder verlorenen Quittung prüft Ralph den Auftrag anhand von Sitzung, Kennung und Text in der Warteschlange oder im Chat. Der vorbereitete Branch allein belegt keine Zustellung. Ralph legt keinen zweiten Auftrag an.

Auch verspätet eingelesene Antworten bleiben dem geschlossenen Versuch zugeordnet. Fehlt bei einem vorgemerkten Neuanfang der frühere Stand der Inhaberhinweise, gleicht Ralph die PR-Folge mit dem Journal ab. Der Hauptchat prüft die Entscheidung mit einer neuen Kennung. Ein schon in OpenCode eingegangener Arbeitsauftrag bleibt bestehen.

OpenCode liefert keinen Zeitpunkt der Kartenauswahl. Überschneiden sich eine Kartenantwort und eine Korrektur im Chat, prüft der Hauptchat beide zusammen. Die Reihenfolge des Einlesens entscheidet dabei nichts.

Ralph prüft vor der Entscheidung erneut PR, Branch, Profil und gespeicherten PR-Head. `epicLifecycle.closedPulls` zeigt die bisherigen Entscheidungen. Beide Befehle erhalten die GitHub-Tickets, Abhängigkeiten, letzte Lieferung sowie Pause und Stopp. `resume` allein entscheidet nichts. Bei lokalen Änderungen, einem bereits belegten neuen Branch oder abweichendem Werkzeugstand hält Ralph vor dem Wechsel an. Sichere lokale Arbeit und prüfe das integrierte `dev`. Übernimm keine Commits des verworfenen Branches.

## Neustart und Wiederanlauf

Öffne nach einem Neustart dieselbe OpenCode-Sitzung. Gleiche mit `npm run ralph -- status` den gespeicherten Stand, Branch, PR, Lieferungen und offene Fragen ab. Bewahre Journal und Home-Volume. Bei einer fehlenden Sitzung prüfe zuerst Projektzuordnung und Dienst. Eine Pause, ein archivierter Chat oder ein vorübergehender Verbindungsausfall berechtigen zu keinem Neustart des Auftrags.

Im laufenden Epic prüft Ralph auch während `waiting` den bestehenden PR.
Ein abgesendetes Änderungsreview oder ein inhaltliches Kommentarreview
des Inhabers löst einen Arbeitsauftrag in derselben OpenCode-Sitzung aus.
Ralph lädt den Stand vor der Übergabe erneut. Hat sich der Branch während
einer Wartezeit verschoben, gleicht OpenCode neu eingegangene Änderungswünsche
mit der neuen Revision ab. Eine frühere Freigabe gilt nur für ihren Commit.
Eine offene Rückfrage braucht eine zugeordnete Antwort und die Übernahme durch OpenCode. Prüfe bei unklarem Ausgang die bereits erfolgte Aktion, bevor du sie wiederholst. Erhalte bei einer Vorlagenaktualisierung Projektprofil, bestehende Kopplungen und Sperren. Prüfe die passende Werkzeugversion vor dem Wiederanlauf.

### Bisherigen Lauf übernehmen oder verlorenes Journal wiederherstellen

Prüfe zuerst `npm run setup -- --status`. Beende laufende Ralph-Terminals geordnet. Lass den ursprünglichen OpenCode-Hauptchat unverändert und warte, bis dort keine Aufgabe mehr läuft. Beide Befehle prüfen Projekt-App, Repository, Profil von `origin/dev`, Checkout und Originalchat. Sie wechseln keinen Branch, starten keine Sitzung und geben keine Arbeit frei.

- **Bisheriges Signal-Journal vorhanden:** `npm run setup:check -- adopt` übernimmt den begonnenen Epic-Lauf ausdrücklich in den vorhandenen OpenCode-Chat. Merge, Testfreigabe, Testziele und Adapter müssen zur bisherigen Policy passen. Kläre offene Signal-Fragen, unzugestellte Meldungen und ausstehende Aktionen im bisherigen System. Bei früherer Kopplung muss der private Bridge-Zustand verfügbar sein. Vor dem Wechsel entsteht neben dem Journal eine private SQLite-Sicherung `before-adopt-<ID>.sqlite` einschließlich der geschriebenen WAL-Daten. Bewahre sie geschützt auf. Auftrag, Reviews, Lieferungen, Testfeedback, erteilte Freigaben, Pause, Stopp und Sperren bleiben erhalten. Die private Konfiguration bleibt unverändert. Frühere Chattexte gelten nicht als neue Antworten.
- **Journal verloren:** `npm run setup:check -- recover` verlangt genau einen belegten Auftrag und den zugehörigen Hauptchat. Mehrere Kandidaten, fehlende Belege oder SQLite-Restdateien erfordern einen manuellen Abgleich. Der rekonstruierte Lauf bleibt **pausiert**, mit Sperren für Merge und Auslieferung. Prüfe im Setup den Stand einschließlich früherer Stopps, Sperren, Feedback, Freigaben und bereits ausgelöster Lieferungen. Nicht mehr belegbare Entscheidungen müssen neu geklärt werden. Nach ausdrücklicher Entscheidung die zutreffenden Sperren einzeln mit `npm run setup:check -- release merge` oder `npm run setup:check -- release delivery` lösen. Der Nutzer startet Ralph selbst und setzt den pausierten Auftrag separat fort.

Bei der [Übernahme](../setup/recover.mjs) bleibt eine Signal-Antwort mit Status `received` offen, bis die bisherige Bridge `continued` für die zugehörige Anfrage vermerkt hat. Ein eingereihter Versuch (`queued`) und eine versandte Meldung (`sent`) reichen dafür nicht. Prüfe den alten Vorgang vor der Übernahme, ohne die Antwort erneut zu senden.

Bei einem bereits gemergten PR ohne unabhängigen Review-Beleg führt der Wiederanlauf zuerst zurück zur Prüfung des PR-Heads. Das gilt auch für Epics. Der Merge allein gibt keine Lieferung frei.
Wurde ein zugeordneter PR während der manuellen Merge-Wartezeit ohne Merge geschlossen, übernimmt `adopt` ihn nur bei pausiertem oder gestopptem Lauf und gleichem Head. Für `closed-pr` gelten danach dieselben [beiden Möglichkeiten](#pr-ohne-merge-geschlossen). Beim Wiederanlauf ohne Journal prüft Ralph die Folge der Versuche. Mehrdeutige Zuordnungen erfordern einen Abgleich im Setup. Einen rein lokalen Verzicht kann GitHub allein nicht belegen.
Bei manueller Testfreigabe prüft Ralph den GitHub-Beleg für genau diesen Build.
Er enthält die Zuordnung zu Epic, Commit und Build ohne den Feedbacktext.
Der Epic-PR enthält die Epic-Nummer und einen Fingerabdruck der vereinbarten
Git-, Merge- und Testoptionen. Der Wiederanlauf prüft diese Angaben und
die Integration des Merge-Commits auf `dev`. Bei einer Abweichung zuerst das
ursprüngliche Profil wiederherstellen und die offene Freigabe prüfen.
Bei einem unklaren jüngsten Merge bleibt der Wiederanlauf stehen.
Für wiederhergestellte externe Testziele führt Ralph
nur `lookup` aus. Fehlt der Auftrag, zuerst [beim Anbieter abgleichen](../../wiki/project/setup-infrastructure.md#beispiel-für-den-privaten-adapter).
Für einen Branch vor dem ersten PR liegt der Profilbeleg als
`branch-<Ticket>-<Runde>.json` beim privaten Journal. Bei einem Neuanfang
erhält er den Zusatz `-retry-<PR>` vor `.json`. Ralph prüft vorhandene
Belege aller früheren Versuche derselben Runde beim Neuanfang, im laufenden
Auftrag und beim Wiederaufbau eines verlorenen Journals. Bei einem
Widerspruch oder fehlendem Beleg für einen Branch ohne PR
zuerst die vorhandene Arbeit und das ursprüngliche Profil abgleichen.
Beim Branchwechsel speichert Ralph den Auftrag samt Sitzung und Ausgangsrevision
privat neben dem Profilbeleg mit der Endung `.json.request`. Beim Wiederaufbau
ohne neuen PR prüft Ralph den Eingang im ursprünglichen Chat. Ohne Zustellung
geht die Entscheidung über den geschlossenen PR zurück an den Hauptchat.
Eine neue Konfiguration ersetzt keine ausstehende Testentscheidung.
Ohne Beleg für ein laufendes oder integriertes Epic bleibt der Start gesperrt.
Prüfe mit `npm run setup` den Stand und die Übergabe erneut. Das gilt auch
für ein vor der ersten Übergabe verlorenes Journal.

Vorhandene lokale Änderungen im Epic-Branch sind Teil der Übergabe an OpenCode.
Ralph setzt den Checkout nicht zurück und überschreibt keine kollidierenden
Dateien beim Branchwechsel. OpenCode entscheidet anhand des Diffs, welche
Änderungen passend, unvollständig oder überholt sind.
