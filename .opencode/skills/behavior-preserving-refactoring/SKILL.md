---
name: behavior-preserving-refactoring
description: Vereinfacht schwer verständlichen bestehenden Code mit expliziten Verhaltensinvarianten und gezielten Vorher-nachher-Prüfungen. Nutzen bei beauftragtem Refactoring, tiefer Verschachtelung oder konkreten Lesbarkeitsbefunden im betroffenen Code; kein pauschaler Bereinigungslauf bei jeder Änderung.
license: MIT; siehe LICENSE.txt
---

# Verhaltenserhaltend vereinfachen

Vereinfache die konkrete Verständnisbarriere im autorisierten Codepfad. Benenne sie zuerst, etwa verdeckte Fehlerpriorität, vermischte Verantwortungen oder wiederholte Variantenentscheidungen. Kürzerer Code allein belegt keine Verbesserung. Die Methode gehört zur bestehenden Entwicklungsarbeit und erzeugt keine eigene Story, keinen zusätzlichen PR und keine neue Freigabe.

## Beobachtbaren Vertrag bestimmen

Lies den betroffenen Ablauf mit seinen Aufrufern und vorhandenen Tests. Kläre vor dem Entfernen einer scheinbar überflüssigen Struktur ihren Zweck, besonders bei Kompatibilität, Ressourcenfreigabe und Performance. Nutze Historie nur, wenn sie eine konkrete offene Frage beantwortet.

Wähle die tatsächlich relevanten Invarianten:

- Rückgabewerte, Typen, Identitäten und Mutation von Eingaben;
- Validierungsreihenfolge, Fehlerklasse und zugesagte Fehlermeldung;
- Anzahl und Reihenfolge externer Effekte, inklusive Verhalten bei Wiederholung;
- synchrone Fehler gegenüber Promise-Ablehnung, Abbruch und Ressourcenfreigabe;
- bestehende Berechtigungs-, Transaktions- und Laufzeiteigenschaften an der betroffenen Grenze.

Markiere eine beabsichtigte fachliche Änderung getrennt vom strukturellen Umbau im selben Auftrag. Ein beobachteter Fehler wird nicht still als Teil der Vereinfachung korrigiert.

## Kleine Transformation wählen

Bevorzuge die Änderung, die die benannte Verständnisbarriere mit dem kleinsten Eingriff beseitigt. Frühe Rückgaben können Vorbedingungen sichtbar machen; ein benannter Zwischenschritt kann eine komplexe Entscheidung erklären. Eine Tabelle passt zu reinen Zuordnungen, eine Strategie zu tatsächlich verschiedenem Verhalten. Nutze die bestehenden Engineering-Regeln für die Strukturwahl, ohne Abstraktionen auf Vorrat hinzuzufügen.

Prüfe typische Fallen vor einer scheinbar gleichwertigen Ersetzung:

| Transformation                                              | Zu bewahrende Eigenschaft                                                                                              |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Bedingungen umstellen oder zusammenziehen                   | Kurzschlussauswertung, Reihenfolge von Validierungen und Effektfreiheit der Prädikate.                                 |
| Wiederholten Ausdruck zwischenspeichern                     | Getter, Zeitabfragen und andere Aufrufe dürfen nicht unbemerkt seltener oder früher ausgeführt werden.                 |
| Standardwert oder kompaktere Collection-Operation einsetzen | Nullwerte, `false`, `0`, leere Strings sowie Reihenfolge, Duplikate und Mutation entsprechend der verwendeten Sprache. |
| Async-Wrapper, `await` oder `try/finally` entfernen         | Zeitpunkt und Art von Fehlern sowie zugesagte Fehlerbehandlung und Ressourcenfreigabe.                                 |
| Ähnliche Zweige zusammenführen                              | Tatsächlich dieselbe fachliche Regel; gleiche Syntax allein begründet keine gemeinsame Verantwortung.                  |

Bewahre einen hilfreichen Namen auch dann, wenn Inlining Zeilen spart. Entferne tote Pfade erst, wenn ihre Nichterreichbarkeit im relevanten Vertrag belegt ist. Strukturänderungen bleiben klein genug, dass eine Abweichung einem konkreten Schritt zugeordnet werden kann.

## Vorher und nachher vergleichen

Verwende geeignete vorhandene Absicherung. Fehlt Schutz für eine riskante Invariante, ergänze vor dem Umbau einen gezielten Charakterisierungstest an der nutzbaren Schnittstelle. Wähle normale Fälle, tatsächlich unterschiedliche Zweige, Fehler und relevante Grenzwerte statt einer vollständigen Kombination aller Eingaben.

Ein temporärer differentieller Vergleich kann alte und neue Implementierung mit denselben isolierten Eingaben ausführen. Vergleiche neben Ergebnissen die relevanten Fehler und Effektspuren. Behandle den Altstand dabei als beobachtete Referenz, nicht automatisch als fachlich richtig; gemeinsam vorhandene Fehler werden so nicht erkannt. Ein endlicher Vergleich beweist keine Gleichheit für alle Eingaben.

Bei einer Abweichung lokalisiere die verletzte Invariante und korrigiere den eigenen Schritt. Passe eine Verhaltenserwartung nicht nur an, damit der Umbau besteht. Tests, die ausschließlich interne Struktur festschreiben, dürfen bei gleichwertigem Verhaltensschutz angepasst werden; ihre bisherige eigenständige Aussage muss erhalten bleiben.

Lies anschließend den formatierten Ablauf im Kontext: Ist die Entscheidung leichter zu verfolgen, bleiben Grenzen sichtbar, ist die Verantwortung klarer? Belege die konkrete Verbesserung und ihre Prüfungen knapp im bestehenden Änderungsnachweis. Falls die Umformung den Ablauf schwerer verständlich macht, nimm nur diesen eigenen Versuch zurück.

## Herkunft und lokale Anpassung

Eigenständige lokale Adaption von [Code Simplification](https://github.com/addyosmani/agent-skills/blob/8bfcc1f9916f2eea55494d8c1fa7f4bde867dd9e/skills/code-simplification/SKILL.md), Addy Osmani, Revision `8bfcc1f9916f2eea55494d8c1fa7f4bde867dd9e`, geprüft am 1. November 2026. Der unveränderte MIT-Hinweis steht in [LICENSE.txt](LICENSE.txt).

Übernommen sind Verständnis vor Umbau, exakter Verhaltenserhalt und kleine Vereinfachungen mit Prüfung. Lokal ergänzt sind explizite Invarianten, semantische Transformationsfallen und differentielle Vergleiche. Feste Zeilen-/Größenschwellen, eigene Refactoring-PRs, Pflichtcommits, pauschale Testsuiten und ungeprüfte Sprachrezepte werden nicht übernommen. Es bestehen keine Abhängigkeiten zu anderen Skills oder Ressourcen des Ursprungsrepositorys.
