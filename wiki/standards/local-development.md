---
type: "Policy"
title: "Lokale Entwicklung"
description: "Feste Arbeitsbasis, manueller Dienststart und nachvollziehbare Werkzeug- und Datenhaltung."
tags: ["shared", "wow-voiceover"]
status: "stable"
scope: "shared"
sources:
  - id: template
    resource: "https://github.com/Ringert/Codex-Projektvorlage/blob/b001e1b700d75aa0f31f6ced84381ba194b79582/wiki/standards/local-development.md"
  - id: project
    resource: "../project/local-development.md"
  - id: container
    resource: "../../.devcontainer/devcontainer.json"
  - id: penpot
    resource: ../sources/penpot.md
  - id: git-credentials
    resource: ../../tools/ralph/git-app-credential.mjs
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T15:36:50Z"
---

# Lokale Entwicklung

## Feste Containerbasis

Für dieses Projekt gelten die [Python-Umgebung und ihre Startwege](../project/local-development.md). Docker-in-Docker dient Penpot. MySQL bleibt auf dem Host. Der [Imagebau](../../.devcontainer/Dockerfile) installiert die gemeinsame Laufzeit aus [tools/runtime](../../tools/runtime/package.json) unter `/opt/codex-runtime`. Das OpenCode-Feature übernimmt die CLI-Version vom Client. Bei Änderungen Lockdatei aktualisieren und das Image mit erhaltenem Home-Volume neu bauen.

Die Vorlage trennt Arbeitscontainer und Produktdienste. Für dieses bestehende Projekt bleibt der bereits vorhandene Python-Devcontainer die feste Basis. Sein tatsächlicher Aufbau ist in [Projektentwicklung](../project/local-development.md) und der [Containeranleitung](../../.devcontainer/README.md) beschrieben. Die Debian-/Docker-in-Docker-Basis der Vorlage wird nicht als vorhandene Infrastruktur behauptet oder darüberkopiert.

**`.devcontainer/` bleibt während normaler Projektentwicklung unverändert.** Änderungen daran benötigen einen ausdrücklich passenden Einrichtungs-/Pflegeauftrag. Keine Umgehung über alternative Containerdateien, Shellprofile, Editor-Tasks oder Lifecycle-Hooks. VS Code richtet die Editor-Erweiterungen ein. Der Containerstart koppelt kein Konto und startet weder Anwendung, Datenbank noch Generierung. Vorhandene Abhängigkeiten werden im Imagebuild reproduzierbar bereitgestellt.

## Vertrag für das Projektsetup

- Der erste Containerstart muss `npm run setup` auch ohne eingerichtete Projekt-App ermöglichen. Git lädt öffentliche Abhängigkeiten über HTTPS ohne Anmeldung. Fordert GitHub für das Projekt eine Anmeldung an, liefert der [Git-Helfer](../../tools/ralph/git-app-credential.mjs) das kurzlebige App-Token für dieses Repo. Teste beim Übernehmen eines Projekts die vorhandenen Startbefehle mit separatem leerem Home und danach beim Wiederöffnen. Erhalte das Home des Nutzers.

Produktabhängigkeiten gehören in nachvollziehbare Manifeste und das beauftragte Projektsetup. Keine zufällig installierte persönliche Umgebung als Projektvoraussetzung darstellen. Die tatsächlichen Befehle und Grenzen stehen in [Projektentwicklung](../project/local-development.md); ein nicht vorhandener Compose-Dienst wird nicht als nutzbarer Einstieg dokumentiert.

`docker compose up -d` ist ein **manueller** Dienststart. Hier startet die vorhandene Root-Datei `docker-compose.yml` nur MySQL vom Host; TTS bleibt ein separater Dienst. Eine Migration auf ein vollständiges inneres Compose-Netz erfordert eine konkrete Entscheidung zu Laufzeit, Erreichbarkeit und bestehenden Daten. Die bestehende Datei nicht durch eine konkurrierende `compose.yaml` verdecken.

Für neue oder bewusst überarbeitete Entwicklungsdienste gelten die übernommenen Standards:

- `restart: "no"`, keine automatische Anwendung beim Container-/Daemonstart.
- Benannte Projektvolumes für Daten; keine globalen Ressourcennamen oder festen `container_name` ohne belegten Altbestandsbedarf.
- Interne Servicenamen und Ports für Dienstkommunikation. Bereitschaftsprüfungen nur für echte Abhängigkeiten; Tests bleiben eigene Befehle.
- Keine zusätzlichen `ports`, Host-Netzwerke, Host-Docker-Socket-Mounts oder automatisch generierten Host-Overrides.
- Schreibende Werkzeuge müssen brauchbare Dateirechte im Checkout erhalten.
- Datenbestand, Import- und Fehlerverhalten bei einer Änderung ausdrücklich berücksichtigen; keine ungeprüften destruktiven Initialisierungen.

Die vorhandene MySQL-Hostbindung und der Containername sind [dokumentierter Altbestand](../project/local-development.md#dienste-und-konfiguration), keine Empfehlung für neue Dienste. Ein Anwendungsfehler wird an seiner tatsächlichen Konfigurations-/Codegrenze behoben, nicht durch einen versteckten Containerstart-Hook.

## Zusätzliche Werkzeuge und Codex

Für das [Epic-Refinement mit Penpot](penpot.md) startet `penpot_open` ein separates Compose-Projekt im inneren Docker-Daemon. Der integrierte Editor läuft mit Chromium im internen Netz. Weder der Containerstart noch die Root-Compose-Datei starten diese Dienste. `penpot_close` beendet sie und erhält die Volumes. Die Git-Übergabe erfolgt über `mockups/`.

Werkzeuge dürfen im laufenden Container bei konkretem Bedarf manuell installiert werden. Erforderliche Prüfwerkzeuge und ihre Versionen werden im Änderungsnachweis benannt. Ein Rebuild kann manuell installierte Systempakete entfernen; daraus entsteht kein Auftrag zur heimlichen Änderung der Containerbasis. Sprachabhängigkeiten bleiben im Projektmanifest beziehungsweise in einer ausdrücklich vorgesehenen Werkzeugumgebung.

Für die GitHub-Anmeldung nutzen Git und die GitHub CLI die [Projekt-App über HTTPS](../project/erste-einrichtung.md). `GH_CONFIG_DIR` zeigt auf ein leeres Verzeichnis im Image. Die [Projektkonfiguration](../../.codex/config.toml) und [Agentenrollen](../../.codex/agents/) benötigen eine passende Codex-Laufzeit. Prüfe ihre Erkennung nach dem Rebuild. Der [GitHub-Leitfaden](../project/github-workflow.md) nennt die Aktivierung und Prüfgrenzen.

Zusätzliche Skills folgen [skills.md](skills.md): konkrete Fähigkeitslücke, geprüfte Quelle, vollständige Installation und tatsächliche Erkennung. Projektlokale Skills, ignorierter Prüfstatus und Suchpfad-Verweise bleiben getrennt. Ohne Lücke keine Skillinstallation auf Vorrat. Signal ist nach [signal-integration.md](signal-integration.md) hier nicht eingerichtet.

## Ports und Hostzugriff

Nur Login-Port **1455** ist fest in VS Code weitergeleitet. Automatische Porterkennung und Wiederherstellung bleiben deaktiviert. Manuelle Hoststarts und gewünschte temporäre Weiterleitungen erfolgen bewusst; Agenten erzeugen keine zusätzliche dauerhafte Portkonfiguration. Host- und Container-`localhost` bezeichnen unterschiedliche Netzwerkräume.

## Persistenter Zustand

Quelltext ist der eingebundene Checkout. Das bestehende projektspezifische Home-Volume enthält Codex- und VS-Code-Zustand; Datenbankdateien liegen im benannten Compose-Volume. Mountpfad und Volumename sind vor einer Migration zu prüfen. Unter Windows kann schon die Schreibweise des Laufwerksbuchstabens zu einem zweiten Container mit eigenem Home-Volume führen.

Persistenz ist kein Backup. Vor gezielten Datenmigrationen passende zusammengehörige Daten außerhalb des Repositorys sichern. Keine privaten Home-Dateien übernehmen und keinen vorhandenen Benutzerzustand überschreiben. `docker compose down -v`, Volume-Löschung und Pruning sind keine normalen Start- oder Diagnosebefehle.

## Nachweise und Diagnose

Konfiguration, erfolgreicher Imagebuild, tatsächlicher Dienststart, sichtbare Editorfunktion, persönlicher Login und Produktprüfung sind unterschiedliche Nachweise. Benenne ausgeführte Befehle und Ergebnisse sowie konkrete offene Grenzen. Nutze Dienstlogs, tatsächliche Mounts und Netzwerkadressen zur Diagnose. Kein Bereitschaftstest darf einen Datenbankimport oder eine vollständige Audiogenerierung verstecken.
