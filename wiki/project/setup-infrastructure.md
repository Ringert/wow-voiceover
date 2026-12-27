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
  - id: access
    resource: ../../tools/ralph/git-access.mjs
  - id: compose
    resource: ../../tools/setup/templates/compose-deploy.yml
  - id: mobile
    resource: ../../tools/setup/templates/mobile-build.yml
  - id: runner-labels
    resource: https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/use-in-a-workflow
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T20:14:53Z"
---

# Projekt-Infrastruktur einrichten

Der öffentliche Fork bleibt auf `master`. Behalte Python 3.10, Lua, die bestehenden Story-Workflows und den separaten Codex-Ablauf bei. Für den privaten Epic-Modus fehlen hier die Voraussetzungen. Ohne separat freigegebenes privates Ziel mit `main` oder `dev` endet die Übergabe vor der Aktivierung. Ändere weder Sichtbarkeit noch Standardbranch.

Im Dev Container nutzen Ralph, Git und `gh` ausschließlich die GitHub-App des Projekts. Die Vorlagen für externe Deploy- und Build-Runner verwenden zum Auschecken den kurzlebigen, nur lesenden Zugang von GitHub Actions. Keine persönlichen GitHub-Zugangsdaten oder Schlüssel zwischen diesen Rollen teilen.

## Den Testweg im Setup festlegen

1. Erprobe zuerst die [lokale Abnahme](ralph.md#lokale-abnahme-konfigurieren) in einem frischen Checkout. Halte Start, Dateninitialisierung, Zugang und Aufräumen in `ralph.acceptance.json` und den [Projektbefehlen](local-development.md) fest. Plane verschiedene Ports und eigene Testdaten ein. Zusätzliche Host-Weiterleitungen bleiben beim Nutzer.
2. `project_setup` fragt bei `npm run setup` für dieses Projekt getrennt: Welche **Beta-Builds** sollen auf `dev` entstehen? Welche **Beta-Releases** dürfen an welche Testgruppe gehen? Welche Dienste sollen automatisch in welche **Testumgebungen** deployen? Kläre je Ziel Auslöser, Freigabe und zuständige Rolle für Runner, Signierung, Veröffentlichung und Testzugriff. Eine Build-Freigabe erlaubt keinen Upload. Aktiviere jeden Weg erst nach ausdrücklicher Freigabe.
3. Halte jede Auswahl im [privaten Profil](epic-loop.md#testweg-wählen) als eigene Liste fest. `[]` bedeutet ausdrücklich abgewählt. Bei drei leeren Listen verwende `"deployment": {"provider": "local"}`. Bei mindestens einem Ziel braucht das Projekt einen externen Adapter. Ein fehlendes Ziel hält das Setup offen; kein Wechsel auf lokal.
4. Der Software Developer richtet die gewählten Workflows, Runner und Zugänge ein. Prüft mit den vereinbarten Rollen am integrierten `dev`-Commit die benötigten Rechte und pro Ziel die Buildkennung, SHA und den Einstieg aus Testersicht. Der [Zugangscheck](../../tools/ralph/git-access.mjs) prüft die HTTPS-Adresse und den aktuellen Stand von `dev`. Den Git-Helfer der Projekt-App stellt der Dev Container bereit.
5. Führe die [Abschlussprüfung](project-initialization.md#wann-ralph-starten-kann) nach dem Setup-Merge aus. Halte offene Schritte in `.local/tools/setup/TODO.md` fest. Nach erfolgreicher Übergabe startet der Nutzer selbst `npm run ralph`. Bei `feedback: "required"` wartet Ralph auf die manuelle Testfreigabe. Bei `feedback: "continue"` prüft Ralph den lokalen Epic-Test derselben SHA und offene Fragen.

## Beispiel für den privaten Adapter

Ausschnitt aus `.local/ralph/example/app/config.json` mit einer freigegebenen internen Beta:

```json
{
  "epicPolicy": {
    "repo": "example/app",
    "git": "app",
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

## Runner in GitHub zuordnen

Im öffentlichen Fork bleiben die Vorlagen inaktiv. `master` ist kein Auslöser. Die Vorlagen reagieren nur auf Pushes nach `dev`, `staging` und `main`, einschließlich gemergter PRs. Aktiviere die gewünschten Jobs je Branch mit den unten aufgeführten Repository-Variablen. Ein Push auf einen Arbeitsbranch oder das Öffnen eines PRs startet keinen dieser Workflows.

Wähle im Repository unter **Settings → Actions → Runners** den vorgesehenen Runner. Ergänze zu `self-hosted` und dem Betriebssystem ein [eigenes Label](https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/use-in-a-workflow#using-custom-labels-to-route-jobs) aus Repositoryname ohne Inhaber, Aufgabe und Branch. Beispiel für `OWNER/Beispiel`:

| Job                     | System | Zusätzliches Label     |
| ----------------------- | ------ | ---------------------- |
| Compose auf `dev`       | Linux  | `Beispiel-compose-dev` |
| Mobile Build auf `main` | macOS  | `Beispiel-mobile-main` |

Ein Runner kann mehrere Labels tragen. Für jeden weiteren Branch ergänzt du das passende Label. Beim Umstieg von der Gruppenvorlage kannst du den bisherigen Gruppennamen als Label verwenden. Der Beta-Job ist in `mobile-build.yml` enthalten. Entferne beim Umstieg den früheren separaten Store-Workflow.

Labels steuern die Auswahl des Runners. Auch ein anderer Workflow auf einem Arbeitsbranch kann denselben Runner anfordern. [Environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags) können den Zugriff auf die jeweilige Umgebung und ihre Secrets auf den vorgesehenen Branch begrenzen.

## Compose auf einem privaten Testserver, nur wenn ausgewählt

1. Pro Projekt und ausgewählter Umgebung einen separaten dauerhaften Checkout des richtigen Branches einrichten, z. B. `/srv/apps/example/dev` und `/srv/apps/example/staging`. Beide haben unterschiedliche Compose-Projektnamen, Ports und eigene Konfiguration/Secrets sowie persistente Volumes. Besonders Staging-Daten und Backup-/Migrationsregeln nicht durch einen Testlauf überschreiben. Ein reines Frontend kann ebenfalls ein eigener Compose-Stack sein.
2. Unter der Identität des Runner-Dienstes die direkte HTTPS-Adresse `https://github.com/OWNER/REPO.git` für `origin` einrichten. Keine anderen Anmeldungen, URL-Umschreibungen oder gespeicherten Zugangsdaten verwenden. Die Vorlage übergibt den [kurzlebigen Actions-Zugang](https://docs.github.com/en/actions/concepts/security/github_token) mit `contents: read` ausschließlich an den Abruf. Bei bestehenden Runnern eine Umstellung vorab separat abstimmen.
3. Vergib je Umgebung das Label `REPO-compose-BRANCH` am vorgesehenen Linux-Runner. Bei gemeinsamem Docker-Host mindestens getrennte Benutzer, Checkouts, Compose-Namen und Ports einplanen. Der Zugriff auf die Docker-Gruppe gibt umfassenden Zugriff auf den Docker-Daemon einschließlich der Container und Volumes anderer Benutzer. Wo echte Isolation nötig ist, getrennte VMs bzw. Docker-Daemons verwenden. Die Vorlage ist für private, vertrauenswürdige Projekte; [unvertrauenswürdiger Workflow-Code darf keinen Zugriff auf diese Runner haben](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners). Repository-Labels sind keine Sicherheitsgrenze. Wenn Rechte/Runner-Zuordnung die nötige Trennung nicht hergeben, Setup als offen in `.local/tools/setup/TODO.md` lassen.
4. [GitHub Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) je aktivem Branch vorab erstellen, nur den passenden Branch als Deployment-Branch einlassen. Variablen je Environment, keine Secrets:

   | Variable              | Beispiel                            |
   | --------------------- | ----------------------------------- |
   | `DEPLOY_CHECKOUT`     | `/srv/apps/example/dev`             |
   | `DEPLOY_PROJECT`      | `example-dev`                       |
   | `DEPLOY_COMPOSE_FILE` | `compose.yaml` relativ zum Checkout |

   Setze nur die freigegebenen Repository-Variablen `DEPLOY_DEV_ENABLED`, `DEPLOY_STAGING_ENABLED` oder `DEPLOY_MAIN_ENABLED` auf `true`. `main` erfordert eine eigene Deployment-Freigabe.

5. [compose-deploy.yml](../../tools/setup/templates/compose-deploy.yml) ins Workflow-Verzeichnis übernehmen. Der Job bricht bei falschem Branch/Origin oder lokal veränderten Dateien ab. Er holt den Branch, überspringt einen durch neueren Push ersetzten Lauf und integriert nur per Fast-Forward, dann nutzt er `docker compose config --quiet` und `docker compose up -d --build --wait`. Passende Projekt-Healthchecks in Compose hinterlegen. Anwendungen mit persistenten Daten brauchen zusätzlich ihren geprüften Start- und Migrationsablauf (Fitemup prüft z. B. vor dem Update auf das vorhandene MySQL-Volume). Diese Regeln nicht durch den allgemeinen Standardablauf überschreiben. Keine Volumes löschen, keine Passwörter regenerieren oder fehlende Daten stillschweigend neu anlegen.

## Mobile Build auf dem Mac mini, nur wenn ausgewählt

1. Plattform, Testart und geprüften SDK-/Toolchain-Stand ins Projekt-Wiki aufnehmen. Vergib jedes Label `REPO-mobile-BRANCH` an genau einen macOS-Runner. Build und Upload benötigen denselben lokalen Kandidatenpfad und damit denselben Runner.
2. [mobile-build.yml](../../tools/setup/templates/mobile-build.yml) als `.github/workflows/mobile-build.yml` und einen projektspezifischen `tools/release/build-mobile.sh` für den konkreten Stack vorbereiten. Er erhält ein leeres Zielverzeichnis als Argument, prüft/kompiliert den exakten ausgecheckten Kandidaten, schreibt testbare Ausgaben und scheitert mit Exitcode ungleich null, wenn die erwartete Ausgabe fehlt. Keine Store-Zugänge im lokalen Build verwenden. Android-Emulator/Telefon und iOS-Simulator sind verschiedene Testziele; ein Simulator-Build ist keine TestFlight-IPA.
3. Setze für ausgewählte Builds `MOBILE_DEV_ENABLED`, `MOBILE_STAGING_ENABLED` oder `MOBILE_MAIN_ENABLED` auf `true`. Lokale Kandidaten werden pro Repository-ID, Branch, SHA, Lauf-ID und Versuch abgelegt. Ein Wiederholungslauf ersetzt nicht den vorigen Kandidaten. Beim Aufräumen keine Kandidaten entfernen, die noch auf Feedback warten.
4. Ralphs Projektadapter muss den abgeschlossenen, genauen Build und den Testzugang belegen; einen laufenden Job oder ein Verzeichnis einer anderen Revision nicht melden. Bei Fitemup erst beide Plattformen desselben Merges melden, dann Feedback für den gemeldeten Build abwarten. Bei anderen Projekten kann der Testnachweis etwa eine konkrete Web-Testumgebung oder ein einzelner Plattformbuild sein. Die Beispiel-Workflows starten keinen Ralph-Prozess.

## Beta-Veröffentlichung im Setup oder später

- Bereits im Setup kann der Inhaber die Veröffentlichung für einen konkreten Testtrack und eine Testgruppe ausdrücklich freigeben. Entwicklerkonto, App-ID, Signierung und Zugänge prüfen, dann den **separaten** signierten Build- und Beta-Veröffentlichungsablauf einrichten und mit der Testgruppe erproben. Ohne Freigabe bleibt der Upload aus. Ein öffentlicher Store-Release ist ausgeschlossen.
- Der Job `publish-beta` in [mobile-build.yml](../../tools/setup/templates/mobile-build.yml) läuft optional nach dem Build auf `dev` oder `staging`. Das Projektskript `tools/release/publish-beta.sh` erhält den unveränderten Kandidatenpfad, prüft signierte Artefakte und Ziel-ID und lädt ausschließlich zum vorgesehenen Test-Track hoch. Bei einer Wiederholung bleibt die Kandidatenidentität erhalten. Prüft anschließend den Testerzugang.
- Store-Zugriff über ein eigenes GitHub Environment je aktivem Branch (z. B. `store-dev` nur von `dev`), mit spezifischen Test-Track-Berechtigungen, kurzlebiger Authentisierung, wo möglich, und niemals `secrets: inherit`. Projektspezifische Freigabe, Schutzregeln und Zugangsdaten prüfen. `STORE_BETA_ENABLED=true` erst bewusst nach vollständiger Einrichtung setzen. Die Vorlage startet **keinen öffentlichen Release**.
