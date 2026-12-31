# Wesentliche Wissensänderungen

## 2026-12-31

- [Ralph im Epic-Modus](project/epic-loop.md#gespeicherten-lauf-prüfen): Nach einem ohne Merge geschlossenen PR beginnt eine [Neuimplementierung auf einem frischen Branch](../tools/ralph/README.md#pr-ohne-merge-geschlossen). Soll das ganze Ticket entfallen, nimmt Ralph es aus der Auswahl. Im öffentlichen Fork auf `master` bleibt Ralph deaktiviert.

## 2026-12-30

- [Vorlage 4.0, PR #55](https://github.com/Ringert/Codex-Projektvorlage/pull/55), [Stand `fb0de5a61733`](https://github.com/Ringert/Codex-Projektvorlage/tree/fb0de5a617334a7ac50f9fc0db0780d2c3daa671): Die gemeinsamen Vorlagentests und ihre Hilfsdateien entfallen ersatzlos. Die [Geräteprüfung für OpenCode Mobile](project/opencode-mobile.md#am-gesperrten-iphone-testen) bleibt verfügbar.

- [Vorlage 4.0, PR #54](https://github.com/Ringert/Codex-Projektvorlage/pull/54), [Stand `25f1d27f7faf`](https://github.com/Ringert/Codex-Projektvorlage/tree/25f1d27f7fafa893a72b6195b2f828557588af07): [OpenCode Mobile](project/opencode-mobile.md) mit iPhone-Mitteilungen pro Chat und eigener Frage- und Bildprobe. [Schnittstellen und Grenzen](sources/opencode-mobile.md)

## 2026-12-29

- [Vorlage 4.0, PR #53](https://github.com/Ringert/Codex-Projektvorlage/pull/53), [Stand `6fab14f6580b`](https://github.com/Ringert/Codex-Projektvorlage/tree/6fab14f6580b784c7c507c71d788bb1ba456e162): Die damaligen Profiltests verwendeten eigene temporäre Verzeichnisse für Home, Projekt und Journal.
- [Vorlage 4.0, Stand `b21ee5b462af`](https://github.com/Ringert/Codex-Projektvorlage/tree/b21ee5b462afc9f0ec6bd371e94e9ee68da6dde8): Die [gemeinsamen Werkzeuge](sources/repository-baseline.md) prüfen die Zuordnung von Chat, Projektprofil und PR. Der öffentliche Fork bleibt auf `master` mit [deaktiviertem Ralph](../project.config.json).
- [Klassische Arbeitsordner](project/ralph.md#klassischer-arbeitsordner) übernehmen die OpenCode-Einstellungen aus dem Ursprungsprojekt. Der gewählte [Betriebsmodus](../project.config.json) bleibt erhalten.
- [Vorlage 4.0](sources/repository-baseline.md): Das [Setup](project/project-initialization.md) ändert Einstellungen im selben Dialog. Der OpenCode-Hauptchat übernimmt Bildwahl und Rückfragen. Der öffentliche Fork bleibt auf `master` ohne Ralph-Aktivierung.

## 2026-12-27

- Die [Story-Prüfung](project/github-workflow.md#übernommene-automatisierung) ordnet nur Story-PRs zum Standardbranch zu. Die Werkzeugpflege kann ohne Story-Ticket integriert werden.
- Die [Projekt-App](project/erste-einrichtung.md) dient Git, `gh`, OpenCode und Ralph als gemeinsamer Zugang. Im [Epic-Modus](project/epic-loop.md#steuerung-und-freigaben) prüft ein unabhängiger Agent den aktuellen Head, GitHub setzt die Branchregeln durch. Die [Rollen](project/opencode.md#technische-grenzen) koordinieren ihre Aufträge selbst. Die inaktiven Vorlagen wählen [Runner über Labels](project/setup-infrastructure.md#runner-in-github-zuordnen) aus. Die Aktivierung im öffentlichen Fork bleibt gesperrt.
- Die [Ralph-Werkzeuge](project/epic-loop.md#feedback-und-freigabe-in-opencode) unterstützen freie Rückmeldungen zum aktuellen Teststand. Die Aktivierung bleibt gesperrt.
- Das [Projektsetup](project/project-initialization.md) aus der [Vorlage `1d7a588`](https://github.com/Ringert/Codex-Projektvorlage/tree/1d7a58835bb6260f1e2eb9af41737ac8e2aa37b6) prüft beim Einstieg den vorhandenen Stand, sichert jeden offenen Schritt lokal und verbindet die [Bildwahl](standards/grunddesign.md) mit Penpot, Projektzugängen, Schutzregeln und den gewählten Testwegen. Die Übergabe startet Ralph nicht. Der [Epic-Abschluss](project/epic-loop.md#steuerung-und-freigaben) prüft erneut die Abhängigkeiten. Klassische Läufe behalten ihren Arbeitsstand auch beim Chatwechsel während einer Rückfrage. Die damalige Aufteilung der Zugänge wurde [abgelöst](project/erste-einrichtung.md#bestehendes-projekt-umstellen).

## 2026-12-26

- [Epic-Refinement](standards/development-process.md#epic-refinement-mit-oberfläche) mit [lokalem Penpot](standards/penpot.md): Für neue oder geänderte Ansichten liegen die gemeinsame App-Datei und die PNG-Galerie unter `mockups/`. Epic und Storys verweisen auf die geprüfte Fassung.

## 2026-12-25

- Product Owner, UX Designer, UI Designer und Software Developer verwenden für neue Sitzungen [Persistent](project/opencode.md#persistent) mit GPT-6.3 Astra.

## 2026-12-23

- [OpenCode](project/opencode.md) verwendet zehn Rollen mit gemeinsamem Werkzeugzugriff. [UX](standards/ux-designer.md) klärt Bedienung und Texte. [UI](standards/ui-designer.md) gestaltet neue oder visuell geänderte Ansichten. Das [unabhängige Design Review](standards/design-reviewer.md) prüft Entwurf und Umsetzung. Codex behält seine serielle Rollenfolge.

## 2026-12-12

- [OpenCode und Codex](project/opencode.md) verwenden die aktualisierten Rollen mit GPT-6.3 Astra und Fast Mode. Die zusätzlichen OpenCode-Rollen arbeiten innerhalb einer Story.

## 2026-09-20

- [Lokale WAV-Referenzen](project/user-manual.md#lokale-referenzstimmen-verwalten): NPC-Zuordnungen verwenden vollständige WAV-Pfade. Synthese sendet die Datei direkt als Multipart ohne Voice-ID; Generatoren, Stimmenwechsel und Regenerierung verwenden denselben Pfadvertrag. Die bisherigen Zuordnungen bleiben erhalten, Dateien sind noch bereitzustellen.

- [HTTP-Vertrag präzisiert](project/architecture.md): Explizite Syntheseparameter wiederhergestellt, Sprachcode `de` und Download über `file_id` gemäß Dienstanleitung. Für Payloadänderungen sind `/user-manual.md` und `/openapi.json` des konfigurierten Dienstes die aktuellen Referenzen.

- [Ausschließlicher Webservicebetrieb](project/architecture.md): Lokale Modellkonfiguration, alternativer Anbieterclient und Modelllaufzeit im Containerbuild entfernt. Syntheseparameter werden im Client-Payload an den Webservice übergeben; [Containeraufbau und Rebuild](project/local-development.md) sowie [Bedienung](project/user-manual.md) angepasst.

- [TTS-Konfiguration](project/user-manual.md#tts-adresse-einstellen): Protokoll, Host und Port werden für Synthese und Download gemeinsam aus `.env` beziehungsweise Umgebungsvariablen gelesen; [Architektur](project/architecture.md) und [Entwicklungsanleitung](project/local-development.md) nachgeführt.

- [Codex-Projektvorlage übernommen](sources/repository-baseline.md): Rollen, Standards, OKF-Wiki und Story-/PR-Konzept an das bestehende Python-/Lua-Projekt angepasst.
- [Projektbestand aufgenommen](sources/wow-voiceover-codebase.md): Architektur, Datenvertrag, Entwicklungsumgebung, Benutzerhandbuch, Auslieferung und Schutzgrenzen anhand des Codes dokumentiert.
- Widersprüche der älteren Anleitung geklärt: globale CLI-Optionen, Lookup-Erzeugung ohne Synthese, feste MySQL-/TTS-Konfiguration und begrenzte Locale-/Clientnachweise. Siehe [Projektentwicklung](project/local-development.md) und [Fachmodell](project/domain-model.md).
