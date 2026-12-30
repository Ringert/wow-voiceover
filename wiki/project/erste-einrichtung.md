---
type: Playbook
title: Ein neues Ralph-Projekt einrichten
description: Eine gemeinsame GitHub-App für Git, OpenCode und Ralph einrichten und den Merge nach dev wählen.
tags: [ralph, github, devcontainer, opencode]
status: draft
scope: project
sources:
  - id: setup
    resource: epic-loop.md
  - id: bootstrap
    resource: ../../tools/ralph/bootstrap-app.mjs
  - id: token-provider
    resource: ../../tools/ralph/github-app-token.mjs
  - id: git
    resource: ../../tools/ralph/git-app-credential.mjs
  - id: cli
    resource: ../../tools/ralph/github-cli.mjs
  - id: merge
    resource: ../../tools/ralph/epic-merge.mjs
  - id: branches
    resource: ../../tools/setup/branches.mjs
  - id: installation
    resource: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-29T21:03:33Z"
---

# Ersteinrichtung für Ralph und OpenCode

Der öffentliche Fork bleibt auf `master` mit den bestehenden Story- und Release-Workflows. `ralph.mode` bleibt `disabled`. Kein `dev` erforderlich. Ändere weder Sichtbarkeit noch Standardbranch oder Lieferziele. Die folgenden Epic-Anweisungen gelten ausschließlich für ein separat freigegebenes privates Ziel mit `main` oder `dev` als Standardbranch.

Starte im Projektterminal des Linux-Dev-Containers **`npm run setup`**. Der [Setup-Chat](project-initialization.md) übernimmt die lokalen Schritte. Du, OpenCode und Ralph verwenden im Container dieselbe Projekt-App. Ein anderer Agent als der Developer prüft die Änderung. GitHub entscheidet anhand der App-Rechte und deiner Branchregeln, ob der Merge möglich ist.

Für diesen Fork prüft `sh .devcontainer/setup-ralph.sh` nur die App und legt kein Epic-Profil an. Für Git und `gh` gelten Abschnitte 2 und 3 und der [GitHub-Workflow](github-workflow.md). Abschnitte 1 und 4 beschreiben das separate private Ziel.

## 1. Repo und Branches

Stelle das private Zielrepo mit `dev` am vereinbarten Ausgangscommit bereit. `main` kann Standardbranch bleiben. Verwende für `origin` und Pushes die HTTPS-Adresse `https://github.com/OWNER/REPO.git`. Der Setup-Chat gleicht vorhandene Branches und offene PRs ab. Auf Arbeitsbranches genügt `git push -u origin HEAD`. Git lädt öffentliche Abhängigkeiten ohne Anmeldung.

### Branchschutz einrichten

Prüfe in GitHub unter **Settings → Rules → Rulesets** oder **Settings → Branches** die wirksamen Regeln und vergleiche sie mit `github` in [project.config.json](../../project.config.json). `requirePullRequest` wählt den GitHub-PR-Zwang für `dev`; `personalApprovals` setzt ihn bei Werten über null voraus. Prüfe den Schutz von `main` und optionalem `staging` getrennt. Die Datei allein ändert keine GitHub-Regeln. Auch ohne technischen PR-Zwang nutzt Ralph immer einen PR und unabhängiges internes Review am aktuellen Head. Kein Bypass.

Die [Prüfung der Branchregeln](../../tools/setup/branches.mjs) verlangt Schutz vor Löschen und Force-Pushes auf `dev`. Bei `protectMain: true` gilt das auch für `main`, bei `staging: true` für `staging`, jeweils mit PR-Pflicht. Prüfe bei klassischen Schutzregeln, ob die App sie lesen darf. Fehlende Einsicht bleibt ein offener Nachweis.

- **`merge: "owner"`:** Du mergst den geprüften PR. Ralph wartet.
- **`merge: "ralph"`:** Ralph sendet den Merge für die geprüfte Commit-ID an GitHub. Die App braucht den regulären Merge-Zugang zu `dev`. Bei Konflikten oder fehlgeschlagenen Pflichtprüfungen geht der PR zur Korrektur zurück. Verlangt GitHub eine formale Freigabe, muss eine dazu berechtigte Person sie dort erteilen. Das Agentenreview bleibt Teil des Entwicklungsprozesses. Die App kann ihren eigenen PR nicht genehmigen.

Alle Aktionen der App erscheinen in GitHub unter derselben Identität. Das [Projektprofil](epic-loop.md#testweg-wählen) bestimmt, ob Ralph den Merge anstößt. GitHub kann die einzelnen Benutzer derselben App nicht unterscheiden. Die Workflows wählen eigene Runner über [Labels je Aufgabe und Branch](setup-infrastructure.md#runner-in-github-zuordnen) aus.

## 2. Eine GitHub-App pro Repo

Verwende die vorhandene Projekt-App. Fehlt sie, erstelle unter **Settings → Developer settings → GitHub Apps → New GitHub App** eine private App (Repo-URL, Webhook aus, **Only on this account**). Installiere sie über **Install App → Only select repositories** im Zielrepo.

| Repository permission                           | Funktion                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| Metadata: Read                                  | GitHub stellt die Repository-Daten bereit.                                     |
| Contents, Issues, Pull requests: Read and write | Git über HTTPS, Tickets, PRs, Review-Antworten und Merge                       |
| Workflows: Read and write                       | Dateien in `.github/workflows/` anlegen, ändern und entfernen                  |
| Actions: Read bzw. Read and write               | Läufe lesen bzw. starten oder wiederholen, soweit im Projekt vorgesehen        |
| Checks und Commit statuses: Read                | Fehlgeschlagene Pflichtprüfungen bei einem blockierten PR zuordnen             |
| Variables: Read                                 | [Klassischer Story-Linker](github-workflow.md) und Prüfung der zugehörigen PRs |

Wähle die Funktionen, die das Projekt braucht. Bei einer Änderung der App-Rechte auch die Installation in GitHub aktualisieren. Ralph nutzt die von GitHub erteilten Rechte. Er benötigt weder Administrationsrechte noch Schreibzugriff auf Commit-Status. Die Berechtigungen einzelner Actions-Jobs gelten für deren eigenes `GITHUB_TOKEN`.

## 3. PEM und lokales Profil

Der Setup-Chat prüft `git check-ignore -v .secrets/ralph-github-app.pem .secrets/ralph-github-app.json` und eine leere Ausgabe von `git ls-files -- .secrets/`. Lege den privaten Schlüssel aus **Private keys** als `.secrets/ralph-github-app.pem` ab. Halte den Schlüssel und Tokens aus Chat, Logs und Git heraus. Verwende für das Verzeichnis Modus 700 und für die Dateien 600 im Besitz des Containerbenutzers. Bei Bedarf ein privates Linux-Volume verwenden.

Trage in `.secrets/ralph-github-app.json` die App-ID, den kleingeschriebenen GitHub-Pfad und die Installations-ID ein. `repositoryId` ist optional.

```json
{
  "appId": 12345,
  "repositories": {
    "owner/repo": { "installationId": 123456 }
  }
}
```

Git, `gh` und Ralph beziehen [kurzlebige Installationstokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation) für dieses Repo. Hinterlege die [Merge-, Feedback- und Testoptionen](epic-loop.md#testweg-wählen) in `project.config.json`. Halte Schlüssel und lokale Adapter getrennt.

## 4. Prüfen und erst danach starten

1. Der Setup-Chat führt `sh .devcontainer/setup-ralph.sh` aus. Im Epic-Modus erzeugt der Bootstrap nach der App-Prüfung das private `app-profile.json` im [Projektverzeichnis](ralph.md#privates-profil), auch ohne `RALPH_STATE_DIR`. Gleiche einen vorhandenen externen Zustand vor der Ersteinrichtung ab. Im klassischen oder deaktivierten Modus bleibt es bei der App-Prüfung.
2. Prüfe `gh auth status --hostname github.com`, `gh api repos/owner/repo --jq .full_name` und `git ls-remote --heads origin refs/heads/dev`. Der Einrichtungs-PR geht nach dem unabhängigen Review an den Inhaber zum Merge.
3. Der Setup-Chat bereitet die [Übergabe](epic-loop.md#start-im-neuen-projekt) am integrierten Stand vor. Starte Ralph anschließend selbst mit `npm run ralph`.

### Bestehendes Projekt umstellen

Prüfe zuerst [laufende Aufträge](epic-loop.md#gespeicherten-lauf-prüfen), offene PRs und lokale Änderungen. Erhalte Journal, Home-Volume, Kopplungen und vereinbarte Testziele. Vor einem Rebuild prüfe die Folgen für [Altprojekte und private Bridge](../standards/signal-integration.md).

Bei externen Testzielen gehört die Kombination aus `deployment.target` und `deployment.adapter` zum gespeicherten Auftrag. Schließe ältere externe Aufträge vor dem Wechsel ab und gleiche bei einem unterbrochenen Lauf die Auftragsnummer beim Anbieter ab. Starte keine zweite Auslieferung für denselben Stand.

Falls GitHub noch `ralph/epic-review` als Pflichtstatus verlangt, muss der Inhaber diese alte Anforderung in den betroffenen Branchregeln entfernen. Die neue Fassung schreibt diesen Status nicht mehr. Die übrigen Checks bleiben bestehen. Stelle vor dem Wechsel sicher, dass nur ein Prozess am Auftrag arbeitet. Nach dem Wechsel genügt die Projekt-App im Dev Container. Prüfe entbehrliche Altzugänge separat, ohne laufende Profile oder private Daten zu überschreiben.
