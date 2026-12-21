---
type: Playbook
title: Projekt interaktiv einrichten
description: Erstgespräch und fortsetzbare Projekt-, Deploy- und Build-Einrichtung im Devcontainer.
tags: [einrichtung, opencode, ralph, deployment]
scope: project
---

# Projekt interaktiv einrichten

Öffne das Repository im VS-Code-Devcontainer. Führe im Terminal vom Projektstamm aus:

```bash
npm run setup
```

Alternativ: `node tools/setup/initialize-project.mjs`.

Der Befehl öffnet den interaktiven OpenCode-Chat mit dem Agenten `project_setup`. Antworte in normaler Sprache. Falls die Modellanmeldung fehlt, öffne OpenCode und nutze `/connect`. Der Starter führt keine Deployments aus, schreibt keine Konfiguration und startet Ralph nicht.

## Was geklärt wird

| Bereich | Was der Agent entscheidet und vorbereitet |
| --- | --- |
| Produkt und Architektur | Nutzerziel, Plattformen, passende Technologien und Ordner; Monorepo und modularer Monolith als Ausgangspunkt für eigene Serverlogik. |
| Entwicklung | Projekt-Wiki, bestehende oder neue Projekt-Compose-Konfiguration, `dev` und die projektbezogene Ralph-App; `staging` und `main` nur jetzt einrichten, wenn du den Release-Weg schon brauchst. |
| Deploy | Pro Umgebung nur auf Wunsch: Compose, getrennte Runner-Ziele und ein lesender Deploy-Key. Deepthought ist ein Beispiel. |
| Mobile Builds | Lokal auf dem Mac mini oder einem passenden Buildhost; pro Plattform und getrennt vom Store-Upload. |
| Store und Freigabe | Wenn die App bereit ist: Signierung, Testkanal und Store-Zugang. Öffentliche Freigabe ist ein eigener, manueller Schritt. |

Für den genauen Betrieb siehe [Infrastruktur](setup-infrastructure.md), für die App und Signal die [Ralph-Ersteinrichtung](erste-einrichtung.md). Ein Webprojekt bekommt keine mobile Store-Konfiguration. Eine App ohne Server erhält keinen Deploy-Backend-Dienst. Ein Projekt mit bestehendem Stack behält ihn, wenn keine Änderung nötig ist.

## Wann Ralph starten kann

Die Einrichtungsrunde übernimmt die Projektvorlage und initialisiert den Stack. Dafür braucht Ralph anschließend kein separates Setup-Epic. Wenn es schon ein solches Epic gibt, gleicht ihr es mit den Nachweisen ab; offen gebliebene Store- oder Release-Schritte werden nicht als erledigt markiert.

Der erste nutzbare Stand ist der `dev`-Feedback-Kreislauf: Grundstand läuft; ein Update auf `dev` ergibt automatisch den gewählten Web-Teststand, lokalen App-Kandidaten oder beides; der genaue Stand lässt sich per Signal melden; Ralph wartet anschließend auf Testfreigabe. Prüfe den Vordergrundstart mit `npm run ralph:run` und zuerst nur `Ralph, Status`. Du gibst erst danach das nächste Produkt-Epic frei. Fehlendes `staging`, fehlende Release-Betriebsstrecke auf `main` und fehlende Store-Konten blockieren das nicht.

## Einrichtung später fortsetzen

Der Agent speichert offene **Einrichtungsschritte** auf Wunsch oder bei noch fehlenden Voraussetzungen in `TODO.md` im Projektstamm. Beispiel:

```markdown
# TODO

## Projekteinrichtung

- [x] Vorlage übernommen; Flutter-Grundstand und Wiki eingerichtet.
- [ ] Staging und Release-Branch: bei Bedarf aus dem geprüften Stand einrichten.
- [ ] Android-Testsignierung: Inhaber richtet den vorgesehenen Upload-Key im Anbieter-Dialog ein; der lokale Build läuft bis dahin ohne Upload.
```

Beim nächsten Aufruf schlägt der Agent den nächsten passenden offenen Punkt vor, statt erneut bei null anzufangen. Eine bestehende `TODO.md` wird nicht als Freigabe gelesen. Zugangsdaten, personenbezogene Daten und private Schlüssel gehören nicht hinein. Produkt-Roadmap und Epics bleiben in GitHub; der Einrichtungsplan hält nur die Schritte für den Projektbetrieb fest.

## Welche Aktionen beim Inhaber bleiben

Der Agent bereitet Dateien, Optionen und genaue Schritte vor. Der Inhaber entscheidet über Branches und Schutzregeln, echte Runner und Deployments, neue Berechtigungen sowie Store- und Veröffentlichungsfreigaben. Der Start des Setups ist keine dieser Freigaben.
