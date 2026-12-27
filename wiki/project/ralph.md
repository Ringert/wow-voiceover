---
type: Playbook
title: Ralph einrichten und bedienen
description: Ein Projekt über GitHub steuern, einen lokal startbaren Stand übernehmen und Rückfragen oder Testfeedback über Signal zuordnen.
tags: [opencode, ralph, github, signal, deployment]
status: stable
scope: project
sources:
  - id: cli
    resource: ../../tools/ralph/cli.mjs
  - id: queue
    resource: ../../tools/ralph/github.mjs
  - id: planning
    resource: ../../tools/ralph/engine.mjs
  - id: delivery
    resource: ../../tools/ralph/delivery.mjs
  - id: sessions
    resource: ../../tools/ralph/session.mjs
  - id: process
    resource: ../standards/development-process.md
  - id: sources
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/7c782c6da606bd0b6a347d117dd146940d7f6925/wiki/sources/ralph.md
  - id: epic
    resource: epic-loop.md
  - id: adapter
    resource: setup-infrastructure.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T11:43:19Z"
---

# Ralph einrichten und bedienen

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

**Nur für gesondert freigegebene Projekte:** Die folgenden Betriebsanleitungen gelten außerhalb des aktuellen Projektbetriebs. Starte im Projektterminal [das Setup mit `npm run setup`](project-initialization.md). Ralph bleibt während der Einrichtung aus. Nach erfolgreicher Übergabe gibst du selbst mit `npm run ralph:run` die Arbeit am ersten Epic unmittelbar frei. Im [Epic-Modus auf `dev`](epic-loop.md) wählst du Merge und Testfreigabe getrennt. Die Verträge für [lokale Abnahme](#lokale-abnahme-konfigurieren) und [externe Anbieter](#eigenen-testanbieter-oder-testflight-anbinden) stehen auf dieser Seite.

**Referenz für ältere Installationen auf `main`:** Ohne Epic-Profil wählt Ralph Epics und Bugs aus GitHub und arbeitet im eigenen Worktree mit Story-PRs. Dein normaler Checkout bleibt für eigene Arbeit verfügbar. Die folgenden Anweisungen zu `start`, `--goal` und Story-PRs gelten für diesen Ablauf. [Entwicklungsprozess](../standards/development-process.md)

## Projekt vorbereiten

Für neue Epic-Projekte folge der [Ersteinrichtung mit Projektschlüssel und GitHub-App](erste-einrichtung.md). Die folgenden vier Schritte gelten für den bisherigen Ablauf auf `main`.

1. Öffne den Projektcontainer und melde Modellanbieter und GitHub-Konto an. Prüfe `gh auth status --hostname github.com`, `git remote get-url origin` und Push-Zugriff. Für Dauerbetrieb braucht der Container diese Zugänge auch bei geschlossenem Editor. Dieser ältere Ablauf setzt `main` als Standardbranch voraus. Verlangt sein Branchschutz oder die Testumgebung eine persönliche Freigabe, wartet dieser Schritt auf die berechtigte Person. Für autonome Lieferungen müssen das Projektkonto und der Testworkflow die eingerichteten Regeln erfüllen können. [Projekteinstieg](project-initialization.md) · [GitHub-Rechte](github-workflow.md)
2. Beim ausdrücklichen Start richtet Ralph fehlende GitHub-Labels für Roadmap, Epic, Story, Bug und Umsetzungsbereitschaft im Zielrepository ein. Möchtest du die Formulare vorher verwenden, lege `type:epic` und `type:bug` dort an. Unter **Issues → New issue → Funktion oder Gestaltung wünschen** beschreibst du das gewünschte Nutzerergebnis. Wähle **Fehler melden** für einen Bug mit beobachtetem und erwartetem Verhalten. [GitHub-Einrichtung](../standards/development-process.md#github-einrichtung)
3. Für die lokale Abnahme liest Ralph am integrierten Commit die Datei `ralph.acceptance.json` aus dem Projektstamm. Nur beim bisherigen Ablauf auf `main` hat eine private Einstellung unter `acceptance` Vorrang. Bei einem eingerichteten Testserver oder TestFlight-Ziel ergänze dessen Anbindung im privaten Profil.
4. Möchtest du Signal verwenden, bitte beim Start um Meldungen über Signal, verwende im Terminal `--signal` oder setze `"signal": true` im privaten Profil. Bei der ersten Einrichtung öffne den regulären Projektchat. Die Bridge zeigt dort bei Bedarf den privaten QR-Code und richtet die Projektgruppe ein. Ralph bindet seine Sitzung an diese Gruppe auch dann, wenn das Projekt noch auf das erste Ticket wartet. Antworten im Ralph-Chat stehen ebenfalls zur Verfügung. [Signal einrichten](../standards/signal-integration.md#neues-projekt-und-optionale-kopplung)

## Lokale Abnahme konfigurieren

Für neue Projekte richtet der Setup-Chat `ralph.acceptance.json` im Projektstamm ein. Der Prüfbefehl wartet auf Betriebsbereitschaft und prüft zunächst den startbaren Grundstand, zum Beispiel die App mit erreichbarer Navigation und passender leerer Ansicht oder die Antwort eines Dienstes. Ergänze mit jedem Epic die umgesetzten Nutzerwege. Beispiel nach Umsetzung des Speicherns und erneuten Öffnens einer Notiz mit synthetischen Daten im Compose-Dienst `app`:

```json
{
  "start": ["docker", "compose", "up", "-d", "--build"],
  "check": [
    "docker",
    "compose",
    "exec",
    "-T",
    "app",
    "npm",
    "run",
    "test:notizweg"
  ],
  "stop": ["docker", "compose", "down"],
  "startInstructions": "Im übergebenen Checkout docker compose up -d --build ausführen. In der Notizliste eine Notiz anlegen und die Liste erneut öffnen."
}
```

Jedes Befehlsarray enthält Programm und einzelne Argumente. `start` kehrt nach dem Start zurück. Das optionale `setup` bereitet einen frischen Stand vor, etwa durch Installation aus dem Lockfile. `entryPoint` beschreibt bei Bedarf die erreichbare Ansicht oder App, `timeoutMs` begrenzt die Laufzeit eines Prüfschritts. Ein Fehler muss einen Exitcode ungleich null ergeben. `stop` räumt auch nach einem fehlgeschlagenen Start ausschließlich die Dienste dieser Prüfung auf. Verwende getrennte Ports, Daten und bei Compose den von Ralph gesetzten Projektnamen.

Ralph führt diese Befehle auf der angegebenen integrierten SHA mit eigenem `HOME`, `PATH`, `COMPOSE_PROJECT_NAME`, `RALPH_REPO` und `RALPH_SHA` aus. Nur bei einer Ticketlieferung ist `RALPH_ISSUE` gesetzt. Die Setup-Prüfung arbeitet mit einem frischen Checkout von `dev`, den sie bei Erfolg aufräumt. Für lokale Epic-Tests bewahrt Ralph den geprüften Checkout auf und sendet den Pfad mit `startInstructions` und ggf. `entryPoint` über Signal. Halte die gesamte Anleitung einschließlich Pfad unter 1200 Zeichen und frei von Zugangsdaten.

## Privates Profil

Im Dev Container liegt das private Profil unter `.local/ralph/<owner>/<repo>/config.json` im Workspace. Verwende kleingeschriebene GitHub-Namen. Der Container setzt `RALPH_STATE_DIR` auf `/workspaces/wow-voiceover/.local/ralph`. Außerhalb dieser Konfiguration ist der Basispfad `${XDG_STATE_HOME:-$HOME/.local/state}/ralph`. Erhalte ein vorhandenes Journal am vorgesehenen Ort. Beispiel für das synthetische Remote `beispiel/notizbuch`:

```bash
install -d -m 700 "${RALPH_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/ralph}/beispiel/notizbuch"
```

Für ein Projekt auf `main` ergänze Signal, GitHub Project und Testauslieferung nach Bedarf. Für neue Epic-Projekte hinterlegt der Chat `"signal": true`, `epicPolicy` und einen [expliziten Testweg](epic-loop.md#testweg-wählen). Erhalte bestehende Profile und Journale. Ein Neustart erteilt keine zusätzlichen Rechte und hebt keine Pause auf.

## Starten und wieder übernehmen

Für den bisherigen Ablauf mit Standardbranch `main` verwende im OpenCode-Orchestrator die URL deines Projekts.

```text
@Ralph Kümmer dich um das Projekt https://github.com/beispiel/notizbuch
```

Bei einem neuen Produkt kannst du das Ziel in derselben Nachricht angeben. Dieses Terminalbeispiel übergibt das Ziel mit `--goal` und beauftragt mit `--signal` die Kommunikation über die Projektgruppe. Auch bei leerem Backlog richtet Ralph die Sitzungsbindung ein.

```bash
npm --prefix tools run ralph -- start https://github.com/beispiel/notizbuch --signal --goal 'Notizen anlegen, nach Neustart wieder öffnen und löschen.'
npm --prefix tools run ralph:run
```

Sind bereits Produkt-Epics oder Bugs vorhanden, bearbeitet Ralph die ausführbaren Tickets nach Priorität. Für den einmaligen Erstschnitt eines neuen, leeren Backlogs nutzt Ralph dein mitgegebenes Produktziel. Beim Start nur mit der URL kann das Ziel aus genau einem offenen Top-level-Issue mit `type:roadmap` stammen. Der Autor braucht Schreibrecht. Bei einem verknüpften GitHub Project muss diese Roadmap zum Board gehören. Schreibe beispielsweise unter `## Produktziel`, welche Arbeit ein Nutzer mit der fertigen Anwendung erledigen kann. Der Product Owner schneidet daraus Epics und Storys zu.

Fehlt zum Start ein eindeutiges Ziel, wartet Ralph. Füge ein Epic oder einen Bug hinzu, oder gib im noch unbenutzten Lauf das Ziel später mit `start <URL> --goal <Produktziel>` an. Laufende Aufträge und bereits gelieferte Arbeit behalten ihren Umfang. Nach dem letzten Ticket wartet Ralph im Hintergrund auf neue Epics und Bugs. Im Leerlauf genügt die technische Abfrage des Backlogs.

| Im Projektchat      | Im Containerterminal                     | Wirkung                                                                                       |
| ------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `@Ralph Status`     | `npm --prefix tools run ralph -- status` | Zeigt Auftrag, Bearbeitungsphase, Sitzung, offene Frage und letzte Lieferung.                 |
| `@Ralph Pause`      | `npm --prefix tools run ralph -- pause`  | Lässt laufende Modellarbeit ihren Schritt sichern und hält weitere Zuweisungen an.            |
| `@Ralph Fortsetzen` | `npm --prefix tools run ralph -- resume` | Setzt den gespeicherten Lauf fort.                                                            |
| `@Ralph Stopp`      | `npm --prefix tools run ralph -- stop`   | Unterbricht die aktive Sitzung und ihre laufenden Fachaufträge. Das Ticket bleibt zugeordnet. |

Status und Steuerung beziehen sich auf das Repository des Checkouts. Ein erneuter Start aus einem zweiten Client für dasselbe Projekt greift auf denselben Lauf zu. Möchtest du ein laufendes Ticket selbst bearbeiten, halte den Lauf an, prüfe seine Sitzung, den Branch und den offenen PR und kläre die Übergabe mit dem Orchestrator. Mit `resume` hebst du die kooperative Pause auf. Nach einem Ralph-Stopp setzt `resume` auch die von Ralph selbst unterbrochene Sitzung fort, wenn deren Unterbrechungsbeleg zur aktuellen Sitzung passt. Zeigt der Status eine separate native OpenCode-Pause, eine konkurrierende Unterbrechung oder fehlt der Beleg, öffne die angezeigte ursprüngliche Sitzung und setze die Arbeit dort fort. Für ein pausiertes natives Goal verwende dort `/goal resume`.

### Ralph bleibt im Terminal

Lass nach dem [ersten Terminalstart](epic-loop.md#start-im-neuen-projekt) das Projektterminal offen. Die Ausgabe zeigt Zustandswechsel und Signal-Ereignisse mit Textauszügen. Bewahre die Ausgabe privat auf. `Strg+C` oder ein geschlossenes Terminal stoppt Ralphs lokale Schleife; der gespeicherte Stand bleibt erhalten. Der Container und die unabhängigen Signal-/OpenCode-Dienste werden dabei nicht heruntergefahren. Ein bereits an OpenCode übergebener Auftrag ist von der lokalen Schleife getrennt; bei Bedarf zuerst `npm --prefix tools run ralph -- stop` verwenden.

Bei einem bestehenden Projekt mit altem Hintergrundstart den **eigenen Dev Container** einmal mit dem aktualisierten Stand neu erstellen, statt zwei Ralph-Instanzen zu starten. Das lokale Projektjournal und die Signal-Kopplung im Workspace erhalten. Danach nur im gewünschten Terminal starten.

## Tickets und Prioritäten steuern

Im [Epic-Modus](epic-loop.md) wählt Ralph ausschließlich freie Produkt-Epics nach den unten beschriebenen Prioritäten. Auch die Projekt-App darf Autor sein. Ralph arbeitet mit einem PR pro Epic nach `dev`. Die folgenden Regeln für eigenständige Bugs, Story-PRs und deren Link-Check gelten für den bisherigen Ablauf auf `main`.

Ralph wählt offene, ausführbare Top-level-Issues aus dem Projekt-Repository. Der Autor braucht GitHub-Schreibrecht am Repository. Pro Ticket gilt genau ein Typ-Label `type:epic` oder `type:bug`. Eine offene native Voraussetzung, eine Zuweisung oder ein bereits verknüpfter Branch oder PR sperrt die Neureservierung. Bei einem Epic ordnet der Orchestrator die Lieferungen über native Storys im selben Milestone. Der eigenständige Bug kann über den Story-Linker direkt seinen eigenen Branch und PR erhalten. Der unabhängige Reviewer prüft den aktuellen PR-Head. Vor dem Merge hält der Orchestrator das Urteil und den erfolgreichen Link-Check für dieselbe Revision im PR fest. Der [Werkzeugvertrag](github-workflow.md) beschreibt das Format. Nach der Integration prüft Ralph das Nutzerergebnis. [Story- und Bug-Verknüpfung](github-workflow.md) · [GitHub-Abhängigkeiten](https://docs.github.com/en/rest/issues/issue-dependencies)

Standardmäßig haben `P0` oder `priority:P0` die höchste Priorität, danach folgen P1, P2 und P3. Ohne Priorität gilt P2. Bei Gleichstand kommt das älteste Ticket zuerst, dann die kleinere Nummer. Ist während Epic #12 ein neuer P0-Bug #19 eingegangen, bleibt #12 bis zur Abnahme und zur eingerichteten Testauslieferung aktiv. Erst dann wählt Ralph den nächsten ausführbaren Auftrag. Melde einen anderen Fehler als neues Bug-Ticket mit Bezug zum getesteten Build. Tritt derselbe Fehler erneut auf, kannst du das ausgelieferte Bug-Ticket in GitHub wieder öffnen. Der nächste Bearbeitungszyklus erhält einen eigenen Branch und PR.

Wer mit einem GitHub Project arbeitet, kann im privaten Profil das zugehörige Board hinterlegen. Dieses Beispiel bindet das Nutzer- oder Organisationsprojekt Nr. 7 an den Checkout und dessen Felder. Der GitHub-Zugang braucht Leserecht auf das Project. Priority und Status müssen Einzelauswahlfelder dieses Boards sein. Die vier Prioritätsoptionen stehen in absteigender Dringlichkeit. Archivierte oder bereits reservierte Board-Einträge werden bei der Auswahl übergangen. Die Feldnamen und Statuswerte sind anpassbar. Verwende als Start-URL die Repositoryadresse oder die konfigurierte Project-Adresse, zum Beispiel `https://github.com/orgs/beispiel/projects/7`. [GitHub Projects API](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects)

```json
{
  "project": {
    "owner": "beispiel",
    "number": 7,
    "priorityField": "Priority",
    "priorities": ["P0", "P1", "P2", "P3"],
    "statusField": "Status",
    "reservedStatuses": ["In Progress", "In Review"]
  }
}
```

## Rückfragen und Feedback

Für Epic-PRs nach `dev` gilt die [Steuerung nach Buildkennung](epic-loop.md#steuerung-und-freigaben). Die folgenden Beispiele für frei formulierte Bugmeldungen beziehen sich auf den bisherigen Ablauf auf `main`.

In einem Projekt mit aktiviertem Signal kannst du eine Rückfrage direkt in der gekoppelten Gruppe beantworten. Zitiere bei mehreren offenen Fragen die passende Nachricht. Die Bridge ordnet Frage und Antwort der ursprünglichen Ralph-Sitzung zu. Dieselbe Entscheidung kann auch dort eingehen. Eine ausstehende Entscheidung bleibt ohne Ablaufzeit gespeichert. Ralph kann unabhängige Arbeit im aktuellen Auftrag fortführen. Sobald der weitere Schritt die Antwort braucht, prüft der Dienst den gespeicherten Vorgang in Abständen. Modellzeit fällt erst wieder für eine fachliche Bearbeitung an.

Falls im GitHub-Ticket eine offene Frage mit einer Referenz steht, kann ein Nutzer mit Schreibrecht dort antworten. Verwende in der ersten Kommentarzeile `Ralph-Reply: <Referenz>` und schreibe die Antwort in die folgenden Zeilen.

Eine ausstehende Antwort bleibt auch bei einem Container-, Signal- oder OpenCode-Ausfall gespeichert. Während der Host ausgeschaltet ist, findet keine Prüfung statt. Bei erhaltenem Benutzer-Volume gleicht der Dienst nach Wiederanlauf den offenen Vorgang mit der Bridge ab. Mehrdeutige Antworten bleiben einer Klärung zugänglich. Für unklaren Zustellstatus nutze den bestehenden [Signal-Werkzeugvertrag](../standards/signal-integration.md#antwort-über-signal-oder-im-chat).

Beginne eine neue unzitierte Nachricht mit „Ralph“ oder „@Ralph“. Eine eindeutige aktive Ralph-Bindung führt die Nachricht in die Ralph-Sitzung des Projekts. Bei einer zitierten Nachricht hat der zitierte Vorgang Vorrang. Beispiele sind „Ralph, wie ist der Stand?“ und „Ralph, bitte als Bug zu Build 184 erfassen. Die Notizansicht schließt sich beim erneuten Öffnen.“ Bei Feedback ordnet der Orchestrator Build, Ticket oder Testlink zu, prüft auf vorhandene Meldungen und sendet den GitHub-Verweis zur neuen oder bereits erfassten Arbeit. In einem gestoppten oder pausierten Lauf bleibt der Eingang für eine spätere Fortsetzung erhalten.

## Lokal starten und Teststände verteilen

Im Status der letzten Lieferung findest du Commit, Pfad zum geprüften Checkout und Startanleitung. Wechsle im Projektcontainer an diesen Pfad und starte das Produkt mit der ausgegebenen Anleitung. Der Checkout entspricht der integrierten Revision auf `main`. Bei der Abnahme führt Ralph dort den eingestellten Start und den Nutzerweg aus. Ein fehlgeschlagener Start oder Nutzerweg hält den Auftrag offen. Bei einem fachlichen Fehler erhält der Orchestrator den Fehlerbeleg für eine Korrektur am selben Auftrag. Ein korrigierter integrierter Stand durchläuft die Abnahme erneut. Der Prüfbefehl verwendet einen eigenen Benutzerordner. Für einen späteren lokalen Test verwendest du deine eigene Umgebung.

Für ein schon vorhandenes Testdeployment nach jedem Merge auf `main` kannst du die passende GitHub-Umgebung eintragen. Das Deployment muss den integrierten Commit, die benannte Umgebung, einen erfolgreichen Status und die erreichbare Test-URL in `environment_url` zurückmelden. Das Projekt sorgt über seinen bestehenden Workflow für den Start des Deployments. [GitHub-Umgebungen und Deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments)

```json
{
  "deployment": {
    "environment": "test",
    "provider": "github-environment",
    "target": "staging"
  }
}
```

### GitHub-Testdeployment nach der lokalen Abnahme auslösen

Ergänze im obigen `deployment`-Objekt `"trigger": "tag"`, wenn Ralph den Testworkflow selbst starten soll. Ralph legt beim Anbieter einen Tag für die geprüfte Commit-ID an. Für `staging` hat er die Form `ralph-test/staging/<ticket>/<schlüssel>`. Nach einem Neustart gleicht Ralph denselben Tag und sein GitHub-Deployment ab. Das GitHub-Konto braucht Schreibrecht für die Referenz. Die verwendete GitHub-App oder persönliche Anmeldung muss Folgeworkflows auslösen können. [GitHub-Referenzen](https://docs.github.com/en/rest/git/refs) · [Auslöser und Zugangsdaten](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)

Beispiel für das abgeleitete Projekt unter `.github/workflows/ralph-staging.yml`. Richte in GitHub die Testumgebung `staging`, die Repositoryvariable `STAGING_URL` und die Testzugänge ein. Die beiden Projektskripte liefern den ausgecheckten Stand auf diese Umgebung und prüfen dort den Nutzerweg sowie die ausgelieferte Revision. Bestehende Release-Workflows sollten ausschließlich ihre eigenen Release-Tags auswählen. [GitHub-create-Ereignis](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#create) · [Checkout-Action](https://github.com/actions/checkout)

```yaml
name: Ralph-Staging
on: create
permissions:
  contents: read
jobs:
  staging:
    if: github.event.ref_type == 'tag' && startsWith(github.event.ref, 'ralph-test/staging/')
    runs-on: ubuntu-latest
    environment:
      name: staging
      url: ${{ vars.STAGING_URL }}
    steps:
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6
      - run: ./ci/deploy-staging "$GITHUB_SHA"
      - run: ./ci/check-staging "$GITHUB_SHA"
```

Nach einem erfolgreichen Lauf zeigt die Lieferung die GitHub-Deployment-ID und die Test-URL für diesen Tag und Commit. Solange der Build läuft oder die Umgebung noch keinen Erfolg meldet, bleibt das Ticket reserviert. Ein Fehler im getesteten Build geht im selben Auftrag zur Nacharbeit.

### Eigenen Testanbieter oder TestFlight anbinden

Für ein eigenes Testsystem oder einen eingerichteten iOS-Builddienst gib als `deployment` beispielsweise `{"environment":"test","target":"ios-intern","adapter":"/home/vscode/.local/bin/notizen-testflight"}` an. Stelle das ausführbare Programm außerhalb des Projekt-Checkouts bereit. Der Adapter spricht mit dem vorhandenen Dienst, der Build, Signierung, Upload und Zuordnung zur Testgruppe ausführen kann. Eine interne TestFlight-Gruppe kann ihren Build auch ohne öffentlichen Link erhalten. [TestFlight-Tester und Builds](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)

Der Adapter erhält bei Ticketlieferungen `lookup` oder `ensure` als Argument und einen JSON-Auftrag mit `repo`, `issue`, `sha`, `target` und `key` über die Standardeingabe. Gib genau ein JSON-Objekt mit `key`, `sha`, `target` und `status` auf der Standardausgabe zurück. Die Kombination aus Repository, Ticket, Commit und Ziel identifiziert eine Auslieferung auch nach Neustarts. Im Projektordner ist ein privater, von Git ignorierter Adapter direkt unter `.secrets/` zulässig.

**Setup auf `dev`:** `setup:check` ruft ausschließlich `lookup` auf. Die Eingabe enthält `purpose: "setup"` anstelle von `issue` und einen eigenen stabilen Schlüssel mit Präfix `ralph-setup-`. Suche den durch den Dev-Workflow erzeugten Stand anhand von Repo, Ziel und voller SHA. Übernimm den empfangenen Schlüssel in die Antwort. Ein fehlender oder fehlerhafter Stand bleibt offen; die Prüfung startet keinen zweiten Build.

| Status       | Aufgabe des Adapters                                                                                                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`    | Beim Nachschlagen existiert kein Auftrag zum Schlüssel. `ensure` übernimmt ihn auf der Gegenseite atomar.                                                                                                                                    |
| `processing` | Den laufenden Auftrag mit seiner Kennung in `receipt` zurückgeben.                                                                                                                                                                           |
| `available`  | Die Testumgebung ist nutzbar. Liefere `receipt` und eine HTTP(S)-Adresse ohne eingebettete Anmeldedaten in `testUrl` oder die Felder `build` und `testerGroup` für den zugänglichen Build.                                                   |
| `failed`     | Den fehlgeschlagenen Auftrag über `receipt` identifizieren. Für wiederholbare Fehler muss `ensure` denselben Auftrag wiederaufnehmen können. Ein fachlich fehlerhafter Build kann mit `retryable: false` zur Korrektur zurückgegeben werden. |

**Im Epic-Modus** erfordert `available` zusätzlich zu `receipt` eine eindeutige `build`-Kennung und genau einen Zugang: `testUrl` als HTTPS-Adresse ohne Anmeldedaten oder `localTest` als ausführbare Testanleitung mit höchstens 1200 Zeichen. Beispiel: `"build":"android-42","localTest":"Im internen Testkanal die Version 42 installieren und die Notizliste öffnen."` Bei manueller Testfreigabe verwende die Buildkennung für das OK in Signal.

Mit `epicPolicy` enthält der externe Auftrag zusätzlich `targets`. Gib die Liste unverändert zurück und liefere bei `available` in `evidence` je Ziel genau einen verfügbaren Beleg für dieselbe SHA. [Vollständiges Adapterbeispiel](setup-infrastructure.md#beispiel-für-den-privaten-adapter). Bei `feedback: "continue"` prüft Ralph vor der externen Auslieferung auch lokal die integrierte Epic-Revision. Erst mit dieser Abnahme und allen vereinbarten Zugängen darf er automatisch fortfahren.

Nach einer unterbrochenen Übermittlung schaut Ralph zuerst beim Anbieter nach. Für einen reinen Upload wartet Ralph auf Verarbeitung und Testerzugang. Auf `main` endet die Lieferung ohne konfiguriertes Testziel mit der lokalen Abnahme. Ein Produktionsrelease braucht einen eigenen Auftrag.

## Betrieb und Wiederherstellung

Im privaten Projektverzeichnis liegen Konfiguration, SQLite-Journal und der Arbeitsstand der Orchestrator-Sitzung. GitHub führt Tickets, Beziehungen, PRs und Lieferhistorie. Der Dienst vergleicht nach Ausfällen seine gespeicherten Kennungen und Phasen mit GitHub, OpenCode und dem Testziel. Ein geschlossener Client beeinflusst die serverseitige Arbeit nicht. Für laufende Entwicklung müssen Rechner, Docker, Projektcontainer, OpenCode und die für den Arbeitsschritt benötigten externen Dienste erreichbar sein.

Verwende einen aktiven Projektcontainer pro Repository. Windows und Handy können parallel diese Instanz öffnen. Bei „wartet“ prüfe im Status das aktive Ticket, die offene Frage und den zuletzt gemeldeten Fehler. Bei gestopptem oder pausiertem Lauf verwende die oben genannten Steuerbefehle. Bei einem verschobenen Checkout oder einem anderen Benutzer-Volume kläre zuerst, wo die zugehörigen privaten Daten liegen. Eine Sicherung umfasst den zusammengehörigen Zustand von Ralph, OpenCode und der Signal-Bridge. [Container-Persistenz](../standards/local-development.md#persistenter-zustand)

Die Implementierung wird in dieser Vorlage gepflegt. Der [Quellennachweis](https://github.com/Ringert/Codex-Projektvorlage/blob/7c782c6da606bd0b6a347d117dd146940d7f6925/wiki/sources/ralph.md) ordnet die ursprüngliche Ralph-Idee und die verwendeten Schnittstellen ein.
