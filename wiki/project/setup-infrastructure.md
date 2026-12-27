---
type: Playbook
title: Projekt-Infrastruktur einrichten
description: Den lokalen Testweg, optionale Beta-Builds, Beta-Releases und automatische Test-Deployments einrichten und prüfen.
tags: [einrichtung, ralph, deployment, builds]
status: stable
scope: project
sources:
  - id: delivery
    resource: ../../tools/ralph/delivery.mjs
  - id: policy
    resource: ../../tools/ralph/epic-policy.mjs
  - id: ssh
    resource: ../../tools/setup/github-ssh.mjs
  - id: compose
    resource: ../../tools/setup/templates/compose-deploy.yml
  - id: mobile
    resource: ../../tools/setup/templates/mobile-build.yml
  - id: store
    resource: ../../tools/setup/templates/store-distribute.yml
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T10:48:08Z"
---

# Projekt-Infrastruktur einrichten

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Ralph läuft im Devcontainer und nutzt die GitHub-App des jeweiligen Projekts. Ein Deploy-Runner holt Code mit einem **anderen**, nur lesenden Deploy-Key. Ein Build-Runner braucht zum Auschecken des exakten CI-Commits nur den kurzlebigen Checkout-Zugang von GitHub Actions. Keine persönlichen GitHub-Zugangsdaten oder Schlüssel zwischen diesen Rollen teilen.

## Den Testweg im Setup festlegen

1. Erprobe zuerst die [lokale Abnahme](ralph.md#lokale-abnahme-konfigurieren) in einem frischen Checkout. Halte Start, Dateninitialisierung, Zugang und Aufräumen in `ralph.acceptance.json` und den [Projektbefehlen](local-development.md) fest. Plane verschiedene Ports und eigene Testdaten ein. Zusätzliche Host-Weiterleitungen bleiben beim Nutzer.
2. `project_setup` fragt bei `npm run setup` für dieses Projekt getrennt: Welche **Beta-Builds** sollen auf `dev` entstehen? Welche **Beta-Releases** dürfen an welche Testgruppe gehen? Welche Dienste sollen automatisch in welche **Testumgebungen** deployen? Kläre je Ziel Auslöser, Freigabe und zuständige Rolle für Runner, Signierung, Veröffentlichung und Testzugriff. Eine Build-Freigabe erlaubt keinen Upload. Aktiviere jeden Weg erst nach ausdrücklicher Freigabe.
3. Halte jede Auswahl im [privaten Profil](epic-loop.md#testweg-wählen) als eigene Liste fest. `[]` bedeutet ausdrücklich abgewählt. Bei drei leeren Listen verwende `"deployment": {"provider": "local"}`. Bei mindestens einem Ziel braucht das Projekt einen externen Adapter. Ein fehlendes Ziel hält das Setup offen; kein Wechsel auf lokal. Bestehende Profile ohne `epicPolicy` behalten ihren bisherigen Weg und die manuellen Freigaben.
4. Der Software Developer richtet die gewählten Workflows, Runner und Zugänge ein. Prüft mit den vereinbarten Rollen am integrierten `dev`-Commit die benötigten Rechte und pro Ziel die Buildkennung, SHA und den Einstieg aus Testersicht. Im SSH-Modus übernimmt der frische Checkout die im [Zugangscheck](../../tools/setup/github-ssh.mjs) geprüfte Bindung `core.sshCommand` für den Projektschlüssel. Der Runner hat seinen eigenen Zugang.
5. Führe die [Abschlussprüfung](project-initialization.md#wann-ralph-starten-kann) nach dem Setup-Merge aus. Halte offene Schritte in `.local/tools/setup/TODO.md` fest. Nach erfolgreicher Übergabe startet der Nutzer selbst `npm run ralph:run`. Bei `feedback: "required"` wartet Ralph auf die manuelle Testfreigabe. Bei `feedback: "continue"` verlangt der Controller für jeden Testweg zusätzlich den lokalen Epic-Test derselben SHA und prüft, dass keine Fragen offen sind.

## Beispiel für den privaten Adapter

Ausschnitt aus `.local/ralph/example/app/config.json` mit einer freigegebenen internen Beta:

```json
{
  "epicPolicy": {
    "repo": "example/app",
    "git": "ssh",
    "merge": "owner",
    "feedback": "required",
    "builds": ["android"],
    "releases": ["internal"],
    "deployments": ["backend"]
  },
  "deployment": {
    "environment": "test",
    "target": "dev-beta",
    "adapter": "/opt/example/test-adapter"
  }
}
```

Der [private Adapter](ralph.md#eigenen-testanbieter-oder-testflight-anbinden) erhält `lookup` oder `ensure` als Argument und ein JSON-Objekt auf stdin. `target` benennt den gemeinsamen Testweg. `targets` enthält zuerst Builds, dann Releases und dann Deployments. Innerhalb jeder Kategorie sind die Namen nach Zeichencode sortiert. Ein Umordnen der Konfiguration ändert den Auftragsschlüssel nicht. Beispiel für ein Epic:

```json
{
  "repo": "example/app",
  "issue": 42,
  "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "target": "dev-beta",
  "targets": ["builds/android", "releases/internal", "deployments/backend"],
  "key": "ralph-v1-061c42a6c59124efa61f927dba45673068cec865f3e04efcde72d94253611a45"
}
```

- `checkDev` prüft lokal in einem frischen Checkout und ruft extern ausschließlich `lookup` mit `purpose: "setup"` anstelle von `issue` und eigenem `ralph-setup-…`-Schlüssel auf. Suche den vom Workflow erzeugten Stand anhand von Repo, SHA und Zielen. Nur `available` schließt die Prüfung ab.
- `deploy` beginnt auch nach einem Abbruch mit `lookup`. Nur bei `missing` oder wiederholbarem `failed` folgt `ensure`. Reserviere den Schlüssel atomar, übernimm passende bestehende Jobs und setze offene Ziele idempotent fort. Verhindere doppelte Uploads auch bei verlorener Antwort. Ein laufender Auftrag liefert `processing` und wird beim nächsten Abruf erneut gelesen.
- **Journal verloren:** Bei einem aus GitHub wiederhergestellten Epic mit `epicPolicy` bleibt es bei `lookup`. Ordne beim Anbieter frühere Aufträge auch unter älteren Schlüsseln anhand von Repo, Epic, Merge-SHA und allen Zielen eindeutig zu. Prüfe bei fehlender Zuordnung die Vorgeschichte und stelle den vereinbarten Testweg beim Anbieter wieder her. Kein zweiter Upload auf Verdacht.
- Gib auf stdout genau ein JSON-Objekt mit unverändertem `key`, `sha`, `target`, `targets`, einem `status` und außer bei `missing` einer `receipt` zurück. Bei dauerhaftem `failed` setze `retryable: false` (`RALPH_REPAIR`). Abweichende oder unvollständige Antworten führen zu `RALPH_DELIVERY_INVALID`. Nur für das Journal geeignete Kennungen und Zugänge liefern, keine Tokens, signierten URLs oder vertraulichen Diagnosen.
- `available` braucht eine Buildkennung, genau einen gemeinsamen Zugang (`testUrl` per HTTPS oder `localTest` mit höchstens 1200 Zeichen) und genau einen verfügbaren Beleg je gewähltem Ziel mit derselben SHA. Die Testseite oder Anleitung muss alle Zugänge abdecken. Beispielantwort:

```json
{
  "key": "ralph-v1-061c42a6c59124efa61f927dba45673068cec865f3e04efcde72d94253611a45",
  "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "target": "dev-beta",
  "targets": ["builds/android", "releases/internal", "deployments/backend"],
  "status": "available",
  "receipt": "run-853",
  "build": "beta-853",
  "testUrl": "https://test.example.org/beta/853",
  "evidence": [
    {
      "target": "builds/android",
      "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "status": "available",
      "receipt": "apk-853"
    },
    {
      "target": "releases/internal",
      "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "status": "available",
      "receipt": "internal-853"
    },
    {
      "target": "deployments/backend",
      "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "status": "available",
      "receipt": "backend-853"
    }
  ]
}
```

## Projekt und Branches

- Monorepo und modularer Monolith sind der Ausgangspunkt für mehrere Module und eigene Serverlogik. Eine Web-App kann einen eigenen Web-Build oder ein Compose-Deployment erhalten. Mobile Builds laufen auf einem für die Plattform geeigneten Host. Ein Backend bekommt bei Bedarf einen eigenen Weg.
- Starte mit `dev` und dem gewählten Testweg für die Feedback-Runde. `staging` (Release-Kandidaten), `main` (Release) und Store-Testkanäle können später eingerichtet werden; `dev` darf davor der Standardbranch sein. Neue Feature-Branches zweigen von `dev` ab. Promotion per geprüftem PR `dev → staging → main`. Für `staging → main` vor dem Merge den projektspezifischen Testbericht zur genauen Revision prüfen. Der Standard-Workflow fördert keinen Commit, mergt keinen PR und publiziert nichts nach `main`.
- Bestehende Branches und Workflows zuerst abgleichen. Fehlende Branches nur nach Wahl des Ausgangscommits und Freigabe des Inhabers erstellen. Keine vorhandenen Branches umbenennen oder zurücksetzen. Automatische Jobs erst einschalten, wenn die gewählten Branches geschützt, Runner und Checkout bereit und die Projektbefehle geprüft sind.
- Die Dateien in [tools/setup/templates](../../tools/setup/templates) sind **inaktiv**. Nur die ausgewählten und überprüften Vorlagen nach `.github/workflows/` übernehmen. Keine Schlüssel, Store-IDs, Hostpfade oder Ports aus Fitemup kopieren.

## Compose auf einem privaten Testserver, nur wenn ausgewählt

1. Pro Projekt und ausgewählter Umgebung einen separaten dauerhaften Checkout des richtigen Branches einrichten, z. B. `/srv/apps/example/dev` und `/srv/apps/example/staging`. Beide haben unterschiedliche Compose-Projektnamen, Ports und eigene Konfiguration/Secrets sowie persistente Volumes. Besonders Staging-Daten und Backup-/Migrationsregeln nicht durch einen Testlauf überschreiben. Ein reines Frontend kann ebenfalls ein eigener Compose-Stack sein.
2. Unter der Identität des Runner-Dienstes einen auf genau dieses Repository begrenzten, **read-only** [Deploy-Key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys) mit eigenem SSH-Alias konfigurieren. Beispiel: Alias `github-example`, URL `git@github-example:OWNER/REPO.git`, HostName `github.com`, User `git`, IdentitiesOnly `yes`, passendes IdentityFile. Den offiziellen Hostschlüssel vorab in die Hostschlüsseldatei aufnehmen. Dasselbe Projekt darf denselben Key auf einem Host für beide Checkouts verwenden; verschiedene Projekte nicht. Die private Datei bleibt beim Runner, nicht im Git-Checkout und nicht in Actions.
3. Pro Projekt und Umgebung einen passenden Linux-Runner samt eindeutigem Projekt-/Umgebungslabel bereitstellen. Bei gemeinsamem Docker-Host mindestens getrennte Benutzer, Checkouts, Compose-Namen und Ports einplanen. Der Zugriff auf die Docker-Gruppe gibt umfassenden Zugriff auf den Docker-Daemon einschließlich der Container und Volumes anderer Benutzer. Wo echte Isolation nötig ist, getrennte VMs bzw. Docker-Daemons verwenden. Die Vorlage ist für private, vertrauenswürdige Projekte; [unvertrauenswürdiger Workflow-Code darf keinen Zugriff auf diese Runner haben](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners). Repository-Labels sind keine Sicherheitsgrenze. Wenn Rechte/Runner-Zuordnung die nötige Trennung nicht hergeben, Setup als offen in `.local/tools/setup/TODO.md` lassen.
4. [GitHub Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) `dev` bzw. `staging` vorab erstellen, nur den passenden Branch als Deployment-Branch einlassen. Variablen je Environment, keine Secrets:

   | Variable              | Beispiel                            |
   | --------------------- | ----------------------------------- |
   | `DEPLOY_CHECKOUT`     | `/srv/apps/example/dev`             |
   | `DEPLOY_PROJECT`      | `example-dev`                       |
   | `DEPLOY_COMPOSE_FILE` | `compose.yaml` relativ zum Checkout |
   | `DEPLOY_SSH_HOST`     | `github-example`                    |

   Repository-Variablen: `DEPLOY_REPOSITORY=OWNER/REPO` in GitHub-Schreibweise. Pro ausgewähltem Branch `DEPLOY_DEV_RUNNER_LABEL` bzw. `DEPLOY_STAGING_RUNNER_LABEL` mit dem passenden Label. Den jeweiligen Schalter `DEPLOY_DEV_ENABLED` bzw. `DEPLOY_STAGING_ENABLED` erst nach der Freigabe auf exakt `true` setzen.

5. [compose-deploy.yml](../../tools/setup/templates/compose-deploy.yml) ins Workflow-Verzeichnis übernehmen. Der Job bricht bei falschem Branch/Origin oder lokal veränderten Dateien ab. Er holt den Branch, überspringt einen durch neueren Push ersetzten Lauf und integriert nur per Fast-Forward, dann nutzt er `docker compose config --quiet` und `docker compose up -d --build --wait`. Passende Projekt-Healthchecks in Compose hinterlegen. Anwendungen mit persistenten Daten brauchen zusätzlich ihren geprüften Start- und Migrationsablauf (Fitemup prüft z. B. vor dem Update auf das vorhandene MySQL-Volume). Diese Regeln nicht durch den allgemeinen Standardablauf überschreiben. Keine Volumes löschen, keine Passwörter regenerieren oder fehlende Daten stillschweigend neu anlegen.

## Mobile Build auf dem Mac mini, nur wenn ausgewählt

1. Plattform, Testart und geprüften SDK-/Toolchain-Stand ins Projekt-Wiki aufnehmen. Der dedizierte macOS-Runner benötigt ein eindeutiges Label für dieses Repo. Getrennte Runner-Benutzer und lokale Pfade schützen Projektkonfiguration und Zugangsdaten vor versehentlicher Vermischung. Den Mac nicht für Workflows mit unüberprüftem Code öffnen.
2. [mobile-build.yml](../../tools/setup/templates/mobile-build.yml) als `.github/workflows/mobile-build.yml` und einen projektspezifischen `tools/release/build-mobile.sh` für den konkreten Stack vorbereiten. Er erhält ein leeres Zielverzeichnis als Argument, prüft/kompiliert den exakten ausgecheckten Kandidaten, schreibt testbare Ausgaben und scheitert mit Exitcode ungleich null, wenn die erwartete Ausgabe fehlt. Keine Store-Zugänge im lokalen Build verwenden. Android-Emulator/Telefon und iOS-Simulator sind verschiedene Testziele; ein Simulator-Build ist keine TestFlight-IPA.
3. Repository-Variablen `MOBILE_REPOSITORY=OWNER/REPO`, `MOBILE_RUNNER_LABEL` (eindeutig für den Projekt-Mac), danach `MOBILE_DEV_ENABLED` und/oder `MOBILE_STAGING_ENABLED` einschalten. Lokale Kandidaten werden pro Repository-ID, Branch, SHA, Lauf-ID und Versuch abgelegt, ohne GitHub-Artefakt- oder Store-Upload. Ein Wiederholungslauf ersetzt nicht den vorigen Kandidaten. Beim Aufräumen keine Kandidaten entfernen, die noch auf Feedback warten.
4. Ralphs Projektadapter muss den abgeschlossenen, genauen Build und den Testzugang belegen; einen laufenden Job oder ein Verzeichnis einer anderen Revision nicht melden. Bei Fitemup erst beide Plattformen desselben Merges melden, dann Feedback für den gemeldeten Build abwarten. Bei anderen Projekten kann der Testnachweis etwa eine konkrete Web-Testumgebung oder ein einzelner Plattformbuild sein. Die Beispiel-Workflows starten keinen Ralph-Prozess.

## Beta-Veröffentlichung im Setup oder später

- Bereits im Setup kann der Inhaber die Veröffentlichung für einen konkreten Testtrack und eine Testgruppe ausdrücklich freigeben. Entwicklerkonto, App-ID, Signierung und Zugänge prüfen, dann den **separaten** signierten Build- und Beta-Veröffentlichungsablauf einrichten und mit der Testgruppe erproben. Ohne Freigabe bleibt der Upload aus. Ein öffentlicher Store-Release ist ausgeschlossen.
- [store-distribute.yml](../../tools/setup/templates/store-distribute.yml) als `.github/workflows/store-distribute.yml` ist nur eine Aufrufvorlage. Erst wenn das Projekt den signierten Kandidaten und den genauen Test-Track prüfen kann, `tools/release/publish-beta.sh` und den optionalen Aufruf hinter `needs: build` umsetzen. Script nimmt den **unveränderten** Kandidatenpfad, prüft die signierten Artefakte und Ziel-ID, lädt ausschließlich zum vorgesehenen Test-Track hoch und meldet das Ergebnis. Der gehandhabte Wiederholungslauf behält die Kandidatenidentität; ein Upload darf nicht als Testerzugang ausgegeben werden.
- Store-Zugriff über ein eigenes GitHub Environment je aktivem Branch (z. B. `store-dev` nur von `dev`), mit spezifischen Test-Track-Berechtigungen, kurzlebiger Authentisierung, wo möglich, und niemals `secrets: inherit`. Projektspezifische Freigabe, Schutzregeln und Zugangsdaten prüfen. `STORE_BETA_ENABLED=true` erst bewusst nach vollständiger Einrichtung setzen. Die Vorlage startet **keinen öffentlichen Release**.
