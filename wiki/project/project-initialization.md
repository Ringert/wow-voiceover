---
type: Playbook
title: Projekt interaktiv einrichten
description: Erstgespräch und fortsetzbare Projekt-, Deploy- und Build-Einrichtung im Devcontainer.
tags: [einrichtung, opencode, ralph, deployment]
status: stable
scope: project
sources:
  - id: starter
    resource: ../../tools/setup/initialize-project.mjs
  - id: agent
    resource: ../../.opencode/agents/project_setup.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-26T15:35:32Z"
---

# Projekt interaktiv einrichten

Öffne das Repository im VS-Code-Devcontainer. Führe im Terminal vom Projektstamm aus:

```bash
npm run setup
```

Alternativ: `node tools/setup/initialize-project.mjs`.

Der [Starter](../../tools/setup/initialize-project.mjs) öffnet den interaktiven OpenCode-Chat mit dem Agenten [`project_setup`](../../.opencode/agents/project_setup.md). Beim ersten Start und beim Fortsetzen gibt er GPT-6.3 Astra mit `max` vor. Falls der Zugang fehlt, öffne `opencode` im Devcontainer, verbinde OpenAI über `/connect` und prüfe unter `/models`, ob GPT-6.3 Astra verfügbar ist. Starte dann `npm run setup` erneut.

Antworte im Chat in normaler Sprache. Der Starter führt keine Deployments aus, schreibt keine Konfiguration und startet Ralph nicht.

## Was geklärt wird

| Bereich                 | Was der Agent entscheidet und vorbereitet                                                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Produkt und Architektur | Nutzerziel, Plattformen, passende Technologien und Ordner; Monorepo und modularer Monolith als Ausgangspunkt für eigene Serverlogik.                                                          |
| Entwicklung             | Projekt-Wiki, bestehende oder neue Projekt-Compose-Konfiguration, `dev` und die projektbezogene Ralph-App; `staging` und `main` nur jetzt einrichten, wenn du den Release-Weg schon brauchst. |
| Deploy                  | Pro Umgebung nur auf Wunsch: Compose, getrennte Runner-Ziele und ein lesender Deploy-Key. Deepthought ist ein Beispiel.                                                                       |
| Mobile Builds           | Lokal auf dem Mac mini oder einem passenden Buildhost; pro Plattform und getrennt vom Store-Upload.                                                                                           |
| Store und Freigabe      | Wenn die App bereit ist: Signierung, Testkanal und Store-Zugang. Öffentliche Freigabe ist ein eigener, manueller Schritt.                                                                     |

Für den genauen Betrieb siehe [Infrastruktur](setup-infrastructure.md), für GitHub-App und Signal die Schritte unten. Ein Webprojekt bekommt keine mobile Store-Konfiguration. Eine App ohne Server erhält keinen Deploy-Backend-Dienst. Ein Projekt mit bestehendem Stack behält ihn, wenn keine Änderung nötig ist.

## GitHub-App, Devcontainer und Signal gehören dazu

- Der Dialog prüft die vorhandene Projekt-App oder führt dich beim Anlegen und Installieren einer privaten GitHub-App für genau dieses Repo. Er klärt die minimalen Rechte, die lokale PEM-Ablage in `.secrets/`, das erzeugte Ralph-Profil und den lesenden Zugriffstest. Er nutzt nicht deinen persönlichen Token als Ersatz. Du genehmigst die Installation und neue Rechte in GitHub.
- Er übernimmt vorhandene Einstellungen oder hilft bei der Einrichtung des Projektcontainers, der Signal-Kopplung und des gewählten Deploy- oder Build-Runners. Projekt-App, Deploy-Key und Store-Zugang sind getrennte Identitäten. Secrets und QR-Codes bleiben in den vorgesehenen Dialogen oder lokalen Dateien, nicht in Chat, Wiki oder `.local/tools/setup/TODO.md`.
- Wenn der Dialog bei einem späteren Aufruf keine fertige Einrichtung vorfindet, holt er keine Freigaben aus `.local/tools/setup/TODO.md`. Er zeigt den nächsten offenen Handgriff und prüft das Ergebnis mit dir.

## Wann Ralph starten kann

Die Einrichtungsrunde übernimmt die Projektvorlage und initialisiert den Stack. Dafür braucht Ralph anschließend kein separates Setup-Epic. Wenn es schon ein solches Epic gibt, gleicht ihr es mit den Nachweisen ab; offen gebliebene Store- oder Release-Schritte werden nicht als erledigt markiert.

Der erste nutzbare Stand ist der `dev`-Feedback-Kreislauf: Grundstand läuft; ein Update auf `dev` ergibt automatisch den gewählten Web-Teststand, lokalen App-Kandidaten oder beides; der genaue Stand lässt sich per Signal melden; Ralph wartet anschließend auf Testfreigabe. Prüfe den Vordergrundstart mit `npm run ralph:run` und zuerst nur `Ralph, Status`. Du gibst erst danach das nächste Produkt-Epic frei. Fehlendes `staging`, fehlende Release-Betriebsstrecke auf `main` und fehlende Store-Konten blockieren das nicht.

## Einrichtung später fortsetzen

Der Agent speichert offene **Einrichtungsschritte** auf Wunsch oder bei noch fehlenden Voraussetzungen in `.local/tools/setup/TODO.md` (gitignoriert). Eine `TODO.md` im Projektstamm bleibt unverändert. Beispiel:

```markdown
# TODO

## Projekteinrichtung

- [x] Vorlage übernommen; Flutter-Grundstand und Wiki eingerichtet.
- [ ] Staging und Release-Branch: bei Bedarf aus dem geprüften Stand einrichten.
- [ ] Android-Testsignierung: Inhaber richtet den vorgesehenen Upload-Key im Anbieter-Dialog ein; der lokale Build läuft bis dahin ohne Upload.
```

Beim nächsten Aufruf schlägt der Agent den nächsten passenden offenen Punkt vor, statt erneut bei null anzufangen. Eine bestehende `.local/tools/setup/TODO.md` wird nicht als Freigabe gelesen. Zugangsdaten, personenbezogene Daten und private Schlüssel gehören nicht hinein. Produkt-Roadmap und Epics bleiben in GitHub; der Einrichtungsplan hält nur die Schritte für den Projektbetrieb fest.

## Welche Aktionen beim Inhaber bleiben

Der Agent bereitet Dateien, Optionen und genaue Schritte vor. Der Inhaber entscheidet über Branches und Schutzregeln, echte Runner und Deployments, neue Berechtigungen sowie Store- und Veröffentlichungsfreigaben. Der Start des Setups ist keine dieser Freigaben.
