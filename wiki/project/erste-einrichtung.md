---
type: Playbook
title: Ein neues Ralph-Projekt einrichten
description: Die GitHub-App als einzigen Zugang im Dev Container, den Branchschutz und den optionalen getrennten Merge-Controller einrichten.
tags: [ralph, github, devcontainer, signal]
status: draft
scope: project
sources:
  - id: setup
    resource: epic-loop.md
  - id: token-provider
    resource: ../../tools/ralph/github-app-token.mjs
  - id: initialization
    resource: project-initialization.md
  - id: bootstrap
    resource: ../../tools/ralph/bootstrap-app.mjs
  - id: git
    resource: ../../tools/ralph/git-app-credential.mjs
  - id: access
    resource: ../../tools/ralph/git-access.mjs
  - id: workspace
    resource: ../../tools/ralph/workspace-app.mjs
  - id: installation
    resource: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation
  - id: cli
    resource: ../../tools/ralph/github-cli.mjs
  - id: push
    resource: ../../tools/ralph/publish-branch.mjs
  - id: policy
    resource: ../../tools/ralph/epic-policy.mjs
  - id: controller
    resource: ../../tools/ralph/merge-controller.mjs
  - id: client
    resource: ../../tools/ralph/controller-link.mjs
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T15:36:50Z"
---

# Ersteinrichtung für Ralph und OpenCode

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Starte im Projektterminal des eigenen Linux-Dev-Containers **`npm run setup`**. Der [Setup-Chat](project-initialization.md) gleicht den Bestand mit dir ab und erledigt die lokalen Schritte. Du gibst als Inhaber Zugänge und Schutzregeln frei und richtest sie in GitHub ein. Ralph bleibt aus. Bei einer Unterbrechung öffnest du den Chat wieder mit demselben Befehl.

Die folgenden Beispiele verwenden `owner/repo`. Ersetze beide Namen durch den kleingeschriebenen GitHub-Pfad. Prüft vor Änderungen Journal, offene Arbeit und frühere Profile. Einen laufenden, pausierten oder gestoppten Auftrag unverändert lassen. [Bestehende Projekte](epic-loop.md#vorhandenen-ralph-lauf-in-den-projektordner-übernehmen)

## 1. Repo und Branches

**Inhaber:** Stelle das [private Zielrepo](project-initialization.md) mit `dev` am vereinbarten Ausgangscommit bereit. Standardbranch ist `dev` oder `main`. Kläre, ob dein GitHub-Tarif Branchschutz und Rulesets für dieses private Repo durchsetzt. Halte Inhaber- und Admin-Zugänge aus dem Container heraus.

**Setup-Chat:** Verwende vom ersten Lesezugriff an ausschließlich die GitHub-App des Zielrepos. Prüfe lokal `origin` und das einzige Pushziel: beide direkt `https://github.com/owner/repo.git`. Im privaten Profil gilt immer `git: "app"`. Der [Git-Helfer](../../tools/ralph/git-app-credential.mjs) und die [GitHub CLI im Container](../../tools/ralph/github-cli.mjs) beziehen kurzlebige [Installationstokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation). Fehlt die App, halte den GitHub-Stand als ungeklärt fest und hole die Bestandsaufnahme nach der Einrichtung nach.

**Bei einer Umstellung:** Baue den Container mit erhaltenem Home-Volume neu. Alte Profile mit `git: "ssh"` sperren die Übergabe. Kläre zuerst laufende Aufträge und offene PRs mit dem Inhaber. Ändere das Profil, die Remote-Adresse und frühere Git-Vorgaben erst nach seiner Freigabe. Ein bestehender Lauf behält seinen Profilbeleg. Bei Abweichungen keine Umschreibung des Journals oder automatischen Neustart versuchen.

Der [gemeinsame App-Zugang](../../tools/ralph/workspace-app.mjs) prüft auch für die erste API-Abfrage das Projekt und das private Profil. Ein älterer `appTokenCommand` außerhalb von `.secrets/` oder eine veraltete Helferkopie sperrt den lokalen Weg. Der Setup-Chat erneuert den Helfer über `sh .devcontainer/setup-ralph.sh` nach dem Abgleich und deiner Freigabe. Bei automatischem Merge bleibt der App-Helfer auf dem getrennten Host.

**Öffentliche Abhängigkeiten:** Git verwendet seinen normalen HTTPS-Transport. Ein öffentliches SDK lässt sich schon vor der App-Einrichtung klonen. Erst wenn GitHub eine Anmeldung verlangt, fragt Git den Helfer nach Zugangsdaten. Dieser gibt das App-Token nur für das Projekt aus.

Lege keinen SSH-Schlüssel für GitHub an. Verwende weder persönliche Tokens noch die GitHub-Anmeldung des Hosts. Der Inhaber prüft frühere Schlüssel und Anmeldungen, widerruft nicht mehr benötigte Berechtigungen und entfernt alte Zugangsdaten kontrolliert. Das Setup löscht keine Schlüssel, fremden Git-Einstellungen oder gespeicherten Konten. Prüfe bei einem bestehenden Home auch hinterlegte HTTP-Header und `.netrc`. Der [Zugangscheck für Ralph](../../tools/ralph/git-access.mjs) prüft den Projektzugang und vergleicht `dev` über Git mit der API.

## 2. Eine GitHub-App pro Repo

**Inhaber:** Lege unter **Settings → Developer settings → GitHub Apps → New GitHub App** eine private Projekt-App an (Repo-URL, Webhook aus, **Only on this account**). Installiere sie über **Install App → Only select repositories** ausschließlich im Zielrepo. Gewähre nur folgende Repository-Rechte:

- **Read-only:** Metadata, Administration und Checks. Beim getrennten Controller zusätzlich Actions **Read-only**.
- **Read and write:** Commit statuses, Issues und Pull requests.
- **Contents:** **Read and write** für HTTPS-Pushes. Keine Workflows-Rechte. Änderungen an geschützten Workflows separat durch den Inhaber prüfen und einbringen.

Notiere App-ID, Slug und Installations-ID aus der Installation. Ermittle die Repo-ID vor der Installation im Container in deiner eigenen geschützten Umgebung mit `gh api repos/owner/repo --jq .id`. Erzeuge die PEM unter **Private keys**. Lege sie nur am [vorgesehenen Ort](#3-pem-und-lokales-profil) ab.

### Branchschutz einrichten

**Inhaber:** Nach getrennter Abstimmung mit dem Chat unter **Settings → Branches** für `dev` sowie vorhandene `main` und `staging` klassische Schutzregeln aktivieren: Pull Request erforderlich, Regeln auch für Admins, keine PR-Ausnahmen, Force-Pushes oder Löschungen. Prüfe je Branch die wirksamen Regeln. Bei fehlender Unterstützung bleibt die Übergabe offen.

- **`main`, `staging` und bei `merge: "owner"` auch `dev`:** Unter **Settings → Rules → Rulesets** ein aktives Branch-Ruleset auf Repository-Ebene mit **Restrict updates** für die jeweiligen Branches anlegen. Einzige Ausnahme in diesem Updates-Ruleset: der einzelne Inhaber als **User**, **For pull requests only**. Keine Rolle, kein Team, kein Deploy Key und keine App. Die klassische PR-Pflicht bleibt wirksam. Wenn der Merge-Klick genügt, braucht GitHub keine zusätzliche persönliche Pflichtfreigabe.
- **Nur bei ausdrücklich gewähltem `merge: "ralph"` auf `dev`:** Eigenes Ziel ohne Updates-Sperre oder Merge Queue. PR-Pflicht, alle Diskussionen geklärt, **Require branches to be up to date before merging**. Keine zusätzliche Pflichtzahl persönlicher Freigaben, Code-Owner- oder Last-Push-Freigabe, auch in weiteren Rulesets. Squash erlauben oder reguläre Merge-Commits ohne Pflicht zur linearen Historie. Unabhängiges Review und die unten beschriebenen [Pflichtchecks](#4-prüfen-und-erst-danach-starten) sind erforderlich. Passen bestehende Regeln nicht dazu, beim Inhaberprofil bleiben.

**Wenn GitHub `bypass_actors` für die App ausblendet:** Der Inhaber liest in seiner eigenen geschützten Umgebung die wirksame Regel und ihre Details, hier für `main` und die beispielhafte ID 123:

```sh
gh api --paginate repos/owner/repo/rules/branches/main --jq '.[] | select(.type=="update") | {ruleset_source_type,ruleset_id}'
gh api repos/owner/repo/rulesets/123 --jq '{id,updated_at,enforcement,target,rules,bypass_actors}'
gh api users/owner --jq .id
```

Prüfe Quelle `Repository`, Ziel `branch`, `active`, Regel `update` und genau einen Akteur `User` mit deiner numerischen ID und `bypass_mode: "pull_request"`. Erst dann je betroffenem Branch ID und unverändertes `updated_at` in `epicPolicy.ownerRules` übernehmen, beim Controller zusätzlich in dessen `controller.json`. Beispiel für den Wert von `ownerRules`:

```json
{ "main": { "id": 123, "updatedAt": "2026-12-01T10:00:00Z" } }
```

Die [Prüfung](../../tools/ralph/epic-policy.mjs) akzeptiert diese Fassung bei ausgeblendeter Liste nur mit `current_user_can_bypass: "never"` und passender Version. Eine sichtbare leere oder abweichende Liste sperrt. Bei Änderungen erneut durch den Inhaber prüfen lassen. Keine Admin-Schreibrechte nachreichen.

## 3. PEM und lokales Profil

Der Chat hinterlegt die gewählten [Merge-, Feedback- und Testoptionen](epic-loop.md#testweg-wählen) in `.local/ralph/owner/repo/config.json` **vor** der App-Prüfung. Das folgende Beispiel für `ralph-github-app.json` gilt an beiden Ablageorten. Ersetze alle IDs, auch die beim Controller zwingende `repositoryId`. Ohne `privateKey` liest der Helfer die danebenliegende `ralph-github-app.pem`.

```json
{
  "appId": 12345,
  "repositories": {
    "owner/repo": { "installationId": 123456, "repositoryId": 234567 }
  }
}
```

**Manueller Merge:** Der Inhaber legt beide Dateien im ignorierten `.secrets/` des Projekts ab. Vorher `git check-ignore -v .secrets/ralph-github-app.pem .secrets/ralph-github-app.json` prüfen; `git ls-files -- .secrets/` muss leer bleiben. Privater Transfer, Verzeichnis 700, Dateien 600 im Besitz des Containerbenutzers. Unter Windows bei fehlenden Linux-Dateirechten ein Linux-Dateisystem oder privates Volume verwenden. `sh .devcontainer/setup-ralph.sh` installiert den Token-Helfer daneben. `git push` auf den vereinbarten Arbeitsbranch verwendet die App. Die Inhabersperre auf `dev` ist Pflicht.

**Automatischer Merge:** Die Projekt-App gehört ausschließlich auf den getrennten Host. Der Inhaber widerruft frühere lokale App-Zugänge und entfernt nach gesicherter Umstellung PEM, App-JSON und `ralph-github-app-token` aus `.secrets/`. Keine Kopien, privilegierten Tokens oder Inhaber-Anmeldungen im Entwicklungscontainer belassen. Der Controller liefert für die Arbeit kurzlebige Repo-Tokens: nur Issues schreibbar, Metadata, Actions, Administration, Checks, Contents, Pull requests und Commit statuses lesbar.

Für den Epic-Modus liegen Profil und Journal im ignorierten `.local/ralph/`. Signal behält sein Verzeichnis im Home-Volume. `gh` erhält für jeden Aufruf ein kurzlebiges App-Token. Im automatischen Profil liegen die Zugangsdaten zum getrennten Controller im privaten Home-Volume. Halte diese Daten aus Builds, Archiven, Git, Logs und Chattexten heraus.

### Getrennten Controller einrichten

Nur für `merge: "ralph"`. Der Inhaber oder ein autorisierter Betreiber richtet die folgenden Komponenten ein. Ohne geschützten Host, unabhängigen Review-Dienst und eigene CI bleibt der automatische Weg gesperrt.

**Bei einer Aktualisierung:** Installiere die geprüften Werkzeuge auch auf dem getrennten Host. Der [Client](../../tools/ralph/controller-link.mjs) verlangt `appPush: 1` und `mergeRecheck: 1` im Controller-Profil und `mergeRecheck: 1` beim Merge. Diese Angaben kommen aus der Software. Prüfe `git: "app"` in beiden privaten Profilen und den Zugang im Setup erneut. Ein älterer Controller kann die [Prüfung nach der Rückfrage](epic-loop.md#steuerung-und-freigaben) oder den App-Push nicht übernehmen. Für jedes wirksame Branch-Ruleset auf `dev`, `main` und `staging` muss die Projekt-App über den Repository-Endpunkt die Version und `current_user_can_bypass: "never"` lesen können. Das gilt auch für geerbte Regeln. Fehlt der Nachweis oder hat die App eine Ausnahme, bleibt der automatische Weg gesperrt.

1. **Review getrennt betreiben.** Installiere eine zweite, geschützte GitHub-App nur im Zielrepo, mit Metadata und Contents lesend sowie Pull requests lesend und schreibend. Binde einen unabhängigen Review-Dienst für neue und geänderte Epic-PRs nach `dev` an. Er prüft den konkreten Head und sendet bei Erfolg ein GitHub-Review mit `event: "APPROVE"` und `commit_id` dieser SHA. Bei Einwänden fordert er Änderungen an. Seine Schlüssel bleiben außerhalb von Controller, Arbeitscontainer und PR-Code. Diese Integration musst du bereitstellen. Der Controller erstellt kein Review.
2. **Identität prüfen.** Ermittle mit `gh api 'users/pruefer-app%5Bbot%5D' --jq '{login,id,type}'` den Bot zum Slug der Review-App. Übernimm `login` in Kleinschreibung mit `[bot]` und die numerische **Benutzer-ID** des Typs `Bot`. Projekt-App und `github-actions[bot]` sind als Reviewer ausgeschlossen.
3. **Host vorbereiten.** Verwende einen eigenen Linux-Dienstbenutzer je Repo, hier `ralphctl`, mit privatem Home, OpenSSH, Node 24 mit `import.meta.main`, aktuellem Git unter `/usr/bin/git` und `gh`. Prüfe Versionen, absolute Pfade und genügend begrenzten temporären Speicher für das Repo. Installiere aus derselben unabhängig geprüften Revision ausschließlich `tools/ralph/` und `tools/story-link/` unter `/srv/ralph/` mit gleicher Ordnerstruktur. Nur der Betreiber darf die Programme austauschen. Keine gemeinsamen Mounts, automatischen Updates vom Arbeitsbranch oder Ausführung von PR-Code. Prüfe jede Aktualisierung vor dem Austausch.
4. **Dateien ablegen.** Neben `/srv/ralph/tools/ralph/merge-controller.mjs` liegen `ralph-github-app.json`, `ralph-github-app.pem` und `controller.json` als einzelne reguläre Dateien des Dienstbenutzers (600). Übernimm in `controller.json` die mit dem Inhaber vereinbarte `epicPolicy` aus dem [privaten Profil](epic-loop.md#testweg-wählen), bei Bedarf mit den geprüften `ownerRules` für `main` und `staging`. Das Beispiel entspricht dem automatischen Profil mit drei Testzielen. Der Controller vergleicht seine Vorgaben bei der Übergabe und am PR mit denen des Projekts.

   ```json
   {
     "repo": "owner/repo",
     "reviewer": { "id": 345678, "login": "pruefer-app[bot]" },
     "epicPolicy": {
       "repo": "owner/repo",
       "git": "app",
       "merge": "ralph",
       "feedback": "continue",
       "builds": ["android"],
       "releases": ["internal"],
       "deployments": ["backend"],
       "ownerRules": {}
     }
   }
   ```

5. **App prüfen.** Als Dienstbenutzer im installierten `tools/ralph/` ausschließlich `node github-app-token.mjs owner/repo --check` zur Diagnose verwenden. Prüfe Repo-Inhaber, App-ID, Bot-Login, `restricted: true`, `contents: "write"`, `checks: "read"` und `actions: "read"`. Ein Aufruf ohne `--check` kann ein Token ausgeben.
6. **Zugang zum eigenen Dienst einrichten.** Der Betreiber stellt nach Freigabe unter `~/.project-github/owner/repo/` im privaten Container-Home einen eigenen Zugang zum Controller bereit. Lege fehlende Verzeichnisse mit Modus 700 an und prüfe Eigentümer und Pfade. Verwende ein ausschließlich für diesen Dienst vorgesehenes Ed25519-Schlüsselpaar mit dem privaten Teil `controller_ed25519` (600). Nur der Betreiber des Controllers erhält den öffentlichen Teil. Dieser Zugang hat keine GitHub-Rechte und wird bei GitHub nie registriert.
7. **SSH auf einen Befehl beschränken.** Auf dem Host nur Schlüsselanmeldung für diesen Benutzer erlauben. Keine vom Client übernommenen Variablen (`AcceptEnv` auch in Includes prüfen), kein `PermitUserEnvironment`, keine beschreibbaren Startskripte oder weiteren Anmeldewege. In der geschützten `authorized_keys` genau eine Zeile für den öffentlichen Schlüssel eintragen. Pfade anpassen, `PUBLIC_KEY_DATA` durch das Schlüsselfeld ersetzen. Nur die von sshd bereitgestellte Anfrage als `SSH_ORIGINAL_COMMAND` weiterreichen:

   ```text
   restrict,command="/usr/bin/env -i HOME=/home/ralphctl PATH=/usr/bin:/bin SSH_ORIGINAL_COMMAND=\"$SSH_ORIGINAL_COMMAND\" /usr/bin/node /srv/ralph/tools/ralph/merge-controller.mjs" ssh-ed25519 PUBLIC_KEY_DATA
   ```

   `restrict` sperrt unter anderem PTY und Weiterleitungen. Den Anfragetext nie als Shellbefehl auswerten. Prüfe die wirksame SSH-Konfiguration einschließlich der Benutzerregeln mit `sshd -T -C user=ralphctl,host=client.example.org,addr=192.0.2.10` für die eigene Verbindung.

8. **Hostschlüssel festlegen.** Der Betreiber übermittelt den öffentlichen Ed25519-Hostschlüssel und seinen Fingerabdruck über einen vertrauenswürdigen Weg. Vergleiche ihn mit `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` auf dem Host. Lege im privaten Clientordner `controller_known_hosts` mit der Zeile `controller.example.org ssh-ed25519 HOST_KEY_DATA` an. Ersetze Host und Schlüsselfeld. Prüfe den Fingerabdruck mit `ssh-keygen -lf controller_known_hosts`. Lege daneben die separate `controller.conf` an (eigene reguläre Dateien, 600, keine Links):

   ```text
   Host ralph-controller
     HostName controller.example.org
     User ralphctl
     IdentityFile ~/.project-github/owner/repo/controller_ed25519
     HostKeyAlgorithms ssh-ed25519
     UserKnownHostsFile ~/.project-github/owner/repo/controller_known_hosts
     GlobalKnownHostsFile /dev/null
     StrictHostKeyChecking yes
     UpdateHostKeys no
     IdentitiesOnly yes
     IdentityAgent none
     BatchMode yes
   ```

   Der [SSH-Client](../../tools/ralph/controller-link.mjs) liest `~/.project-github/owner/repo/controller.conf` und verwendet den Alias `ralph-controller`. Mit `ssh -G -F controller.conf ralph-controller` im Clientordner die aufgelösten Werte prüfen. Ein beliebiger Befehl wie `ssh -T -F controller.conf ralph-controller probe` muss nach erfolgreicher Anmeldung vom Controller abgelehnt werden. Bei Shellzugriff sofort sperren. Der positive Test folgt über das App-Profil.

9. **Zugang im Projekt prüfen.** Der Setup-Chat erzeugt zuerst das [App-Profil](#4-prüfen-und-erst-danach-starten) und verwendet im isolierten Profil intern `node tools/ralph/project-api.mjs GET 'issues?state=all&per_page=100' --paginate --jq '.[].number'`. Der [API-Helfer](../../tools/ralph/project-api.mjs) ergänzt das eigene Repo und gibt den kurzlebigen Zugang nur an den GitHub-CLI-Prozess weiter. Für eine vereinbarte Ticketänderung lesen `POST issues` bzw. `PATCH issues/17` die JSON-Nutzdaten von stdin. Prüfe mit dem Betreiber die Trennung am autorisierten Einrichtungs-PR: Der Arbeitszugang darf weder Contents schreiben noch Status setzen oder mergen. Die getrennte Review-App muss den geprüften Head ausweisen. Fehlende Prüfungen bleiben im Setup offen.

### Arbeitsbranch über die App veröffentlichen

Der Setup-Chat und später der Epic-Chat verwenden intern `node tools/ralph/push-branch.mjs` im Projektstamm. Der [Client](../../tools/ralph/push-branch.mjs) sendet Git-Objekte für den eingecheckten Stand ab `origin/dev` an den Controller (höchstens 128 MiB je Paket). Nur der [Controller](../../tools/ralph/publish-branch.mjs) erhält das für einen Push nötige App-Token mit **Contents: write**. Er liest `dev` per HTTPS, prüft das Paket in einem temporären Bare-Repo und pusht genau den Arbeitsbranch ohne Force. Er prüft die SHA auf GitHub und entfernt den temporären Prüfstand. Bei Fehlern zuerst den Remote-Stand abgleichen.

- **Einrichtung:** Vereinbare den Ausgangscommit von `dev` und einen freien Branch `setup/projekt`. Nur für diesen Auftrag hinterlegt der Betreiber in `controller.json` zusätzlich auf oberster Ebene `setupBase` mit der vollständigen SHA von `dev`. Solange der Wert gesetzt ist, akzeptiert der Dienst nur Profilabfragen, eingeschränkte Arbeitszugänge und Pushes auf `setup/projekt` mit dieser Basis. Der Inhaber öffnet und mergt den Einrichtungs-PR. Danach entfernt der Betreiber `setupBase`. Der Chat prüft die Umschaltung erneut.
- **Epic:** Ohne `setupBase` sind Einrichtungspushes gesperrt. Der Controller leitet das Ziel `feature/epic-<Nummer>` mit optionalem Rundensuffix aus dem geprüften Epic ab. Der Arbeitsstand muss den aktuellen `dev` enthalten. Der Chat gleicht bei Bedarf `origin/dev` ab und integriert neue Arbeit auf seinem Branch. Der Merge nach `dev` ist ein eigener, geschützter Vorgang.

Im späteren Epic-PR gibt es einen eigenen Weg für [Antworten im Review-Thread](../../tools/ralph/review-reply.mjs). Lies zuerst `GET pulls/27/comments --paginate`. Verwende für die Antwort `node tools/ralph/project-api.mjs POST pulls/27/comments/10/replies --head <aktuelle SHA>` mit `{"body":"Ich prüfe das im Test."}` auf stdin. Ersetze PR-Nummer, ID der Frage, Head und Antwort. Für eine Folgefrage im selben Thread verwende die ID des neuen Kommentars. Ein kurzer Satz, höchstens 600 Zeichen ohne Zeilenumbruch.

Der Controller prüft Repo, offenen Epic-PR, Head, Frage und Stammkommentar und antwortet dort als Projekt-App. Ein HTML-Kommentar in der Antwort hält die ID der Frage fest. So bleiben auch mehrere offene Fragen im selben Thread unterscheidbar. Bei unklarer Rückmeldung den Thread erneut lesen. Derselbe Text zur selben Frage liefert die vorhandene Antwort-ID zurück. Für gleichzeitige Anfragen nutzt der Dienst eine leere SQLite-Datei `~/.ralph-review.sqlite` als Sperre im privaten, beschreibbaren Home. Der Controller löst keinen Thread auf.

## 4. Prüfen und erst danach starten

1. **Setup-Chat:** Im Projektstamm `sh .devcontainer/setup-ralph.sh` ausführen. Der [Bootstrap](../../tools/ralph/bootstrap-app.mjs) prüft die App lokal oder beim getrennten Controller und schreibt im Epic-Modus `.local/ralph/owner/repo/app-profile.json`. Beim Controller müssen `isolated: true` und der richtige `reviewer` erscheinen. Das erzeugte Profil nicht manuell ändern. Bei Fehlern Ablage, Rechte, Installation und gegebenenfalls den Zugang zum Dienst prüfen.
2. **Inhaber:** Nach Review und allen geltenden Checks den Einrichtungs-PR nach `dev` selbst mergen. Bei neuem Schutz `ralph/epic-review` **erst danach** zur Pflicht machen. Bestehende Regeln einhalten. Bei automatischem Profil öffnet der Inhaber den Einrichtungs-PR mit seinem eigenen Zugang außerhalb des Containers.
3. **Setup-Chat und Inhaber:** Zur Registrierung führt der Chat `npm run ralph -- epic-check` aus. Erwartet: `ralph/epic-review`, `dev`, `pending`. Das registriert den Kontext auf dem aktuellen Commit. Der Inhaber wählt in der klassischen Schutzregel die Projekt-App als Quelle. Im manuellen Profil ist dieser Pflichtstatus optional. Im automatischen Profil zusätzlich mindestens einen unabhängigen CI-Check einer anderen App verlangen. Jeden Pflichtnamen in der klassischen Schutzregel und allen wirksamen Rulesets eindeutig einer konkreten App-ID zuordnen. Die CI muss für die PR-Head-SHA je Pflichtcheck einen abgeschlossenen Check Run mit `success` liefern. Übersprungene oder neutrale Jobs, einfache Commit-Statusmeldungen und nicht auswertbare Pflichtregeln sperren den automatischen Merge.
4. **Setup-Chat:** Prüfe den sauberen `dev`-Stand, wirksame Regeln, App, Git-Zugang, Signal-Gruppe, lokalen Start und gewählte Testziele bei der [Übergabe](epic-loop.md#start-im-neuen-projekt). Erst nach Erfolg startest **du selbst** später mit `npm run ralph:run` im Projektterminal die Arbeit am ersten Epic.
