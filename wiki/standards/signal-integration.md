---
type: Policy
title: Optionale Signal-Anbindung
description: Optionale Kopplung, Werkzeug- und Zustandsverträge, mobiler Eingang und Chat-Fallback.
tags:
  - shared
  - signal-integration
status: stable
scope: shared
sources:
  - id: original
    resource: https://github.com/Ringert/Codex-Projektvorlage/blob/c183c5095191ea9cb2baa38af8a4c5fddd05ecec/documentation/standards/signal-integration.md
    title: "Vorlage vor der Wiki-Migration: standards/signal-integration.md"
  - id: runtime-adapter
    resource: ../../tools/signal-bridge/src/runtime.mjs
  - id: message-store
    resource: ../../tools/signal-bridge/src/store.mjs
  - id: epic-feedback
    resource: ../../tools/ralph/signal-lifecycle.mjs
  - id: tool-contract
    resource: ../../tools/signal-bridge/src/mcp.mjs
  - id: screenshots
    resource: ../../tools/signal-bridge/src/screenshots.mjs
  - id: container
    resource: ../../.devcontainer/devcontainer.json
  - id: state
    resource: ../../tools/signal-bridge/src/service.mjs
  - id: design
    resource: grunddesign.md
  - id: signal-attachments
    resource: https://github.com/AsamK/signal-cli/blob/v0.14.7/man/signal-cli.1.adoc#L340-L345
  - id: chat-workflow
    resource: ../../.opencode/skills/signal-communication/SKILL.md
  - id: native-goals
    resource: https://github.com/anomalyco/opencode/blob/v2.6.7/packages/schema/src/goal.ts
    title: OpenCode 2.6.7 Goal-Schema und Ereignisvertrag
generated:
  by: openai/gpt-6.3-astra-fast
  at: "2026-12-27T16:59:01Z"
---

# Optionale Signal-Anbindung

Diese Anleitung gilt für OpenCode. Für Codex gelten die getrennten [Projektregeln](../../AGENTS.md).

Ein freigegebener Signal-Kanal verbindet ursprüngliche Projektchats mit derselben registrierten Projektgruppe. Das gilt mit oder ohne aktives Goal. Die Integration läuft im Dev Container. Ohne Kopplungswunsch oder bei einer Störung arbeitet der Hauptchat im Originalchat weiter.

## Neues Projekt und optionale Kopplung

1. Öffne das Projekt im Dev Container und starte `opencode` im Projektstamm. Signal arbeitet mit dem regulären OpenCode-Hintergrunddienst. Terminal, Windows und Handy können dieselbe Sitzung verwenden. [Projekteinstieg](../project/project-initialization.md)
2. Das Image enthält die Bridge, Node, signal-cli, JRE und den JavaScript-Client `@opencode/client`. Der Projektserver lädt die MCP-Werkzeuge aus `opencode.json`. [Imagebau](../../.devcontainer/Dockerfile) · [Projektkonfiguration](../../opencode.json)
3. Bitte im ursprünglichen Hauptchat um die Signal-Verbindung. Der Chat führt `signal_signal_bridge_connect` aus und startet den lokalen Bridge-Dienst bei Bedarf. Bei einem noch ungekoppelten Konto öffnet die Bridge eine zeitlich begrenzte Kopplung.

Prüfe beim Wechsel von der Codex-Vorlage den [Speicherort der bisherigen Kopplung](../project/erste-einrichtung.md#3-pem-und-lokales-profil). Die Codex-Chatbindungen werden stillgelegt. Bitte im neuen OpenCode-Hauptchat um die Verbindung und kläre dort noch offene Entscheidungen aus dem bisherigen Chat.

Ein Ergebnis `link_pending` enthält `qrPath` und `expiresAt`. Zeige den noch gültigen privaten QR-Code im Chat, sobald ein Werkzeugergebnis ihn bereitstellt. Der Nutzer kann ihn in Signal unter **Einstellungen → Gekoppelte Geräte** scannen. Bei `checking` läuft die Einrichtung im Hintergrund. Prüfe den Zustand nach kurzer Wartezeit gezielt für die ausstehende Startmeldung. Die QR-Datei liegt außerhalb des Repositories und wird nach der Linksession entfernt.

Nach einem Scan ermittelt die Bridge das gekoppelte Konto und dessen eigene ACI. Sie legt die Projektgruppe anhand des geprüften Checkouts und Git-Remotes an beziehungsweise verwendet die vorhandene Registrierung. Konto, Gruppe und Absender werden nicht aus Modellargumenten gewählt. Bei mehreren vorhandenen Konten oder ungeklärter Gruppenerstellung bleibt Signal degradiert; der Entwicklungsauftrag wird im Chat weitergeführt.

Jedes registrierte Projekt verwendet eine eigene Signalgruppe. Ihr Name entspricht dem Repositorynamen aus dem geprüften Git-Remote, etwa `mein-projekt` bei `owner/mein-projekt`, ohne Präfix oder Kennungszusatz. Bestehende Gruppen werden beim erneuten Verbinden über ihre bisherige Gruppen-ID umbenannt und die Änderung wird geprüft. Die Registrierung verbindet den geprüften Checkout und Remote mit der Gruppen-ID; Gruppennamen dienen nicht der Zustellentscheidung. Auch gleichnamige Repositories verschiedener Eigentümer erhalten getrennte Gruppen. Eine Gruppen-ID darf nicht mehreren Projekten zugeordnet sein. Widersprüchliche Altregistrierungen führen zum Chat-Fallback, nicht zur Auswahl des ersten Treffers.

Ein [Ralph-Lauf](../project/ralph.md#rückfragen-und-feedback) verwendet für seine eigene Orchestrator-Sitzung die bereits gekoppelte Gruppe des regulären Projektcheckouts. Die Bridge prüft die Kennung der ursprünglichen Sitzung, das Git-Remote, den gemeinsamen Git-Verwaltungsordner und die Liste der zugehörigen Worktrees. Die einmalige Kopplung gehört in den regulären Projektchat. Damit erreicht auch eine spätere Antwort im Ralph-Worktree dieselbe Projektgruppe.

Der Imagebuild hinterlegt `safe.directory = /workspaces/*` und vertraut damit allen Git-Repositorys unter `/workspaces/`, einschließlich tieferer Unterverzeichnisse. Abweichende Eigentümer eines Host-Bind-Mounts verlangen deshalb keine persönliche `safe.directory`-Nacharbeit, auch nicht mit einem neuen Home-Volume. Ein neues Konto benötigt weiterhin den freiwilligen QR-Scan; ein erhaltenes gekoppeltes Konto wird nach einem Rebuild wiederverwendet. Die eigene ACI stammt aus dem übereinstimmenden lokalen Kontoindex und der Kontodatei, nicht aus einer Telefonnummernsuche. Eine belegte alte PNI-Verwechslung wird ausschließlich für dasselbe gekoppelte Konto berichtigt.

Ein Onboardingversuch wird je OpenCode-Sitzung und Laufzeitkontext gespeichert, bei vorhandenem Goal mit dessen ID. Gleichzeitig beginnende Chats verwenden eine bereits laufende Linksession gemeinsam. Ein fehlgeschlagenes ungekoppeltes Onboarding löst keine Kopplungsschleife aus. Eine bereits gekoppelte, vorübergehend degradierte Bindung kann nach legitimer Wiederaufnahme wiederhergestellt werden. Der vorhandene Dienst versucht einen ausgefallenen Signaltransport nach fünf Sekunden erneut zu verbinden. Der Start ist gegen gleichzeitige Aufrufe geschützt.

## Im Projektchat verwenden

Der [Signal-Skill](../../.opencode/skills/signal-communication/SKILL.md) regelt die Nutzung im Originalchat. Die Bridge speichert den Schlüssel einer gewöhnlichen Mitteilung je Projekt und Sitzung, den Goalstart zusätzlich je nativem Goal. Derselbe Schlüssel mit demselben Text dient auch nach Wiederaufnahme zur Zustellprüfung. Der Monitor erkennt den Goalabschluss unabhängig vom Modellturn.

Vor Werkzeugaufrufen prüft die Implementierung die Originalbindung. Nach legitimer Wiederaufnahme kann Connect die OpenCode-Sitzung wieder an die bestehende Gruppe binden. Ein Antwort-Timeout lässt Konto und Bindung bestehen.

### Werkzeugvertrag

In OpenCode erhalten die Werkzeugnamen das Präfix `signal_` des Projekt-MCP-Servers. Projekt, Signal-Gruppe und Originalbindung stammen aus der geprüften Laufzeit. Routing-Ziele sind registrierte Chats desselben Projekts. [MCP-Schemas](../../tools/signal-bridge/src/mcp.mjs)

| Werkzeug                             | Parameter und Wirkung                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signal_signal_bridge_inbox`         | optional `cursor`; listet gespeicherte initiative Vorgänge des gebundenen Chats als `messages` mit `requestHandle` und `state`, dazu `unassigned`. `nextCursor` bis `null` weitergeben. Inhalte anschließend mit `wait` lesen und mit `ack` prüfen.                                                                     |
| `signal_signal_bridge_connect`       | keine Argumente; Projektchatbindung mit oder ohne Goal herstellen beziehungsweise gespeicherten Zustand liefern                                                                                                                                                                                                         |
| `signal_signal_bridge_message`       | `messageKey`, `message`, optional `screenshots` für eine Mitteilung in die Projektgruppe. Derselbe Schlüssel schützt vor doppeltem Versand.                                                                                                                                                                             |
| `signal_signal_bridge_routing`       | optional `cursor`, `chatCursor`; unzugeordnete Nachrichten, registrierte Chats und offene Fragehinweise, außerdem separat paginierte `localChats` als historische Kontextquellen. Nachrichtenseiten und Chatseiten unabhängig vollständig lesen.                                                                        |
| `signal_signal_bridge_chat_context`  | `threadId`, optional `cursor`; paginierter, lesender Projektchatkontext einschließlich älterer oder archivierter Chats bei geprüfter Herkunft. Gekürzte Inhalte werden gekennzeichnet; kein Chatstart.                                                                                                                  |
| `signal_signal_bridge_route`         | `messageHandle`, `targetThreadId`, `evidence`; optional `targetRequestHandle` einer konkreten offenen Frage. Ordnet atomar einem registrierten Projektchat zu; erlaubt noch keine Annahme oder Umsetzung.                                                                                                               |
| `signal_signal_bridge_event`         | `type`: `epic_started`, `story_started`, `pr_created`, `pr_merged`; dazu `entityId`, `title`, `url`                                                                                                                                                                                                                     |
| `signal_signal_bridge_request`       | `category` (`functional_blocker` oder `approval`), `blockerKey`, `blocker`, `decision`, `suggestion`, optional `screenshots`. Eine angelegte Frage erhält einen `requestHandle`.                                                                                                                                        |
| `signal_signal_bridge_resume_design` | `requestHandle`, `evidence`; ausschließlich die offene Bildrunde eines gelöschten Setup-Chats nach Zustimmung übernehmen. Versand und Antworten behalten ihren Stand. Immer `mayApply: false`.                                                                                                                          |
| `signal_signal_bridge_wait`          | `requestHandle`, optional `timeoutMs` von 0 bis 60000 (Standard 30000) und `cursor`; liefert Frage, authentifizierte Kandidaten, `candidateVersion`, Versandzustände und `reminder: { nextAt, revision }` oder `null`. `nextAt` sind Unix-Millisekunden. `nextCursor` bis `null` lesen. Immer `mayApply: false`.        |
| `signal_signal_bridge_ack`           | `requestHandle` und `phase`. `accepted`, `ignored`, `clarification` benötigen `candidateIds`, aktuellen `candidateVersion` und `evidence`; `accepted` zusätzlich `decision`, `clarification` zusätzlich `clarification`. `received` liest den Status. `continued` und `resolved_in_chat` benötigen konkrete `evidence`. |

Der [Skill](../../.opencode/skills/signal-communication/SKILL.md#arbeitsbeginn-und-aufgabenabschluss) verwendet für reguläre Meldungen den Chatstart, Start und Abschluss jedes nativen Goals sowie den Abschluss eines Nutzerauftrags ohne deckungsgleichen Goalabschluss. Das Ereigniswerkzeug steht für ausdrücklich angeforderte Epic-, Story- und PR-Mitteilungen bereit. Verwende dann die stabile Objektkennung und den echten GitHub-Link.

`blockerKey` bezeichnet eine konkrete Entscheidung, etwa `story-42:export-format`. Der unveränderte Blocker behält denselben Schlüssel; eine neue notwendige Entscheidung erhält einen anderen. Kennungen verwenden Buchstaben, Ziffern, Punkt, Unterstrich, Doppelpunkt und Bindestrich. `decision` enthält die Frage samt sinnvollen Optionen, `suggestion` die Empfehlung; es gibt kein separates `options`-Feld.

### Screenshots mitschicken

Bitte etwa den ursprünglichen Projektchat oder Ralph um „Schick mir die aktuelle Startseite und die Detailansicht als Screenshots über Signal.“ Der Chat erstellt die Aufnahmen mit den vorhandenen Projektwerkzeugen und prüft, welche Bildinhalte für die Gruppe bestimmt sind. Die Bridge überträgt die ausgewählten Bilder zusammen mit dem Text in **einer** Nachricht an die gebundene Projektgruppe. Der Empfänger kann diese Nachricht direkt zitieren.

Beispiel für `signal_signal_bridge_message` mit zwei Dateien aus `.local/screenshots/` im Arbeitsordner der gebundenen Sitzung

```json
{
  "messageKey": "ansichten-42-v1",
  "message": "Bild 1 zeigt die Startseite, Bild 2 die Detailansicht.",
  "screenshots": ["start.png", "details.png"]
}
```

Bei einer Entscheidung gehört dasselbe Feld an `signal_signal_bridge_request`. Dadurch bleiben Frage, Bilder und Antwort einem Vorgang zugeordnet. Erinnerungen enthalten nur den Text. Der Empfang und die Auswertung von Bildern aus Signal sind davon unabhängig.

Für die [Bildauswahl im Grunddesign](grunddesign.md#bilder-auswählen-und-überarbeiten) ist das Präfix `grunddesign:` reserviert. Verwende `blockerKey` und `screenshots` gemeinsam aus `penpot_prepare_round`. Die Bridge prüft Anzahl, Zuordnung und Reihenfolge der Dateinamen. Sie erkennt die Vorschlagsbilder auch bei einem falsch geschriebenen Schlüssel und weist eine solche Frage vor dem Versand zurück. Solange eine Designfrage im Projekt offen ist oder ihre Antwort noch abgeglichen wird, kann auch ein zweiter Chat keine weitere Designrunde eröffnen. Andere Fragen bleiben möglich. Der Setup-Chat klärt bei einer Störung zuerst die Verbindung; eine Auswahl im Chat erfordert den ausdrücklichen Wechselwunsch und die sichtbaren Bilder.

Ist der ursprüngliche Chat gelöscht, kann ein neuer Setup-Chat [die Bildrunde fortsetzen](grunddesign.md#fortsetzen). Der Nutzer muss der Übernahme im neuen Chat zustimmen. Die Bridge prüft die Rolle, den Dienst, das Fehlen genau dieser alten Sitzung sowie Projekt, Host, Checkout und Git-Remote. Sie ordnet nur die einzelne offene Bildfrage mit ihren Zustellbelegen und dem zugehörigen Antwortschlüssel neu zu. Andere Fragen, Ralph-Bindungen und bestehende Annahmen bleiben geschützt. Bei laufendem Versand, unklarer Zuordnung oder einem Dienstausfall bleibt die Frage offen. Ein archivierter oder pausierter Chat gilt nicht als gelöscht.

- **Auswahl.** Ein bis vier verschiedene Dateinamen ohne Pfad, jeweils höchstens 180 Zeichen. Die [Bridge](../../tools/signal-bridge/src/screenshots.mjs) akzeptiert eigenständige PNG-, JPEG- und WebP-Dateien mit höchstens 24 Megapixeln pro Bild und zusammen höchstens 12 MiB vor und nach der Konvertierung. Kann sie ein Bild nicht prüfen, legt sie keinen Teilversand an.
- **Datenschutz.** Die Bridge dekodiert die Aufnahmen, richtet sie aus und erzeugt PNGs mit neutralen Namen ohne die ursprünglichen Metadaten. Sichtbare private Angaben bleiben sichtbar. Prüfe den Bildausschnitt vor dem Versand. Die Originaldateien bleiben unter der Kontrolle des Projektchats.
- **Zustellung.** Für die erste Einreihung speichert die Bridge eine Kopie im privaten Versandzustand. Beim nächsten Aufruf mit identischem Schlüssel, Text und Dateinamen liefert sie den bisherigen Zustand, auch wenn die Dateien inzwischen fehlen oder sich geändert haben. Die Nachricht liefert `state` und `screenshotCount`, die Frage `delivery.state` und `delivery.screenshotCount`. Für neue Bilder zu einer offenen Frage eine eigene Nachricht mit neuem `messageKey` senden. Den ursprünglichen `requestHandle` weiterverwenden.
- **Aufbewahrung.** Die Warteschlange entfernt ihre Bildkopien nach Versand, Stornierung, unklarem Ausgang, Abschluss der Frage oder Aufhebung der Bindung. Bei einem sicher fehlgeschlagenen Versand bleibt die Kopie für die erlaubte manuelle Wiederholung erhalten, solange der Vorgang noch offen und die Bindung aktiv ist.

Nach Übernahme der Änderung den Dev Container neu bauen. Beim ersten Dienststart wird die private Bridge-Datenbank auf Schema 9 aktualisiert. Ein älteres Image mit Schema 8 kann diesen Zustand nicht öffnen. Bestehende Bindungen, Versandbelege und offene Fragen bleiben bei der Umstellung erhalten.

### Signal-Fehler und Reparaturentscheidung

Fehlt der Signalweg, erfolgt eine benötigte Sachfrage sofort im Originalchat. Der Auftrag läuft dort weiter. Ein ausdrücklich gewählter Chat-Fallback gilt auch nach Wiederaufnahme, bis der Nutzer Signal wieder wünscht. Andere Chats behalten ihre Einstellung.

Für eine gewünschte Reparatur lies den bestehenden Vorgang anhand von Schlüssel oder Handle. Bei vorübergehendem Transportverlust arbeitet der Dienst mit seinem eigenen Wiederverbindungsversuch. Nach nachgewiesenem Fehlschlag kann derselbe Versand nach Behebung seiner Ursache erneut freigegeben werden. Bei unklarem Versand sind ein echter Empfangsbeleg und die [Zustelldiagnose](#diagnose-und-wartung-bei-bedarf) maßgeblich.

### Dauerhafte Fragen und Erinnerungen

Nach erfolgreichem Versand bleibt eine Frage ohne Antwortfrist offen. Die Bridge wiederholt den unveränderten ursprünglichen Nachrichtentext nach zehn Minuten und danach im selben Abstand. Der Plan läuft im vorhandenen privaten Dienst unabhängig von Modellturns und Goalstatus. Neuer Connect oder `wait` setzt die Frist nicht zurück; nach einer langen Unterbrechung wird höchstens eine fällige Erinnerung angelegt, keine Flut verpasster Intervalle. Zitate auf Erinnerungen verweisen auf denselben ursprünglichen Vorgang.

Erstmaliges `accepted` und `resolved_in_chat` beenden Erinnerungen und stornieren noch nicht begonnene dazugehörige Sendungen. Kandidatenempfang, `ignored`, `clarification` und ein Timeout gelten nicht als Antwortannahme. Unklarer externer Versand bleibt `uncertain` und wird nicht blind wiederholt; keine Erinnerungskette ersetzt eine nötige Zustellklärung. Die gespeicherte ursprüngliche Frage bleibt erhalten.

Bei ausstehender Antwort wartet der Chat gemäß Skill mit langen `wait`-Intervallen von höchstens 60 Sekunden weiter und prüft auch echte Chatantworten. Vor unvermeidbarem Turnende oder Pause erfolgt ein erneuter Antworten-/Versand-/Erinnerungsabgleich. Goals gehören zur jeweiligen OpenCode-Sitzung. Bei einer Pause bleibt die Antwort gespeichert, bis die betreffende Sitzung wieder bearbeitet werden kann. Der unabhängige Empfang verhindert, dass ein Goalende die späte Antwort aus dem Projekt verschwinden lässt.

### Lesbare Nachrichten

Signalnachrichten verwenden kurze Absätze mit Leerzeilen. Die Projektgruppe gibt den Projektkontext; Projekt- und Goal-Blöcke werden nicht vor jede Nachricht kopiert. Ereignisse zeigen einen kurzen Titel und den GitHub-Link in einem eigenen Absatz. Informative Titel und Goal-Auszüge werden bei Bedarf gekürzt; Fragen, Optionen, Entscheidungskontext und Links bleiben vollständig.

Der ursprüngliche Hauptchat formuliert Rückfragen mit einer konkreten Frage, einem kurzen Kontextsatz und einem Empfehlungssatz, zusammen möglichst höchstens 80 Wörter. Freigaben werden als solche benannt. Nachfragen sind ebenfalls kurz und enthalten keine Rollenmarker oder Werkzeugdetails. Die Mitteilung zur Fortsetzung umfasst zwei kurze Sätze. Der Nachweis zur Umsetzung bleibt im Originalchat und im privaten Zustand gespeichert.

### Antwort über Signal oder im Chat

**Initiative Nachrichten:** Authentifizierte Gruppennachrichten des registrierten Nutzers werden im privaten Eingangsjournal gespeichert, auch wenn keine Frage offen oder kein aktives Goal vorhanden ist. Konto, Projektgruppe und erlaubte Absender-ACI bleiben verpflichtend. Eigene Sendeechos, doppelte Zustellungen und fremde Absender werden nicht als neue Aufträge übernommen. Die Bridge kann während eines Dienstausfalls nicht aktiv empfangen; sie importiert keinen beliebigen alten Signalverlauf.

**Ralph im Epic-Modus:** Bei [manueller Testfreigabe](../project/epic-loop.md#feedback-und-freigabe-über-signal) hält die Bridge den Bezug zur laufenden Lieferung beim Eingang fest. OpenCode ordnet die neuen Worte des Nutzers ohne Werkzeuge ein. Ralph prüft den Merge und die Zuordnung zur Revision, speichert die Entscheidung im privaten Journal und quittiert den Vorgang bei der Bridge. Sachfragen und ausdrücklich andere Versionen gehen in den normalen Chat. Eine Nachricht wird nur auf einem der beiden Wege verarbeitet. Eine offene Signal-Frage behält ihre eigene Zuordnung.

Zitate auf offene Fragen oder ihre Erinnerungen, eine einzelne offene Frage und eindeutige Chatbindungen werden automatisch zugeordnet. Mehrdeutige Nachrichten bleiben gespeichert und über `routing` zugänglich. Der Chat liest Vorgänge mit `wait` beziehungsweise findet sie über `inbox` und prüft ihren Auftrag. `delivery.state: not_required` bedeutet bei `kind: incoming`, dass keine ursprüngliche Frage versandt werden musste. Erst nach der Verarbeitung folgt `continued`.

Bei mehreren Chats prüft der Hauptchat offene Fragehinweise und passenden älteren Kontext mit `chat_context`. Die aktuelle und gespeicherte Git-Origin, Checkout und Session-Metadaten müssen zum Projekt passen. Fehlende historische Herkunft wird mit `context_origin_unverified`, fremde Herkunft mit `context_origin_mismatch` zurückgehalten. Ein Chatkontext kann mehr Seiten haben oder gekürzte Texte enthalten; diese Grenzen rechtfertigen keine erfundene sichere Zuordnung. `route` benötigt konkrete Belege und kann ausschließlich einen registrierten Projektchat wählen. Bleibt die Zuordnung offen, frage in derselben Gruppe nach Thema oder Chat. Ein historischer oder archivierter Chat wird durch Kontextlesen nicht gestartet.

- Bei funktionierendem Signal erstellt `signal_signal_bridge_request` die Frage in der gebundenen Projektgruppe. Prüfe `delivery.state`, `delivery.needsAttention` und `delivery.nextStep`; `pending` oder `sending` beweist keine Zustellung.
- Der Nutzer kann immer direkt im ursprünglichen Chat antworten. Ist Signal nicht verfügbar oder tritt ein Zustellfehler auf, stelle dort die fachliche Frage oder bitte um die nötige Freigabe. Ein Fehler der optionalen Integration ersetzt keine Antwort. Fehlt auch im Chat eine erforderliche Entscheidung, wartet nur die davon abhängige Arbeit. Andere unabhängige Arbeit kann weitergehen.
- Der Nutzer kann einfach in die Projektgruppe schreiben. Eine zitierte Antwort wird ausschließlich der zitierten Frage zugeordnet. Zitate auf geschlossene Fragen bleiben zur Kontextprüfung gespeichert und erzeugen keinen automatischen neuen Auftrag. Verspätete neue Nachrichten werden nicht allein wegen einer alten Chatbindung verworfen.
- Mehrere Chats dürfen gleichzeitig Fragen in derselben Gruppe offenhalten; `blockerKey` bleibt innerhalb des Originalchats idempotent. Unzitierte Mehrdeutigkeit wird gespeichert und kontextuell geprüft. Eine neue Anweisung während einer offenen Frage wird nach Bedeutung beurteilt. Mit `ignored` geprüfte und bei Annahme nicht ausgewählte Kandidaten bleiben für weitere Zuordnung verfügbar.
- `wait` liefert gespeicherte Kandidaten mit `mayApply: false`. Lies alle Seiten des aktuellen Stands: `nextCursor` unverändert als `cursor` übergeben, bis `nextCursor: null`. Sammle Kandidaten und `question`-Felder über die Seiten; `questionComplete` kennzeichnet die vollständige Frage. Die Texte werden vollständig gespeichert und innerhalb der Antwortgrößengrenze seitenweise geliefert. Kein enges Polling, keine erfundene Zustimmung aus Timeout und keine Signal-bedingte Goal-Blockierung.
- Der ursprüngliche Hauptchat prüft die Bedeutung im Zusammenhang mit der Frage und den übrigen Nachrichten: Eine eindeutige Antwort wird mit `accepted` angenommen, unpassender Text mit `ignored` geprüft und eine unklare Antwort mit `clarification` konkret nachgefragt. Ignorieren und Nachfragen schließen die Frage nicht. Prüfe bei Nachfragen zusätzlich `clarificationDelivery` mit Auftrags-ID, `state`, `needsAttention` und `nextStep`; `delivery` belegt weiterhin nur den ursprünglichen Fragenversand. Ein erfolgreicher ursprünglicher Versand belegt keine zugestellte Nachfrage.
- `accepted` benötigt den aktuellen `candidateVersion`, ausgewählte `candidateIds` als Belege, die interpretierte `decision` und begründende `evidence`. Die Bridge prüft vollständiges Lesen dieses Stands. Bei `candidate_reread_required` ohne Cursor neu beginnen und hinzugekommene Nachrichten einbeziehen. Erst die erste erfolgreiche Annahme liefert `mayApply: true`. Dokumentiere die Entscheidung im ursprünglichen Chat und arbeite innerhalb bestehender Befugnisse weiter. Eine wiederholte Annahme oder Recovery liefert `requiresReconciliation: true, mayApply: false`; gleiche die dokumentierte Entscheidung mit den ausgeführten Schritten ab.
- Die Annahme beansprucht Originalnachricht und Kandidaten atomar für genau einen Chat. Sie sendet keinen Standardtext. Der Agent antwortet selbst knapp in derselben Gruppe, mit einem stabilen Nachrichtenschlüssel. Die technische Sperre gilt auch bei ausstehendem oder unklarem Versand der Antwort. Andere Chats dürfen eine beanspruchte Nachricht nicht erneut übernehmen. Ein Signal-Textmarker allein ist kein Wiederholschutz.
- Erst nach der Weiterarbeit folgt `continued` mit konkreter Evidenz. Dieser ACK bleibt intern. Empfang, semantische Annahme, Versand und Umsetzung bleiben unterschiedliche Nachweise.

**Chatantwort auf eine bereits angelegte Signalfrage:** Dokumentiere die Nutzerentscheidung und rufe `signal_signal_bridge_ack` mit demselben `requestHandle`, `phase: resolved_in_chat` und passender `evidence` auf. Eine offene Frage wird terminal geschlossen, auch wenn bereits ungeprüfte Signalnachrichten vorliegen. Späte Nachrichten, Klärungsaufträge und bereits eingereihte Queue-Verweise erlauben dann keine zweite oder abweichende Anwendung. Eine erneute Zustellklärung darf geschlossene Fragen nicht reaktivieren. Dieser ACK behauptet weder eine Signalantwort noch eine bereits erfolgte Implementierung.

Bei `received` wurde eine Signalentscheidung bereits angenommen: Gleiche die dokumentierte Entscheidung mit den ausgeführten Schritten ab, statt sie still mit der Chatantwort zu überschreiben. `requiresReconciliation: true` und `mayApply: false` verlangen denselben Abgleich nach einer unterbrochenen Übergabe. `continued` bleibt abgeschlossen. Ist die optionale Bridge gerade nicht erreichbar, halte die Chatentscheidung samt Handle fest und gleiche sie vor einer späteren Nutzung dieser Signalfrage ab; verzögere die autorisierte fachliche Weiterarbeit nicht für die Reparatur.

Signal liefert keine zusätzliche Werkzeug-/UI-Freigabe und umgeht weder Sicherheits-, Budget- noch Modellvorgaben. Echte Nutzungsgrenzen und bewusst gestoppte Chats bleiben maßgeblich. Ein technischer Signalfehler allein ist dagegen kein Grund für Abbruch oder Blockiert-Status des Entwicklungsgoals.

## Laufzeit, Persistenz und Grenzen

Die [lokale CLI](../../tools/signal-bridge/src/cli.mjs) startet bei Bedarf einen containerinternen Dienst. [MCP](../../tools/signal-bridge/src/mcp.mjs) verbindet sich über einen privaten Unix-Socket mit Token; [signal-cli](../../tools/signal-bridge/src/signal.mjs) läuft als JSON-RPC-/stdio-Kindprozess. Es gibt keinen Windows-Hostdienst, kein Docker-exec-Relay, keinen Host-Docker-Socket-Mount und keinen Bridge-Port.

Die [Bridge](../../tools/signal-bridge/src/service.mjs) und die Wiederaufnahme einer Bildfrage verwenden `SIGNAL_BRIDGE_STATE_DIR` oder `${XDG_STATE_HOME:-$HOME/.local/state}/codex-signal-bridge`. Der [Dev Container](../../.devcontainer/devcontainer.json) behält das Benutzer-Volume. Schütze Kontoschlüssel, SQLite-Zustand, Tokens, Bindungen und offene Fragen. Keine laufenden Datenbanken oder Geräteidentitäten kopieren.

Die Bridge nutzt den offiziellen JavaScript-Client und den lokal registrierten OpenCode-Hintergrunddienst. Sie gleicht dessen Identität mit dem MCP-Prozess ab und prüft Sitzungs-ID, Checkout und Git-Remote. Die MCP-Metadaten liefern die aufrufende Sitzung. Kind- und Fork-Sitzungen können keine Originalbindung übernehmen. [OpenCode-Adapter](../../tools/signal-bridge/src/runtime.mjs) · [JavaScript-Client](https://opencode.ai/docs/build/client/) · [MCP-Kontext](https://opencode.ai/docs/mcp-servers/)

Ein laufender `wait` liest Kandidaten direkt. Bei späteren Nachrichten kann die Bridge den Vorgangsverweis per Session-API in den gebundenen Hauptchat stellen. Der Chat prüft den aktuellen Kandidatenstand, bevor er die Antwort verwendet. Bei einem unterbrochenen Versand hilft die native Nachrichten-ID beim Abgleich mit Inbox und Verlauf. Bereits gespeicherte Kandidaten und Entscheidungen bleiben über Neustarts erhalten. Mehrdeutige Nachrichten bleiben zur Zuordnung im privaten Eingang.

Der Monitor abonniert die Goal-Änderungen des OpenCode-Servers pro Projektort. Beim Start und nach einem Verbindungsabbruch gleicht er den aktuellen Zustand mit dem gespeicherten Stand ab. Während der Abfrage eintreffende Ereignisse werden gepuffert. Innerhalb eines Verbindungsabbruchs kann nur der danach lesbare Zustand rekonstruiert werden. Goals haben die Zustände `active`, `paused` und `complete`. Der Pausegrund kann eine Unterbrechung oder ein Hindernis erklären. Goal-ID, Zustandsübergang und bisherige Meldung bestimmen, welche Nachricht fällig ist. Ein unterbrochener oder archivierter Chat bleibt für automatische Zustellung gesperrt. Bei einer nicht erreichbaren Sitzung bewahrt die Bridge die Nachricht für den späteren Abgleich. [Goal-Schema](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/schema/src/goal.ts) · [Monitor](../../tools/signal-bridge/src/monitor.mjs)

Ein einzelner fehlgeschlagener Sitzungsabruf löst keine Signal-Warnung aus. Nach zwei Minuten ohne erfolgreichen Abruf meldet die Bridge eine Störung einmal pro betroffenem Chat mit aktivem Goal, offenem Signal-Vorgang oder Ralph-Anbindung. Sobald der Originalchat wieder nachweislich erreichbar ist, zieht sie noch nicht gesendete Störungsmeldungen zurück. Das ändert weder Ralphs Weiterarbeit noch Goal-Pausen oder Rückfragen.

**Signal funktioniert nur bei laufendem Dev Container.** Ein gestoppter Container ist nicht mobil erreichbar. Nach legitimer Wiederaufnahme werden vorhandene Bindungen bei Bedarf geprüft; die Bridge startet keine Container, ersetzt keine Chats und hebt keine bewussten Stops auf.

## Diagnose und Wartung bei Bedarf

Im laufenden Dev Container sind diese Befehle ohne weitere Installation vorhanden:

```bash
/opt/codex-signal-bridge/node /opt/codex-signal-bridge/src/cli.mjs status
/opt/codex-signal-bridge/node /opt/codex-signal-bridge/src/cli.mjs start
/opt/codex-signal-bridge/node /opt/codex-signal-bridge/src/cli.mjs delivery-status
/opt/codex-signal-bridge/node /opt/codex-signal-bridge/src/cli.mjs stop
```

`status` prüft nur den lokalen Dienst; `start` stellt ihn bereit, ohne eine Kopplung zu erzwingen. Der normale Orchestratorablauf benötigt diese Befehle nicht. `delivery-status` und `stop` benötigen den vorhandenen laufenden Dienst beziehungsweise dessen Administrationstoken. Das optionale `--state-dir` dient einem gezielt abweichenden privaten Zustand; der normale Projekt-MCP verwendet den Standard. Diagnose ist ein konkreter Wartungsauftrag, keine Reparaturschleife bei jedem Goal.

Neue Rückfragen durchlaufen `open → received → continued` oder werden `resolved_in_chat` beziehungsweise `cancelled`. Kandidatenempfang, Ignorieren und Nachfragen lassen `open` bestehen. Signal-Aufträge unterscheiden `pending`, `sending`, `sent`, `failed`, `uncertain`, `cancelled`; OpenCode-Zustellversuche `pending`, `submitting`, `queued`, `uncertain`, `cancelled`. Unbekannt unterbrochene Versuche bleiben `uncertain`; sicher noch ungesendete Aufträge können `pending` bleiben. Das ist Wiederholschutz, keine allgemeine Exactly-once-Garantie für externe Aktionen.

Für eine ausdrücklich nötige lokale Zustellklärung verwendet `delivery-resolve` folgende Argumente. Die IDs stammen aus `delivery-status`; belege vor einer manuellen Freigabe den Zustellzustand:

| Zustand                                                     | Argumente hinter `delivery-resolve`                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| sicher fehlgeschlagener Signalversand nach Ursachenbehebung | `--transport signal --id AUFTRAGS_ID --action retry`                                            |
| unklarer Signalversand mit Zustellbeleg                     | `--transport signal --id AUFTRAGS_ID --action confirm --timestamp TIMESTAMP --author AUTOR_ACI` |
| unklare OpenCode-Zustellung mit Zustellbeleg                | `--transport opencode --id VERSUCHS_ID --action confirm --queue-id QUEUE_ID`                    |
| betreffende unklare/fehlgeschlagene Zustellung stornieren   | `--transport signal` beziehungsweise `--transport opencode`, dazu `--id ID --action cancel`     |

Nie `uncertain` blind wiederholen, Belege erfinden oder geschlossene Fragen durch Retry wieder aktivieren. Cancel macht bereits ausgelöste externe Aktionen nicht rückgängig. Eine Signal-Reparatur ist keine Voraussetzung für die Weiterarbeit anhand einer echten Chatentscheidung.

Updates erfolgen durch gezielte Pflege der gemeinsamen Vorlage und anschließenden Image-Rebuild. Es gibt keinen Host-Bootstrap und keinen Laufzeit-Updatebefehl. Die geprüften Node-/signal-cli-Versionen und der JRE-25-Build bleiben in den Buildquellen nachvollziehbar; Änderungen der OpenCode- und Signal-Verträge benötigen passende Adapterprüfungen. signal-cli ist inoffiziell und wird bei Kompatibilitätsänderungen gepflegt. Während normaler Featureentwicklung bleibt `.devcontainer/` unverändert; Projektabhängigkeiten gehören weiterhin in das manuell genutzte Compose-Setup.

Aktualisiere bestehende Container über **Dev Containers: Rebuild Container** und starte danach OpenCode im regulären Projektcheckout. Erhalte den privaten [Bridge-Zustand](#laufzeit-persistenz-und-grenzen) und das Benutzer-Volume mit den OpenCode-Chats. Nutze für einen persönlichen Funktionstest eine Chatfrage, eine Antwort vom Handy und bei Bedarf zwei parallele Chats zur Zuordnungsprüfung.

Die maßgeblichen [Primärquellen](references.md#signal-bridge) belegen die ursprünglichen Schnittstellen. Die aktuelle Kompatibilitätsprüfung steht im [Adapter](../../tools/signal-bridge/src/runtime.mjs).
