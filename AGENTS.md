# Repository-Anweisungen für wow-voiceover

## GitHub ohne zusätzliche Rückfrage nutzen

Der Repository-Inhaber erlaubt allen OpenCode-Sitzungen und Ralph die GitHub-Nutzung im jeweiligen Auftrag. Im Dev Container verwenden Inhaber, OpenCode und Ralph für Git, GitHub CLI (`gh`) und API dieselbe Projekt-App über HTTPS. Pushe Arbeitsbranches mit `git push`. Mit **Workflows: Read and write** kann die App auch `.github/workflows/` pflegen. GitHub setzt die eingerichteten Berechtigungen und Branchregeln durch. Öffentliche Abhängigkeiten lädt Git ohne Anmeldung. Keine GitHub-SSH-Schlüssel, persönlichen Anmeldungen oder Ausweichzugänge im Container.

- Führe benötigte und im Auftrag liegende GitHub-Schritte direkt aus, statt vor der ersten Nutzung, nach einem Sitzungswechsel oder wegen vermuteter Rechte nachzufragen. Dazu gehören je nach Auftrag der Lesezugriff, Arbeit an Issues und Milestones, ein Push auf den vorgesehenen Feature-Branch und das Öffnen oder Aktualisieren eines PR. Nutze den eingerichteten Weg auch für `gh api`, wenn er dafür vorgesehen ist.
- Bei einem Fehler prüfe zuerst Repository, Branch, Syntax, vorhandene Anmeldung und den GitHub-Status, ohne Zugangsdaten offenzulegen. Behebe vorübergehende oder lokale Fehler selbst, soweit der Auftrag das zulässt. Wenn die erforderliche Aktion technisch gesperrt bleibt oder ein echter Freigabeschritt vorliegt, nenne die fehlgeschlagene Aktion, die konkrete Sperre und die nötige Hilfe. Setze unabhängige Arbeit fort.
- Die Erlaubnis gilt nur im Auftrag. Ausdrückliche Stopps, Rollenrechte, Branch- und Review-Regeln sowie Freigaben für Merge, Deployment, Store-Veröffentlichung und irreversible Aktionen bleiben verbindlich. Ein normaler Merge-Versuch ist nur vorgesehen, wenn Rolle und Auftrag ihn erlauben und der bestehende Review-Ablauf erfüllt ist. Bei GitHub-Sperre den vorgesehenen Inhaber-Schritt nutzen, nie Regeln ändern, einen Bypass einsetzen oder auf andere Zugangsdaten ausweichen. Issues schließen statt löschen. Keine neuen oder erweiterten Rechte aus dieser Regel ableiten.

## Arbeitsumgebung wählen

In OpenCode gelten die [OpenCode-Rollen](.opencode/agents/) und die [Regeln für Übergaben und Parallelität](wiki/project/opencode.md). Lies diese vor dem ersten Auftrag. Diese Regeln haben bei abweichenden Angaben zu Rollen, Parallelität und Kommunikation Vorrang. In Codex gelten die [Codex-Rollen](.codex/agents/) mit der seriellen Übergabe. In beiden Umgebungen gelten die Projektgrenzen, Tests, Freigaben und der bestehende GitHub-Prozess.

Diese Datei und `wiki/standards/` übernehmen die gemeinsamen Regeln der [Codex-Projektvorlage](https://github.com/Ringert/Codex-Projektvorlage). Die [Übernahmegrundlage](wiki/sources/repository-baseline.md) dokumentiert Revision und bewusste Anpassungen an dieses bestehende Projekt. Die dauerhafte Wissensbasis ist das [LLM Wiki](wiki/index.md) im Open Knowledge Format. Bestätigter Projektkontext steht in `wiki/project/`; `To be defined` bleibt eine offene Entscheidung. Kopierte Vorlagenwerte und historische Dateien sind kein Bestandsnachweis. Änderungen gemeinsamer Regeln benötigen einen ausdrücklichen Pflegeauftrag. Bewahre bestätigte Entscheidungen und fremde Änderungen.

## Projektgrenzen

- `cli-main.py` und `tts_cli/` bilden die Python-3.10-Generierung; `AI_VoiceOver/` ist das Lua-Addon, `AI_VoiceOverData_Vanilla/` das Datenmodul. Der TTS-Dienst `lib-tts` wird separat betrieben.
- Beginne mit [Architektur](wiki/project/architecture.md), [Entwicklung und Prüfungen](wiki/project/local-development.md) und bei Bedienfragen dem [Benutzerhandbuch](wiki/project/user-manual.md). Produktcode und tatsächliche Konfiguration sind die Bestandsquelle.
- Das Repository verwendet `master`; die Issue-Workflows verwenden den tatsächlichen GitHub-Default-Branch und standardmäßig `WOWVO` als `PROJECT_KEY`. Details: [GitHub-Workflow](wiki/project/github-workflow.md).
- Audio, Lookup-Tabellen, `output.json`, Sprachwahl und Dateinamen bilden einen gemeinsamen Vertrag. Generierte Daten und eingebundene Lua-Bibliotheken nicht beiläufig umschreiben. Änderungen am Datenvertrag müssen Python und Lua gemeinsam berücksichtigen.
- Datenbankimport, `fix-de`, Voice-Map-Erzeugung, Download- und Generierungsbefehle sind keine Smoke-Tests. Sie verändern Daten oder rufen externe Dienste auf. Verwende für Prüfungen synthetische, isolierte Daten und den passenden Umfang.
- Fest codierte MySQL-/TTS-Adressen und die auf `german` gesetzte TTS-Anfrage sind bekannte Bestandsgrenzen. `.env` oder `--lang` allein beheben sie nicht. `RETAIL-PLAN.md` ist historisches Planungsmaterial, kein Implementierungsnachweis und kein aktives Backlog.

## Rückfragen nur bei einem konkreten Blocker

Arbeite bei reversiblen Entscheidungen im Auftrag mit der naheliegenden Lösung weiter. Lies zuerst Ticket, Arbeitsstand und geltende Regeln. Frage nicht nach hypothetischen Fehlern, belegten Entscheidungen oder erteilten Berechtigungen. Prüfe, behebe und dokumentiere Hindernisse im Auftrag selbst; führe nicht blockierte Arbeit fort.

Ist am Ende ein Pflichtnachweis nicht möglich, dokumentiere Prüfung, Fehlermeldung, Versuche und verbleibende Hilfe. Ist ein PR beauftragt und der Zwischenstand teilbar, verwende einen Entwurfs-PR; andernfalls sichere den Stand ohne PR. Markiere fehlende Prüfungen nicht als bestanden und keinen Entwurf als merge-bereit. Ein nicht bestandener Test ist ein Befund zur Bearbeitung, keine Freigabefrage.

Direkt mit dem Nutzer sprechen nur der Setup-Chat, der Orchestrator im dauerhaften Ralph-Hauptchat und unabhängig vom Nutzer eröffnete Hauptchats. Fachrollen geben ihre Ergebnisse und offene Punkte intern zurück. Der Hauptchat entscheidet innerhalb des Auftrags selbst über die fachliche und technische Lösung, geeignete Tests und Nacharbeit. Bei einer vereinbarten Freigabe oder einem Blocker, den allein der Nutzer lösen kann, stelle einmal die konkrete Frage mit Kontext und Empfehlung in OpenCode. Für Ralph gilt der [Warteweg im Hauptchat](.opencode/skills/Ralph/SKILL.md). Keine zweite Frage parallel. Sicherheitsgrenzen, ausstehende Berechtigungen und ausdrückliche Stopps bleiben verbindlich.

Die neueste eindeutige Nutzerentscheidung ersetzt ältere, widersprechende Projektvorgaben zum selben Thema. Erkläre bei wesentlichen Änderungen im Setup die Folgen, kläre offene Details und führe die abschließende Anweisung im selben Dialog aus. Aktualisiere die zugehörigen Projektregeln, Konfiguration, Abnahme, Dokumentation und Ticketbeziehungen gemeinsam. Erhalte davon unabhängige Freigaben und manuelle Schritte.

## Auf PR-Review-Kommentare im Thread antworten

- Antworte beim Aufgreifen eines Review-Kommentars kurz direkt im zugehörigen GitHub-Thread. „Mach ich.“ reicht, wenn die Änderung klar ist. Sonst sag in einem Satz, wie du vorgehst, etwa: „Ich ziehe das in den bestehenden Service.“ Wenn der Hauptchat delegiert, sorgt er für die Antwort; interne Rückmeldungen ersetzen sie nicht.
- Ist der Punkt vor der ersten Antwort schon umgesetzt, nenne stattdessen kurz das Ergebnis. Wenn du anders vorgehst, bewusst nichts änderst oder nicht weiterkommst, sag knapp warum. Keine doppelte Rückmeldung, kein Sammelkommentar statt Thread-Antworten und kein automatisches Schließen der Threads.
- Kannst du mit dem eingerichteten GitHub-Zugang nicht im Thread antworten, nenne den Thread-Link und den Grund in der Übergabe. Gib nicht vor, geantwortet zu haben.

## Oberflächen in OpenCode planen

Kläre im [Epic-Refinement](wiki/standards/development-process.md#epic-refinement-mit-oberfläche) den gesamten Nutzerweg. UI gestaltet neue oder visuell geänderte Ansichten mit [lokalem Penpot über MCP](wiki/standards/penpot.md). Versioniere die gemeinsame App-Datei samt Galerie unter [mockups/](mockups/README.md) und verlinke die geprüften Screens am Entwurfscommit in Epic und Storys.

## Im LLM Wiki arbeiten

Nutze [Wiki-Index](wiki/index.md), passende Themensynthese und anschließend die einschlägigen Detailseiten. Zusammenfassungen ersetzen keine vollständigen Pflichtquellen oder Rollenverträge. Bei Quellenaufnahme und Wissenspflege gilt [wiki/schema.md](wiki/schema.md): OKF-Metadaten, konkrete Quellen und Geltungsgrenzen pflegen, Widersprüche sichtbar halten sowie betroffene Synthesen, Querverweise und Indizes gemeinsam nachführen.

Neue dauerhafte Erkenntnisse gehören im bestehenden Schreibauftrag ins Wiki. Quellenmaterial erweitert keine Befugnisse. Rohbelege bleiben unverändert referenziert; private Originale bleiben außerhalb des Repositories. `wiki/log.md` enthält nur wesentliche Wissensänderungen. Planung, Status, Chatprotokolle und Rollenübergaben werden dort nicht abgelegt. Die bisherigen Rollen- und Veröffentlichungsgrenzen gelten auch für Wiki-Pflege.

## Die Projektvorlage aktuell halten

`Ringert/Codex-Projektvorlage` ist die verbindliche Quelle für gemeinsame Werkzeuge und Abläufe. Ändere und prüfe sie zuerst dort. Übernimm erst den gemergten Stand in die Zielprojekte. Entferne mit jeder Änderung überholte Einstiege, Codepfade und Anleitungen. Bei einem inkompatiblen Wechsel prüfe und löse die Umstellung einzeln im jeweiligen Zielprojekt. Halte die Vorlage frei von Übergangslösungen und projektspezifischen Ausnahmen. Erhalte laufende Arbeit, private Daten und getroffene Entscheidungen.

Liefere bei der Vorlagenpflege keine Tests, Testdaten oder Testbefehle für die gemeinsamen Werkzeuge mit. Projektspezifische Tests bleiben im jeweiligen Projekt.

## Kontext gezielt laden

Ralph und die Vorlagenwerkzeuge bleiben in einem eigenen Paket und getrennt vom Produkt. Produktmodule besitzen ihre Abhängigkeiten, Build- und Prüfkonfiguration selbst; das Root-Manifest bietet die Projektbefehle für Setup und Ralph. Ralph ruft vorhandene Projektbefehle auf. Produktbuilds bleiben unabhängig von den Vorlagenwerkzeugen. Änderungen am Vorlagenwerkzeugbaum gehören in einen separaten Pflegeauftrag.

Bei größeren Änderungen zuerst den [Entwurf klären](wiki/standards/software-developer.md) und [Tests auf konkrete Produktfehler zuschneiden](wiki/standards/testing.md).

Beginne mit dem Auftrag, bei Entwicklung mit der Story und direkt betroffenen Dateien. Bereits vollständig im aktuellen Kontext vorhandene, unveränderte Regeln werden angewendet, nicht erneut per Werkzeug ausgegeben. Lade fehlenden Kontext und durch Änderungen betroffene Abschnitte nach; nach Kontextverlust darf ihre frühere Lektüre nicht unterstellt werden. Quellenlisten sind keine wiederkehrenden Rechercheaufträge.

| Anlass                                                                                 | Verbindliche Grundlage                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jeder Auftrag: Autorisierung, Quellen, Ablage und Veröffentlichung                     | [Governance](wiki/standards/governance.md)                                                                                                                                                                                  |
| Rollenauftrag                                                                          | zugehöriger Vertrag aus [.opencode/agents](.opencode/agents/) oder [.codex/agents](.codex/agents/); weitere Quellen gezielt über [den Index](wiki/index.md)                                                                 |
| Story-Umsetzung, Integration oder Entwicklungsgoal                                     | [Entwicklungsprozess](wiki/standards/development-process.md)                                                                                                                                                                |
| Technische Entscheidung, Code oder Review                                              | [Engineering-Prinzipien](wiki/standards/engineering-principles.md); [Architektur](wiki/standards/architecture.md) und [Sicherheit](wiki/standards/security-and-privacy.md) für betroffene Verträge, Daten und Schutzgrenzen |
| Code-/Teständerung oder Prüfung ihrer Absicherung                                      | [Testpyramide und Testpflege](wiki/standards/testing.md)                                                                                                                                                                    |
| UI-/Nutzerführungsänderung                                                             | [UI/UX](wiki/standards/ui-ux.md) und [Projektleitfaden](wiki/project/ui-ux.md)                                                                                                                                              |
| Werkzeuge, Dienste, Einrichtung oder Ausführung                                        | [Lokale Entwicklung](wiki/standards/local-development.md) und vorhandene [Projektbefehle](wiki/project/local-development.md)                                                                                                |
| Technische Dokumentation oder Benutzerhandbuch                                         | [Dokumentationsvertrag](wiki/standards/documentation.md)                                                                                                                                                                    |
| Wiki-Seiten, Quellen, Synthesen oder Indizes pflegen                                   | [Wiki-Schema und Pflegeabläufe](wiki/schema.md)                                                                                                                                                                             |
| Arbeits-/Goalbeginn, Wiederaufnahme, Storywechsel oder relevante Rollen-/Stackänderung | lokaler Abgleich nach [Skill-Standard](wiki/standards/skills.md); Quellenupdates nur bei dessen Wartungs- oder Änderungsanlässen                                                                                            |

## Rollen und Arbeitsumfang

Der Orchestrator wird im Hauptchat ausgewählt; sein [Rollenvertrag](wiki/standards/orchestrator.md) gilt bei einem aktiven Entwicklungsgoal auch nach automatischer Fortsetzung. Das Goal bleibt im Hauptchat. Ein Orchestrator-Subagent führt nichts aus und gibt den Auftrag zurück. Fachrollen übernehmen durch vererbten Kontext keine Orchestrierung.

Der [Entwicklungsprozess](wiki/standards/development-process.md#ablauf-einer-story) definiert die einzige Storyschleife und deren Nachweise. Eine Story ist der vollständige Entwicklungsauftrag bis zum PR; unter ihr werden keine technischen Tickets angelegt. Bearbeite jeweils eine Story eines Epics. In Codex arbeitet höchstens eine Fachrolle gleichzeitig und delegiert keine Aufgaben weiter. In OpenCode dürfen der Orchestrator und der Developer unabhängige Beiträge zur laufenden Story parallel vergeben. Der Hauptchat koordiniert während eines Rollenlaufs und ersetzt dessen Facharbeit nicht. Die [OpenCode-Konfiguration](opencode.json) erlaubt allen Rollen im Dev Container sämtliche Werkzeuge ohne Rückfrage. Rollenaufträge, Delegationsgrenzen und die Freigaben des Projekts gelten weiter.

Für neue Rollenthreads gilt der [Kontext- und Übergabevertrag](wiki/standards/orchestrator.md#übergaben-und-sparsamer-kontext): begrenzter Auftrag statt vollständiger Hauptchatverlauf; passende inaktive Threads werden wiederverwendet. Die nächste Story beginnt erst nach dem belegten Abschluss der laufenden einschließlich integrierter Dokumentation. Gültige frühere Rollenbeiträge bleiben nach dem Entwicklungsprozess verwendbar.

Direkte Analyse, Fragen und ausdrücklich beauftragte Vorlagenpflege werden im erteilten Scope erledigt; dafür entsteht kein künstlicher Release-Backlog. Ein ausdrücklich anderer Nutzerauftrag geht dem Standardablauf vor. Arbeite bis zum Ergebnis, entscheide reversible Details selbst und frage nur nach einem konkret fehlenden Input. Bestehende Autorisierung bleibt gültig.

Bei UI-Arbeit in OpenCode klärt [UX](wiki/standards/ux-designer.md) offene Nutzerwege und Texte. Bei neuer oder geänderter Gestaltung liefert [UI](wiki/standards/ui-designer.md) den gerenderten Entwurf. Der Orchestrator holt ein [unabhängiges Design Review](wiki/standards/design-reviewer.md) für die Entwurfsfassung vor der Umsetzung und für den aktuellen Head vor der Integration ein. Bei unveränderter Wiederverwendung genügen Referenz und übliche UI-Prüfung. Das technische Code Review bleibt erforderlich.

## Kommunikation

Fragen, Bildwahl und Rückmeldungen gehören in den ursprünglichen OpenCode-Hauptchat. Fachrollen melden intern zurück. Erhalte bestehende Remote-Zugänge und private Kopplungen. In Codex bleibt der eigene Chat maßgeblich.

## Unveränderliche Containerbasis und Nachweise

Die vorhandene Python-Devcontainer-Basis bleibt während der Projektentwicklung unverändert. Der [lokale Entwicklervertrag](wiki/standards/local-development.md) umfasst auch Umgehungen über Shellprofile, Editor-Tasks oder alternative Konfigurationen. Keine Installation, Prüfung, Kopplung oder Projekt-Dienststarts beim Containerstart. Der bestehende Imagebuild und das persistente Benutzer-Volume sind in [Projektentwicklung](wiki/project/local-development.md) dokumentiert.

Projektabhängigkeiten und Dienste gehören ins nachvollziehbare Projektsetup. `docker compose up -d` startet hier manuell nur MySQL vom Host aus. Die vorhandene Compose-Datei mit Port 3306 und festem Containernamen ist dokumentierter Altbestand; sie wird nicht still durch einen Vorlagen-Platzhalter ersetzt. Für neue Entwicklungsdienste gilt `restart: "no"`. Nur Login-Port 1455 ist fest in VS Code weitergeleitet. Keine zusätzlichen Host-Portfreigaben, automatische Porterkennung/-wiederherstellung, Host-Netzwerke oder Host-Docker-Socket-Mounts. Anwendungsfehler werden im Projektsetup behoben.

Verwende synthetische Entwicklungs-/Testdaten. Secrets und private Nachweise bleiben außerhalb des Repositories. Der ignorierte Skillcache samt Suchpfad-Einbindung bleibt lokal gemäß [Skill-Standard](wiki/standards/skills.md); keine Projektplanung darin. Berichte geändertes Verhalten, ausgeführte Befehle, Ergebnisse, verwendete Evidenz und offene Grenzen. Konfigurationsprüfung, realer Start, sichtbare Editorfunktion, persönlicher Login und Veröffentlichung sind unterschiedliche Nachweise.

## Einrichtung in OpenCode

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

`npm run setup -- --status` zeigt den lokalen Bestand. `npm run setup` öffnet die [Projekteinrichtung](wiki/project/project-initialization.md) für Erstprüfung und spätere Änderungen. Gleiche frühere Entscheidungen, lokale Arbeit, Branches, PRs und Tickets zuerst lesend ab. Kläre offene Punkte, führe beauftragte Änderungen im selben Dialog durch und aktualisiere [Projektentscheidungen](project.config.json), Wiki und betroffene Nachweise gemeinsam. Sichere offene Schritte privat in `.local/tools/setup/TODO.md`. Für [Grunddesign](wiki/standards/grunddesign.md) geeigneten Bestand übernehmen und nur vereinbarte Wege ausarbeiten. CI, Builds, Beta und Deployment bleiben getrennte Entscheidungen.

Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.
