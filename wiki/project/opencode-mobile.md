---
type: Playbook
title: OpenCode Mobile einrichten und prüfen
description: Den Projektchat auf dem iPhone öffnen, Mitteilungen aktivieren und am gesperrten Gerät eine Frage mit Bildprobe testen.
tags: [opencode, mobile, ralph, setup]
scope: project
status: stable
sources:
  - id: setup
    resource: ../../tools/setup/mobile.mjs
  - id: test
    resource: ../../tools/communication/iphone/probe.js
  - id: channel
    resource: ../../tools/communication/iphone/channel.js
  - id: plugin
    resource: ../../.opencode/plugins/ralph/index.js
  - id: platform
    resource: ../sources/opencode-mobile.md
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-30T04:56:43Z"
---

# OpenCode Mobile einrichten und prüfen

Der öffentliche Fork verwendet die Probe im Setup und Mitteilungen in selbst geöffneten OpenCode-Hauptchats. Ralph bleibt deaktiviert. `ralph: none` ist hier der vorgesehene Zustand.

Öffne in der App den Projektserver, den du auch am Rechner benutzt. Nutze eine [bestehende Kopplung](../../README.md#windows-und-handy-verbinden) weiter. Rechner, Projektcontainer und OpenCode-Dienst müssen laufen. Die App kann denselben Chat öffnen, auch wenn Mitteilungen ausgeschaltet sind.

Sag im [Setup](project-initialization.md) „Richte die iPhone-Mitteilungen ein und bereite den Mobiltest vor“. Der Test hat einen eigenen Chat. Er startet keinen Ralph-Lauf, erteilt keine Freigabe und ändert keinen Produktauftrag.

## Einmal im Projektcontainer

1. `npm run setup:check -- mobile` liest den Stand beim gemeinsamen Dienst. Es entstehen keine Frage und kein neuer Chat. `iphonePlugin` bezeichnet den Standardstandort der App, `project` den Projektordner. `setup` und `ralph` zeigen die Wege der zugeordneten Chats.
2. Fehlt die Erweiterung, führt das Setup bei gewünschtem iPhone-Zugang `npm run setup:check -- mobile install` aus. Die [Installation](../../tools/communication/iphone/install.mjs) prüft das npm-Archiv und ergänzt die Erweiterung im privaten Home-Volume dieses Projektcontainers. Eine identische Installation bleibt erhalten. Bei `conflict` zuerst die bestehende Konfiguration klären. Keine zweite Erweiterung über die App installieren.
3. Sobald `iphonePlugin` und `project` auf `ready` stehen, legt `npm run setup:check -- mobile prepare` den Chat **OpenCode · Mobiltest** an oder findet ihn wieder. Dabei geht keine Mitteilung raus.

## Am gesperrten iPhone testen

1. Öffne in der App **Settings → Notifications**. Erlaube **Allow Notifications** und prüfe unter **Notify Plugin** den Eintrag **Installed**. Nach der Installation hilft **Check Again**. Erlaube in iOS Mitteilungen auf dem Sperrbildschirm und prüfe, ob ein Fokus die Anzeige verzögert.
2. Öffne **OpenCode · Mobiltest** auf dem Projektserver. Tippe oben auf den Chatnamen oder wähle **Session Info** und schalte **Always Notify** ein. Die Einstellung gilt nur für diese Sitzung. Prüfe mit `npm run setup:check -- mobile`, ob `testRoute` jetzt `callback` oder `native` meldet.
3. Sperre das iPhone. Lass jetzt vom Rechner aus `npm run setup:check -- mobile test` ausführen. Tippe auf die Mitteilung. Prüfe, ob genau der Testchat mit der offenen Frage erscheint. Musstest du ihn selbst suchen, wähle **Nein, manuell geöffnet**.
4. Wähle **Ja, Bildprobe starten** für einen automatischen Modellaufruf ohne Werkzeuge. Prüfe, ob du den blauen, gelben und grünen Farbstreifen und genau eine Antwort „Mobiltest fortgesetzt.“ siehst. **Ja, ohne Bildprobe** beendet den Test ohne Modellaufruf.
5. Lies das Ergebnis mit `npm run setup:check -- mobile`. Bei direktem Sprung und erfolgreichem Modelllauf stehen dort `testCard: answered` und `testImage: succeeded`. Ob Bild und Antwort lesbar sind, prüfst du am Gerät. Die Bildprobe verwendet einen Chat-Anhang. Prüfe [Penpot-Vorschauen](../standards/grunddesign.md) zusätzlich beim nächsten Entwurf im jeweiligen Hauptchat.

Nach dem Test kannst du **Always Notify** im Testchat ausschalten. Aktiviere es im gewünschten Setup-Chat oder einem selbst eröffneten Hauptchat. Eine einzelne Anfrage vom Handy gilt nur für die zugehörige Antwort. Für jeden weiteren Projektserver prüfst du die Einrichtung separat.

## Status und Fehler

| Anzeige                                                  | Nächster Schritt                                                                                                                                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pushDevices: 0`                                         | Der Zähler umfasst nur native Geräte. Ein iPhone mit `callback` kann dennoch Mitteilungen erhalten.                                                                                                                   |
| `none`, `off`                                            | Der zugeordnete Chat fehlt oder **Always Notify** ist dort aus. Prüfe den Projektserver und die Sitzung.                                                                                                              |
| `missing`, `unknown`, `unassigned`, `conflict`           | Dienst, Plugin-Quelle und Chatzuordnung im Setup prüfen. Keine Kopplung löschen und keinen neuen Ralph-Lauf anlegen.                                                                                                  |
| `muted`, `pushPaused: true`                              | Globale Pause, Gerätepause und Sitzungseinstellung prüfen. Eine native iOS-Registrierung hat mit ihren Stummschaltungen Vorrang.                                                                                      |
| `testAlert: accepted`, `native`                          | Das Relay hat die verschlüsselte Nachricht angenommen oder die native Zustellung ist zuständig. Für den Empfang zählt die Beobachtung am Gerät.                                                                       |
| `generic`, `expired`                                     | Bei `generic` fehlt die verschlüsselte Vorschau mit Chatzuordnung. Bei `expired` ist die Adresse abgelaufen. Öffne die App, prüfe **Notify Plugin** und erneuere **Always Notify** im selben Chat.                    |
| `failed`, `pending`                                      | Bei fehlgeschlagener Übergabe denselben Test mit `mobile test` erneut anstoßen. Eine schon versandte offene Karte bleibt erhalten. Zum erneuten Sperrbildschirmtest zuerst die alte Frage beantworten oder abbrechen. |
| `testAlert: uncertain`                                   | Die Mitteilung könnte bereits unterwegs sein. Sieh im Testchat nach. Dieselbe Mitteilung bleibt gegen Doppelversand gesperrt. Beantworte die Frage oder brich sie ab, bevor du mit `mobile repeat` erneut testest.    |
| `testCard: unclear`, `cancelled`, `uncertain`            | Der direkte Sprung blieb offen, die Frage wurde abgebrochen oder ihre Historie fehlt. `npm run setup:check -- mobile repeat` beginnt auf Wunsch eine neue Runde.                                                      |
| `testImage: requested`, `queued`, `blocked`, `uncertain` | Ergebnis erneut lesen. Bei verlorener Übergabe kann `mobile test` den gewählten Bildschritt mit derselben Nachrichten-ID nachholen. Bei einer Sperre zuerst den Testchat prüfen.                                      |

`npm run setup:check -- mobile test` wiederholt keine abgeschlossene Runde. Eine ausbleibende Mitteilung, ein leerer Gerätezähler oder eine offene Bildprobe ändern die lokale Entwicklungsbereitschaft nicht. Lass vorhandene [Signal-Zugänge](../standards/signal-integration.md) bis zur geprüften Umstellung erhalten.

## Welche Mitteilungen kommen an?

Nur in einem separat freigegebenen privaten Ziel mit aktiviertem Ralph gilt: Mit `communication.notifications` in [project.config.json](../../project.config.json) wählst du Ralph-Meldungen: `start`, `work`, `pr`, `merge`, `decision`, `test`, `complete`, `blocked`, `idle` und `automation`. `[]` schaltet diese Meldungen ab. `reminderMinutes: 0` beendet die Erinnerungen. Fragen und Testanleitungen bleiben im Chat zugänglich.

Antworten auf eigene Eingaben folgen den OpenCode-Einstellungen. Wartet der Hauptchat auf Fachberichte, kommt die Erfolgsmeldung erst nach seiner abschließenden Antwort. Stellst du zwischendurch eine unabhängige Frage, erhältst du für die Antwort darauf eine eigene Meldung. Die spätere Antwort zum ersten Auftrag bleibt seiner ursprünglichen Eingabe zugeordnet. Interne Ralph-Aufträge und Fachrollen erzeugen keine eigenen Abschlussmeldungen.

Bei einer eindeutigen Ablehnung wiederholt Ralph nur die fehlgeschlagene Übergabe. Wenn die Verbindung nach dem Absenden abreißt oder der Versandbeleg fehlt, bleibt der Ausgang ungewiss. Prüfe dann den Hauptchat. Die nächste reguläre Erinnerung für eine weiterhin offene Frage oder einen ausstehenden Merge hat eine eigene Kennung.

Die Erweiterung verwendet für ihre Pushs feste Texte. Bilder, Frageinhalte, Testlinks und Antworten liest du im Chat. Halte Kopplungslinks, QR-Codes, Geräteadressen und den privaten Pluginspeicher aus Git und Protokollen heraus. [Schnittstellen und Nachweisgrenzen](../sources/opencode-mobile.md)
