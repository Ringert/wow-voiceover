---
type: Source Summary
title: OpenCode Mobile und iPhone-Mitteilungen
description: Geprüfte Fassungen der OpenCode-Schnittstellen für Serverzugang, Benachrichtigungen, Fragekarten und Bildanhänge.
tags: [opencode, mobile, ios, plugin]
scope: wiki
status: stable
sources:
  - id: app
    resource: https://github.com/anomalyco/opencode-mobile/tree/24e4a62d8d4616fcc2634742e3e6d5e81e2f5bdd/ios/OpenCode
  - id: service
    resource: https://github.com/anomalyco/opencode/tree/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/push
  - id: delegation
    resource: https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/tool/plugin/subagent.ts
  - id: report
    resource: https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/session/subagent-completion.ts
  - id: history
    resource: https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/session/history.ts
  - id: replies
    resource: ../../tools/communication/iphone/replies.js
  - id: sender
    resource: https://www.npmjs.com/package/opencode-mobile-notifications/v/0.1.2
  - id: pair
    resource: https://opencode.ai/docs/cli/web/
  - id: plugins
    resource: https://opencode.ai/docs/build/plugins/
  - id: rpc
    resource: https://opencode.ai/docs/build/plugins/rpc/
  - id: integration
    resource: ../../tools/test/iphone-opencode.mjs
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-30T04:27:22Z"
---

# OpenCode Mobile und iPhone-Mitteilungen

Die V2-Dokumentation zu [Kopplung](https://opencode.ai/docs/cli/web/), [Plugins](https://opencode.ai/docs/build/plugins/) und [RPC](https://opencode.ai/docs/build/plugins/rpc/) beschreibt Serverzugang, lokale Erweiterungen und Methodenaufrufe (Abruf 30.12.2026). Die gerätespezifischen Einzelheiten stammen aus den unten genannten Fassungen. Die [Anleitung](../project/opencode-mobile.md) trennt Serverzugang, Einstellung pro Sitzung und Empfang.

## iOS und Server

- [OpenCode Mobile iOS 0.587.1](https://github.com/anomalyco/opencode-mobile/tree/24e4a62d8d4616fcc2634742e3e6d5e81e2f5bdd/ios/OpenCode): `Settings/NotificationSettingsView.swift` zeigt die Berechtigung und den Pluginstatus. `Session/SessionSheetView.swift` bietet **Always Notify** für gelistete Sitzungen. `Server/OpenCodeClient+Sessions.swift` setzt oder entfernt dafür `metadata.notification`. `System/Notifications/SessionNotifications.swift` bereitet die Callback-Adresse und Kopplung vor. Die App erkennt `opencode-notify-callback` am Standardstandort des Servers und verwendet `mobile-notifications/pair`. Eine reine Projektinstallation kann dort fehlen.
- `Server/OpenCodeClient+Requests.swift` und `Composer/FormModels.swift` ordnen Antworten der Sitzung, dem Formular und dem Feld zu. `Server/OpenCodeClient+Transcript.swift` verarbeitet Bildanhänge und Werkzeugausgaben. Die Sichtprüfung in der installierten App bleibt erforderlich.
- [OpenCode 2.6.7](https://github.com/anomalyco/opencode/tree/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/push): `watcher.ts` ordnet native Fragen und abgeschlossene Durchläufe zu. `sender.ts` berücksichtigt Pause, Gerät und Sitzung. Der native Aufruf liefert dem Plugin keine Empfangsquittung. Die [Projektintegration](../../.opencode/plugins/ralph/index.js) begrenzt Vorschauen und prüft die Zuständigkeit für Ralph-Fragen.
- Das [Fachwerkzeug](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/tool/plugin/subagent.ts) meldet die Sitzung der gestarteten Fachrolle. Der [Bericht](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/session/subagent-completion.ts) nennt sie als `childID`. Die [Zuordnung](../../tools/communication/iphone/replies.js) verbindet die Fortsetzung mit der Eingabe, die diesen Fachauftrag ausgelöst hat. Der native Dienst hält Abschlussmeldungen zurück, solange eine direkte Fachrolle läuft. Für eine unabhängige Zwischenfrage übernimmt das Projektplugin die Meldung über die native Push-Schnittstelle und unterdrückt eine parallele Standardmeldung.
- Der [Sitzungskontext](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/session/history.ts) beginnt nach einer Kürzung mit der jüngsten abgeschlossenen Zusammenfassung. Die Plugins sichern die offenen Zuordnungen beim Kürzen in ihrem jeweiligen privaten Speicher. Sie verknüpfen die Kennungen von Zusammenfassung, Eingabe und Fachauftrag. Nur die iPhone-Erweiterung übernimmt dabei die geprüfte einmalige Rücksendeadresse. Chattext und Anhänge entfallen. Fehlt die passende Zuordnung, löst der Fachbericht keine Meldung an eine andere Eingabe aus.
- Beide Versandwege prüfen den Abschluss der Zwischenfrage anhand der Ereigniskennung. Trifft der zugeordnete Bericht zum früheren Auftrag vor oder während dieser Prüfung ein, bleibt die Zwischenantwort gültig. Eine weitere Nutzereingabe, ein Abbruch oder eine Archivierung setzt die ausstehende Meldung außer Kraft.

## Sender und Prüfung

Der [Installer](../../tools/communication/iphone/install.mjs) prüft das Archiv [opencode-mobile-notifications 0.1.2](https://www.npmjs.com/package/opencode-mobile-notifications/v/0.1.2) vor dem Entpacken mit SHA-512. Er verwendet `encryption.ts` und `notification.ts` unverändert mit einem [eigenen Ereignisfilter](../../tools/communication/iphone/channel.js). Das offizielle Relay erhält bei gekoppeltem Gerät eine verschlüsselte Vorschau mit Sitzungszuordnung. Bei fehlender Kopplung kann eine leere Nutzlast nur eine allgemeine Mitteilung auslösen. Der Sender verwaltet Kopplungen für 30 Tage und Zuordnungen für Erneuerungen für 90 Tage. `current()` prüft, ob die neue Adresse zum selben Gerät gehört.

Der private Pluginspeicher reserviert vor dem Versand pro Weg und Meldung eine Kennung. Er speichert dafür nur einen Hash und den Status. Bei ausbleibender Antwort des Relays oder fehlendem Beleg bleibt die Reservierung bestehen. Die Gegenstelle bietet hier keine Abfrage, mit der sich ein verlorener Beleg zuverlässig rekonstruieren ließe.

Die [Offline-Probe](../../tools/test/native-opencode.mjs) mit dem geprüften npm-Archiv nutzt den festgelegten OpenCode-Dienst, [simulierte Geräte und Relay](../../tools/test/iphone-opencode.mjs) sowie ein lokales Testmodell ohne Internetzugang. Sie prüft Kopplung, Nutzlast, Bildprobe, Frage, Wiederholung und Verbindungsabbruch. Bei laufender Fachrolle prüft sie eine Zwischenfrage mit anderer Adresse, eine manuelle Kürzung und den Abschluss nach dem verzögerten Bericht. Ein Test der installierten iOS-Version, der Zustellung durch Apple oder der Anzeige auf einem gesperrten Gerät braucht zusätzlich den Mobiltest am iPhone.
