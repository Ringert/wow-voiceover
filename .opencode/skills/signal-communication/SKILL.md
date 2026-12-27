---
name: signal-communication
description: Verwende diesen Skill im ursprünglichen Projektchat bei aktivierter oder angeforderter Signal-Anbindung, einer Signal-Rückfrage, einem Queue-Hinweis oder der Wiederaufnahme eines offenen Signalvorgangs.
---

# Signal-Kommunikation im Projektchat

Signal ist ein optionaler Kanal. Nutze ihn bei erteilter Freigabe für die Projektgruppe oder auf ausdrücklichen Kopplungswunsch. Beachte die Versandpräferenz des Auftrags auch nach Wiederaufnahme. Ohne aktivierte Anbindung läuft die Arbeit im ursprünglichen Chat. Fachrollen geben Fragen an den Hauptchat zurück.

## Arbeitsbeginn und Aufgabenabschluss

Im [Setup](../../../wiki/project/project-initialization.md) gehört die Kopplung zur Einrichtung. Bei einem reinen Verbindungsauftrag des Epic-Controllers binde die Ralph-Sitzung an dieselbe Gruppe und gib den Turn frei. Der Controller meldet die Bereitschaft. Er ordnet frei formuliertes Testfeedback und Freigaben mit OpenCode ein. Für gebündeltes Buildfeedback im Epic-Modus folge seinem [Feedbackauftrag](../../../wiki/project/epic-loop.md#steuerung-und-freigaben). Lege dafür keine zusätzlichen Einzelmeldungen als Tickets an.

Ohne andere Angabe bezieht sich Feedback auf den neuesten `dev`-Build. Die Erlaubnis weiterzumachen beendet die Runde. Verlange keinen bestimmten Wortlaut, keine Buildnummer und keine eigene Nachricht zum Start oder Abschluss. Die Freigabe kann schon nach dem Merge vorliegen. Frage nur nach offenen Sachentscheidungen. Bei einem ausdrücklich anderen Teststand behalte diesen Bezug im Chat, prüfe die passende Lieferung und lasse die aktuelle Freigabe unverändert. Eine Frage oder die bloße Nachricht über einen Merge gibt die Weiterarbeit nicht frei.

In einer von [Ralph](../Ralph/SKILL.md) geführten Orchestrator-Sitzung übernimm zuerst die fälligen unabhängigen Schritte am reservierten Ticket. Sobald die Antwort den weiteren Fortschritt bestimmt, übergib den offenen `requestHandle` mit der im Arbeitsauftrag angegebenen `wait`-Quittung an den Ralph-Dienst. Dieser übernimmt die regelmäßige Abfrage über das Turnende und Containerneustarts hinweg. Bei erneuter Zustellung liest derselbe ursprüngliche Chat die Nachricht, ordnet sie fachlich zu und dokumentiert die Übernahme. Für Status und Feedback mit Buildbezug nutze den belegten Lieferstand des Projekts.

Fragt der Nutzer nach Ralph, lies den Live-Status mit `npm run ralph -- status`. Bei Buildfeedback außerhalb der aktuellen Epic-Testrunde gleiche den genannten Stand mit der Lieferung ab. Lege den Defekt als Bug oder den Funktionswunsch als Epic im gebundenen Repository ab. Formuliere Nutzerweg, Buildbezug und beobachtetes Verhalten für das Ticket. Verwende als Wiederholschutz einen unsichtbaren Kommentar im Issue-Text mit `ralph-feedback` und dem SHA-256-Wert aus Repositoryname und Vorgangskennung. Bei Wiederaufnahme suche den Marker über die paginierte Issue-Liste einschließlich geschlossener Tickets. Halte die gefundene oder neu angelegte Issue-Nummer als Beleg für `continued` fest und antworte in Signal mit Ticketnummer und Link. Bei ungeklärtem Ausgang einer GitHub-Anfrage gleiche zuerst das entfernte Ergebnis ab.

Rufe bei aktivierter Anbindung im Originalchat bei erster Arbeit und für jedes neue native Goal `signal_signal_bridge_connect` auf. Der [Werkzeugvertrag](../../../wiki/standards/signal-integration.md#werkzeugvertrag) beschreibt Bindung, Parameter und Rückgaben. Bei gewünschter Einrichtung und `checking` prüfe nach kurzer Wartezeit einmal den Zustand. Zeige einen gültigen `link_pending`-QR-Code privat im Originalchat.

Bei bereiter Bindung gelten die folgenden Meldungen:

- Beim ersten Auftrag im Chat sende mit `signal_signal_bridge_message` das Thema mit dem stabilen `messageKey` `chat-start`. Weitere Aufträge und Wiederaufnahmen verwenden denselben Chat.
- Jedes neue Goal erhält über Connect eine eigene Startmeldung. Bei `complete` versendet der Monitor die Goalabschlussmeldung. Deckt sie den Nutzerauftrag ab, genügt sie. Für jeden anderen abgeschlossenen Auftrag sende das Ergebnis mit einem eigenen, bei Wiederaufnahme stabilen Schlüssel `task-complete:<auftragskennung>`.
- Lies bei `pending` oder `sending` nach kurzer Wartezeit denselben Versand mit gleichem Text und Schlüssel erneut. `sent` belegt den Versand durch die Bridge. Epic-, Story-, Übergabe- und PR-Ereignisse werden nur auf ausdrücklichen Wunsch versandt.

## Screenshots mitschicken

Wenn der Nutzer Screenshots über Signal möchte, kann auch der ursprüngliche Ralph-Chat sie mit einer Nachricht oder Rückfrage senden.

1. Erstelle die gewünschten Aufnahmen mit den im Projekt verfügbaren Werkzeugen. Prüfe den sichtbaren Inhalt vor dem Versand. Halte persönliche Daten, Schlüssel, QR-Codes und fremde Fenster aus dem Bild. Lege nur die ausgewählten Aufnahmen im ignorierten Ordner `.local/screenshots/` des gebundenen Arbeitsordners ab.
2. Ergänze bei `signal_signal_bridge_message` oder `signal_signal_bridge_request` das optionale Feld `screenshots` mit einem bis vier Dateinamen in der gewünschten Reihenfolge, etwa `["start.png", "details.png"]`. Beschreibe im Text, was zu sehen ist. Die Bridge nimmt PNG, JPEG und WebP bis 24 Megapixel je Bild und insgesamt 12 MiB vor und nach der PNG-Konvertierung an.
3. Prüfe `screenshotCount` und `state` bei einer Nachricht oder die entsprechenden Felder unter `delivery` bei einer Frage. Nur `sent` mit der erwarteten Anzahl belegt den Versand. Verwende zur Statusprüfung denselben Schlüssel, Text und dieselben Dateinamen oder bei Fragen den vorhandenen Handle. Sende eine spätere Aufnahme als neue Nachricht mit eigenem Schlüssel, ohne die Frage neu anzulegen.

Fehlt die Möglichkeit zur Aufnahme oder zum Versand, nenne den konkreten Grund. Die Bridge nimmt keinen Bildschirm selbst auf. [Beispiel und Zustellverhalten](../../../wiki/standards/signal-integration.md#screenshots-mitschicken)

### Bildauswahl im Setup

Beim [Grunddesign](../../../wiki/standards/grunddesign.md#bilder-auswählen-und-überarbeiten) führt nur `project_setup` im Originalchat den Dialog. Sende alle geprüften PNGs einer Runde mit einer Frage, dem `blockerKey` und der geordneten Liste `screenshots` aus `penpot_prepare_round`. Nenne die Kennungen und sichtbaren Unterschiede in Bildreihenfolge. Prüfe `delivery.state` und `delivery.screenshotCount`. Verwende bei Wiederaufnahme den vorhandenen Handle. Eine angenommene Änderungsbitte führt zu neuen Bildern mit einer neuen Rundennummer. Nur eine ausdrückliche Auswahl gibt die Ausarbeitung frei.

Der Schlüssel `grunddesign:<app>:<runde>:<anzahl>` gehört zur geöffneten App und dieser Bildfolge. Bei `invalid_design_screenshots` gleiche Schlüssel und Bildliste mit der Rückgabe von Penpot ab. Bei `design_round_pending` setze zuerst die bestehende Auswahl im ursprünglichen Chat fort. Eine Textfrage ohne Bilder ersetzt die Auswahl nicht. Bei fehlender Verbindung kläre die Kopplung im Chat.

Beim [Neustart des Setups](../../../wiki/standards/grunddesign.md#fortsetzen) gilt zuerst die gemeinsame Rückfrage im Setup-Chat. Warte auf die neue Antwort. Nur nach Löschung des Originals und Zustimmung zur Übernahme der benannten Bildrunde darf ein neuer `project_setup`-Chat mit `signal_signal_bridge_resume_design` denselben Vorgang übernehmen. Prüfe danach mit `wait` alle Seiten neu. Eine Übernahme erlaubt keine erneute Anwendung einer bereits angenommenen Antwort.

Zum [Setup-Abschluss](../../../wiki/project/project-initialization.md#wann-ralph-starten-kann) prüft die Bridge Konto, Absender und Projektgruppe ohne laufenden Ralph-Prozess. Erst der anschließende Aufruf von `npm run ralph` durch den Nutzer bindet die Ralph-Sitzung und startet das erste Epic. Fordere dafür keinen Signal-Befehl an. Reservierte Ralph-Nachrichten verarbeitet der Controller; sie erteilen keine Designfreigabe.

## Signal-Fehler beheben

Bei fehlendem Konto, Werkzeug, Bindung oder Versandbeleg verwende den Originalchat. Nenne bei erwarteter Zustellung den konkreten offenen Vorgang und stelle eine benötigte Sachfrage dort. Eine gewünschte Reparatur kann denselben Versand später über seine ID klären. Bei `uncertain` brauchst du vor jeder Wiederholung einen Beleg. Bewahre Kopplung und privaten Zustand. Maßgeblich für Wiederholung, Versandbeleg und Abbruch ist die [Zustelldiagnose](../../../wiki/standards/signal-integration.md#diagnose-und-wartung-bei-bedarf).

## Verbindlicher Blocker-Check

Frage, sobald eine konkrete Entscheidung, Freigabe oder Nutzeraktion einen Arbeitsschritt verhindert. Prüfe vorher die vorhandene Autorisierung und offene Anfragen im Originalchat. Für denselben Blocker verwende denselben `blockerKey` und vorhandenen `requestHandle`. Für eine neue Frage verwende bei aktiver Anbindung `signal_signal_bridge_request` mit Kategorie, kurzem Kontext, entscheidbarer Frage und Empfehlung. Prüfe `delivery.state`, `needsAttention` und `nextStep`; bei ausstehendem Versand lies den Handle erneut. Fehlt Signal, stelle die Frage direkt im Chat.

Während eine fachliche Antwort aussteht, erledige unabhängige Arbeit. Fehlt nur die Antwort zu einer offenen Signalfrage, prüfe mit `signal_signal_bridge_wait` und `timeoutMs: 60000` denselben Handle sowie neue Chatantworten. Wiederhole mit langen Intervallen. Der Dienst erinnert alle zehn Minuten ab Versand. Vor einem deshalb wartenden Turnende oder einer Goal-Pause gleiche offene Antworten, Versand und nächste Erinnerung ab. Bei einem Systemstopp halte Handle und nächsten Schritt im Originalchat fest. Für Nutzerantworten gibt es keine Stundenfrist. Native Statusbedingungen, Limits und bewusste Stopps bleiben wirksam.

## Antworten und Wiederaufnahme

Rufe bei aktiver Bindung zum Arbeits-/Goalbeginn, bei Wiederaufnahme, Rollenübergabe und Queue-Hinweis `signal_signal_bridge_inbox` auf. Lies über `nextCursor` alle Eingangsseiten und jeden gemeldeten `requestHandle` mit `signal_signal_bridge_wait` vollständig. Bei einem Queue-Hinweis auf einen bestimmten Vorgang lies auch diesen direkt. `kind: incoming` bezeichnet eine initiative Nachricht. `delivery.state: not_required` ist in diesem Fall regulär.

1. Lies bei `unassigned` über `signal_signal_bridge_routing` die Nachrichten- und Chatseiten mit ihren jeweiligen Cursorwerten. Bei Bedarf lies historischen Projektchatkontext über `signal_signal_bridge_chat_context`. Verwende Zitat, konkrete Frage und Inhalt, um die Nachricht einem registrierten Chat und gegebenenfalls einer offenen Frage mit begründeter Evidenz zuzuordnen. Bei verbleibender Mehrdeutigkeit frage kurz in derselben Gruppe. Historischen Kontext darfst du lesen, einen fremden Chat dadurch nicht starten.
2. Lies im Zielchat mit `wait` alle Seiten bis `nextCursor: null`. Prüfe die vollständige Frage und die Kandidaten im aktuellen Stand. Eine Nachricht während einer offenen Frage kann ein eigenständiger Auftrag sein. Bei unpassenden Kandidaten verwende `ignored`, bei nötiger Klärung `clarification` und prüfe deren eigene `clarificationDelivery`.
3. Nimm nur die belegte Entscheidung mit `signal_signal_bridge_ack`, `phase: accepted`, aktuellem `candidateVersion`, `candidateIds`, `decision` und `evidence` an. Bei `candidate_reread_required` lies ab der ersten Seite erneut. Nur die erstmalige erfolgreiche atomare Annahme mit `mayApply: true` erlaubt die Übernahme. Dieser ACK ist intern. Antworte selbst kurz in dieser Signal-Gruppe: Greife einen konkreten Punkt auf oder sag, was als Nächstes passiert. Wiederhole die Nachricht nicht und melde nichts vorschnell als erledigt. Verwende für die Antwort `signal_signal_bridge_message` mit einem stabilen `messageKey` wie `reply-<requestHandle>`. Eine verzögerte Zustellung hebt die Sperre gegen doppelte Ausführung nicht auf.
4. Halte die Entscheidung im Originalchat fest und melde die Weiterarbeit mit `continued` und konkreter Evidenz. Dieser ACK löst keine zusätzliche Signal-Nachricht aus. Bei `requiresReconciliation` gleiche bereits eingetretene Wirkungen ab. Eine echte Chatantwort schließt die offene Signalfrage mit `resolved_in_chat`, demselben Handle und Evidenz. Ist die Bridge ausgefallen, bewahre Entscheidung und Handle für den späteren Abgleich und arbeite im erteilten Auftrag weiter.

Erinnerungszitate, späte Nachrichten nach Goalende, historische Chats, mehrere Antworten und unklare Zustellungen behandelt der [Werkzeugvertrag](../../../wiki/standards/signal-integration.md#antwort-über-signal-oder-im-chat). Der Monitor unterscheidet belegte native Zustandswechsel, normale Turnenden und Prozessverlust. Ein gestoppter Container ist mobil nicht erreichbar. Nur eine legitime Wiederaufnahme darf die bestehende Originalbindung wiederherstellen.
