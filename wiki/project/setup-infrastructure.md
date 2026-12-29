---
type: Playbook
title: Projekt-Infrastruktur einrichten
description: CI, Testbuilds, Beta-Uploads und Testumgebungen einzeln ergänzen und für eine Revision prüfen.
tags: [einrichtung, ralph, ci, deployment, builds]
status: stable
scope: project
sources:
  - id: settings
    resource: ../../tools/ralph/settings.mjs
  - id: automation
    resource: ../../tools/setup/automation.mjs
  - id: observation
    resource: ../../tools/ralph/automation.mjs
  - id: delivery
    resource: ../../tools/ralph/delivery.mjs
  - id: templates
    resource: ../../tools/setup/templates
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-29T11:39:01Z"
---

# Projekt-Infrastruktur einrichten

Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.

## Den Testweg im Setup festlegen

Beginne mit der [lokalen Abnahme](ralph.md#lokale-abnahme-konfigurieren) in einem frischen Checkout. Halte Start, Testdaten, Zugang und Aufräumen in `ralph.acceptance.json` und den [Projektbefehlen](local-development.md) fest. Du kannst alle folgenden Module bei der [Einrichtung](project-initialization.md) überspringen und einzeln nachrüsten. Lokal braucht es dafür weder Runner noch Adapter noch einen Aufruf von `gh`.

Vereinbare je Ziel Branch, Auslöser, Testzugang und Verantwortliche für Freigabe und Betrieb. Ergänze oder ändere in [project.config.json](../../project.config.json) unter `automation` nur den gewählten Eintrag. Beispiele:

```json
[
  {
    "kind": "ci",
    "name": "pr",
    "state": "planned",
    "trigger": "pull_request",
    "branch": "dev",
    "required": false,
    "workflow": "pr.yml"
  },
  {
    "kind": "ci",
    "name": "branch",
    "state": "planned",
    "trigger": "push",
    "branch": "dev",
    "required": false,
    "workflow": "branch.yml"
  },
  {
    "kind": "builds",
    "name": "android",
    "state": "planned",
    "trigger": "push",
    "branch": "dev",
    "required": false,
    "workflow": "android.yml"
  },
  {
    "kind": "releases",
    "name": "internal",
    "state": "planned",
    "trigger": "manual",
    "branch": "dev",
    "required": false,
    "workflow": "beta.yml"
  },
  {
    "kind": "deployments",
    "name": "backend",
    "state": "planned",
    "trigger": "manual",
    "branch": "dev",
    "required": false,
    "workflow": "backend.yml"
  },
  {
    "kind": "deployments",
    "name": "candidate",
    "state": "planned",
    "trigger": "push",
    "branch": "staging",
    "required": false,
    "workflow": "candidate.yml"
  }
]
```

`deferred` (später), `disabled` (aus) und `irrelevant` bleiben beim Generator gesperrt. Zum Nachrüsten `planned` setzen, Voraussetzungen unten prüfen und das Skript für den gewählten Weg anlegen. `ready` kennzeichnet die vorbereitete Einrichtung, `active` den erprobten Weg, `failed` einen offenen Fehler. Pro Kategorie eindeutige Namen und pro Modul eine eigene Workflowdatei verwenden.

## Einen Workflow erzeugen und prüfen

Im Projektstamm mit Node 24, hier für PR-CI mit `tools/automation/ci-pr.sh`:

```sh
node tools/setup/automation.mjs generate pr.yml
node tools/setup/automation.mjs check pr.yml
actionlint .github/workflows/pr.yml
```

`generate` schreibt ausschließlich die ausgewählte fehlende Datei in `.github/workflows/`. `check` vergleicht sie lokal mit der [Vorlage](../../tools/setup/templates) und prüft das Vorhandensein des Projektskripts. Beide lehnen Abweichungen ab. Bei Änderungen zuerst den Diff in einem getrennten Checkout prüfen, eigene Anpassungen erhalten und die Zusammenführung bewusst vornehmen. Das Werkzeug führt weder Projektskripte noch Workflows aus. Die Skripte und ihre Abhängigkeiten separat prüfen; sie bestimmen die Wirkung.

**Der Workflow gilt auf GitHub ab Übernahme der YAML-Datei.** Der Konfigurationsstatus allein schaltet ihn weder an noch aus. Vor dem Push erforderliche Schutzregeln, Umgebungen und Freigaben einrichten. Zum Abschalten auch den Workflow deaktivieren oder im geprüften PR entfernen. Das Werkzeug ändert keine Branches, Regeln, Secrets oder GitHub-Einstellungen. Für `manual` muss der Workflow auf dem Standardbranch vorhanden sein. In Actions den vereinbarten Branch auswählen.

Nach einem autorisierten Lauf mit der Projekt-App im richtigen Checkout:

```sh
node tools/setup/automation.mjs status pr.yml "$(git rev-parse HEAD)"
```

`status` liest per `gh api` (Actions: read) den jüngsten Lauf für Datei, Ereignis, SHA und Branch. Bei mehreren PRs mit derselben Head-SHA die PR-Nummer als letztes Argument ergänzen, etwa `status pr.yml "$(git rev-parse HEAD)" 42`. Bei fehlender oder mehrdeutiger Zuordnung, mehr als 100 Treffern, laufendem oder fehlgeschlagenem Lauf endet die Prüfung mit Fehlerstatus. Der Abgleich funktioniert auch für eigene Workflowdateien im unterstützten Bereich. Er belegt nur den Lauf. Buildkennung, Testerzugriff und die bereitgestellte Revision separat am Ziel prüfen.

## Laufstatus für Ralph

Die [Beobachtung](../../tools/ralph/automation.mjs) liest nur aktive Workflows für `dev`. Bei PRs zählt die CI für genau diese Nummer, Basis und Head-SHA. Für die integrierte SHA zählen Push-CI und optionale Push-Testziele. Manuelle Schritte, andere Branches und aufgeschobene Module bleiben außen vor. Keine Abfrage startet einen Lauf.

`success` steht für einen erfolgreichen Abschluss, `pending` für einen wartenden oder laufenden Job und `failed` auch für abgebrochene oder übersprungene Läufe. `unknown` bedeutet, dass ein eindeutiger Nachweis fehlt, etwa bei einer unvollständigen Antwort oder einem Zugriffsfehler. Bei Pflicht-CI nur `success` für die geprüfte Revision als Erfolg werten. Optionale Fehler im Hauptchat melden. Nach einem neuen Push den Status für die neue SHA lesen.

## Runner in GitHub zuordnen

- **CI:** `pull_request` prüft den Merge-Stand gegen den gewählten Basisbranch, `push` den Branchstand. Beide verwenden GitHub-gehostetes Ubuntu, `contents: read`, keine gespeicherten Checkout-Zugangsdaten und keine Secrets. `tools/automation/ci-<name>.sh` installiert die festgelegten Abhängigkeiten und führt die Projektprüfungen aus. Für PRs keine privilegierten Runner oder `pull_request_target` einsetzen.
- **Testbuild:** Auf einem isolierten macOS-Runner das Label `REPO-mobile-BRANCH` setzen (Repositoryname ohne Inhaber). Environment `build-<name>-<branch>` einrichten. `tools/automation/builds-<name>.sh` erhält ein leeres Zielverzeichnis und muss bei fehlenden erwarteten Artefakten scheitern. Keine Store-Zugänge. Kandidaten bleiben auf diesem Runner getrennt nach Repository-ID, Branch, SHA, Lauf-ID und Versuch erhalten. Auf `main` erlaubt der Generator nur CI und manuelle Testbuilds.
- **Beta:** Den Testtrack und die Testgruppe separat freigeben. Auf demselben Mac den manuellen Workflow mit `build_id`, `attempt` des geprüften Builds und `approved_sha` starten. Nur `dev` oder `staging`, jeweils am geprüften Stand. Environment `beta-<name>-<branch>` mit verpflichtender Freigabe und ggf. `BETA_TOKEN` ausschließlich für den Testtrack einrichten. `tools/automation/releases-<name>.sh` erhält den Kandidatenpfad, prüft Signatur, Inhalt, Buildherkunft und Ziel-ID, verhindert Doppeluploads und prüft den Testerzugang. Vor einem neuen Dispatch den Anbieterstatus abgleichen. Öffentlicher Release und Produktion brauchen eigene Verfahren und ausdrückliche Freigaben.
- **Testbackend oder Staging:** Nur für vorhandene Compose-Projekte den vorgesehenen Linux-Runner mit `REPO-compose-BRANCH` verwenden. Je Ziel einen eigenen sauberen, dauerhaften Checkout mit direktem HTTPS-`origin`, getrennten Ports, Volumes und Testdaten vorsehen. Im Environment `test-<name>-<branch>` die Variablen `DEPLOY_CHECKOUT` (absolut), `DEPLOY_PROJECT` (eindeutig) und `DEPLOY_COMPOSE_FILE` (relativ) setzen. Der Workflow prüft Branch und Revision, integriert per Fast-Forward und führt `docker compose config --quiet` und `up -d --build --wait` aus. Healthchecks, Migrationen, Datensicherung und Rückweg vorab projektspezifisch prüfen. Bestehende Schutzmaßnahmen erhalten. Ohne geeigneten Compose-Weg den vorhandenen Projektablauf verwenden.

Labels dienen der Auswahl. Selbst gehostete Runner vor Zugriff durch fremde Workflows und ungeprüften Code schützen, Docker-Zugriff isolieren und jedes Environment vorab auf den vorgesehenen geschützten Branch begrenzen. Secrets außerhalb von Git halten. `staging` erst nach Wahl des Ausgangsstands, Einrichtung des Branches und `github.staging: true` nutzen. Promotion über geprüfte PRs `dev → staging → main` bleibt separat.

## Beispiel für den privaten Adapter

Nur `active` mit `required: true` auf `dev` in `builds`, `releases` oder `deployments` geht an Ralphs Testadapter. Ohne solche Pflichtziele bleibt die Auslieferung lokal. Bei Pflichtzielen den [privaten Adapter](ralph.md#eigenen-testanbieter-oder-testflight-anbinden) im privaten Projektprofil einrichten, etwa unter `deployment`:

```json
{
  "deployment": {
    "environment": "test",
    "target": "dev-beta",
    "adapter": "/opt/example/test-adapter"
  }
}
```

Wenn die drei `dev`-Testziele oben aktiv und erforderlich werden, erhält der Adapter `targets: ["builds/android", "releases/internal", "deployments/backend"]`. Bei `lookup` den Stand anhand von Repository, SHA und allen Zielen lesen. Die Setup-Prüfung nutzt nur `lookup` mit `purpose: "setup"`. `ensure` muss bestehende Aufträge anhand des Schlüssels wiederaufnehmen und bei ausstehender manueller Freigabe warten. Auch nach Antwortverlust oder Journalverlust keine erneute Veröffentlichung auf Verdacht.

Bei `available` den Auftragsschlüssel, SHA, Ziel, Zielmenge, Beleg, Buildkennung und gemeinsamen Testzugang sowie für jedes Ziel einen eigenen `evidence`-Eintrag derselben SHA liefern. Keine Tokens oder signierten URLs im Journal. Erst nach der [Abschlussprüfung](project-initialization.md#wann-ralph-starten-kann) startet der Nutzer Ralph selbst.
