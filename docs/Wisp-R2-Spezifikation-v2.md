# Wisp R2 – Vereinfachte Architektur und Migration

**Version 2 · 16.12.2026 · [Ausgangsstand 618c769](https://github.com/desirevolution/wisp/tree/618c769a5d23ffdc5124820dfc8ed1888b351147)**

Diese Fassung ersetzt v1 für die Planung. S1 bis S18 sind Architekturentscheidungen, P0 bis P7 sind getrennte Umsetzungsphasen. Nur P0 ist zur Umsetzung freigegeben. Lit, Vite, Go, SQLite, SSE, PWA, Mirror-Modus, Push, MQTT, Outbox und Entwürfe bleiben erhalten. Die Migration führt keine neuen Produktfunktionen ein.

## Entscheidungsregister

| ID | Entscheidung und Konsequenz |
|---|---|
| S1 | Drei Stores. AppStore hält Verbindung, Version, Konfiguration und Berechtigungen. ChatStore hält Liste, Namen, Vorschauen, Lesestatus und Stummschaltung. MessageStore hält Verlauf und Medienstatus. Die aktive Chat-ID gehört ausschließlich zur Navigation. |
| S2 | SSE liefert typisierte Callbacks direkt an Fachfunktionen. Der eigene Frontend-Event-Bus entfällt. Native DOM-Ereignisse und der Go-Bus bleiben. |
| S3 | SSE für Livebetrieb, REST für Wiederherstellung. Kein Replay-Puffer, keine neue Ereignisnummerierung. Bei Überlauf die betroffene SSE-Verbindung kontrolliert beenden. |
| S4 | Ein StoreController verbindet subscribe und notify mit Lit requestUpdate. subscribe liefert die Abmeldung. Nur der MessageStore benötigt Abos pro Chat. Keine Proxys, generischen Selektoren, Rendering-Versionen oder Scheduler. Fachliche Versionen bleiben. |
| S5 | Vorhandenes repeat() mit stabilen IDs beibehalten. Unveränderte Objekte wiederverwenden. Virtualisierung und content-visibility bis zu einem nachgewiesenen Bedarf zurückstellen. |
| S6 | Anwendung, Ansicht und Komponente besitzen eigene Lebenszeiten. Native AbortController mit Gültigkeitsprüfung, Lit-Lifecycle und expliziter Freigabe von Timern, Observern und Object-URLs genügen. |
| S7 | Eine ApiError-Klasse unterscheidet abort, network, timeout, auth, http und invalid-response. HTTP-Status und Kontext bestimmen die Anzeige. |
| S8 | Öffentliche REST- und SSE-Typen vorerst zentral in api-types.ts pflegen. Vertragstests für optionale und fehlende Felder, null und tatsächliche JSON-Typen. Generator in R4 neu bewerten. |
| S9 | Aufsteigend nach Zeitstempel, dann ID gemäß binärer Backend-Reihenfolge. Gemeinsame Testvektoren in Go und TypeScript, auch für identische Zeitstempel, Groß-/Kleinschreibung und Cursorgrenzen. |
| S10 | Stabile undurchsichtige Kontokennung ohne Telefonnummer. Versand bei ungeklärter Identität sperren. Lokale Daten nach Konto isolieren. |
| S11 | Nachrichtenarray beibehalten. Nicht verfügbare Historie und Timeout als 503 beziehungsweise 504 behandeln. Leere erfolgreiche Seite nur bei bestätigtem Ende des angefragten Bereichs. |
| S12 | Start, Reconnect, Rückkehr zur App, Cache-Wiederaufnahme und manuelle Aktualisierung teilen einen Abgleich. Parallele Aufrufe zusammenführen, bei Bedarf einmal nachholen. Kein periodisches Polling im stabilen Betrieb. |
| S13 | Pro Chat eine führende Map nach ID. Sortierte Ansicht bei Änderung invalidieren und bei Bedarf neu berechnen. Keine zweite dauerhaft gepflegte Reihenfolge. |
| S14 | Normale Funktionen in chat.ts, messages.ts und sync.ts koordinieren Stores und Dienste. Kein Dispatcher und kein separates Actions-Verzeichnis. Stores greifen weder aufeinander noch auf DOM oder HTTP zu. |
| S15 | LRU mit zehn Chats inklusive aktivem Chat. Inaktiv höchstens 50 neueste Nachrichten, 15 Minuten gültig. Aktiv 500 als weiches Limit. Ablauf beim Öffnen, Einfügen und Wechseln prüfen. |
| S16 | style.css beibehalten, fachlich gliedern und erst bei Bedarf aufteilen. |
| S17 | Sechs reproduzierbare Benchmarks aus P0 in P7 wiederholen. Funktionstests bleiben separat. Backend-Lasttests für SQLite und Medien folgen in R4/R5. |
| S18 | Neue und grundlegend geänderte Module in streng geprüftem TypeScript. Bestehendes JS behalten. Biome und Typprüfung in CI. Keine neuen Laufzeitbibliotheken erforderlich. |

## Verhalten an den Schnittstellen

### Nachrichten und Navigation

Der SSE-Service reicht Ereignisse an Fachfunktionen weiter. Diese gleichen lokale Versandbestätigungen ab, aktualisieren die führende Map, Vorschau, Sortierung und Lesestatus und prüfen danach die Regeln zum automatischen Chatwechsel. Wiederholte Events dürfen keine doppelten Einträge, Zähler oder Navigationsschritte erzeugen. Frühe Reaktionen, Bearbeitungen, Löschungen und Medienereignisse begrenzt vormerken. Ausstehende Outbox-Zeilen erst für die Darstellung ergänzen.

Der bestehende Dienst view-history verwaltet Übersicht, Chat, Galerie, Bildbetrachter, Suche und Einstellungen. Zurück, Vorwärts und Reload müssen auf Mobilgeräten und Desktop konsistent funktionieren. Bestehende Push-Links erhalten, neue Deep Links für Chats und Nachrichten bevorzugt als Fragmente verarbeiten und danach bereinigen. Picker und Fokus bleiben lokal.

Beim Wechsel Leseanker separat sichern. Ältere Positionen über die Context-API wiederherstellen. Ein alter Kontextausschnitt darf nie als aktuelle Vorschau gelten. Sichtbare und ungelesene Bereiche beim Kürzen schützen. Verworfene Nachrichten müssen wieder erreichbar sein.

Vor dem Anzeigen positionieren, ohne künstliche Wartezeit. Ladehinweis erst nach 150 ms, Cache ohne Animation, sonst höchstens 100 ms mit Rücksicht auf reduzierte Bewegung. Eingabe erst bei eindeutig aktivem Ziel freigeben. Kein Prefetching. Bei A–B–C dürfen alte Antworten C nicht verändern. Upload und Versand bleiben bei Chatwechsel aktiv.

### Synchronisation und Fehler

1. Kontozuordnung, Status, Einstellungen, Chatliste und Lesestände prüfen. Veraltete inaktive Vorschauen invalidieren.
2. Im aktiven Chat die neuesten 50 Nachrichten laden. Ohne belastbare Überschneidung mit dem zusammenhängenden lokalen Verlauf in Seiten bis 200 mit localOnly rückwärts laden. Cursor aus Zeitstempel und ID verwenden. Ein einzelnes Live-Ereignis innerhalb einer Lücke beweist keine Vollständigkeit.
3. Bei Stillstand oder fehlender Grenze kontrolliert neu aufbauen. Getrennte Bereiche nicht lückenlos darstellen. Keine Lesebestätigung über ungeklärte Lücken hinweg. Auch ältere Änderungen, Reaktionen, Löschungen und Medien im geladenen Bereich aktualisieren.
4. Zeitgleich eintreffende Live-Änderungen erhalten. Späte Antworten dürfen neuere Zustände nicht zurücksetzen. Bei Überlauf SSE neu verbinden und erneut abgleichen. Der Browserabgleich löst keine erneute MQTT- oder Push-Zustellung aus.
5. Kurze Seiten weiter paginieren. Verfügbare lokale Teilseiten ausliefern, anschließend bei Bedarf erneut laden. Ein leeres localOnly-Ergebnis bestätigt nur das lokale Ende. Bei 503/504 eine erneute Anfrage ermöglichen.

Normale lesende Anfragen maximal einmal, der gesamte Abgleich maximal zweimal zusätzlich bei vorübergehenden Fehlern versuchen. Keine verschachtelten Wiederholungen. Suche und schreibende Operationen nicht automatisch wiederholen. Outbox und EventSource behalten ihre eigene Wiederanlauflogik. Bewusste Abbrüche ignorieren. Gleiche Hinweise bündeln, Hintergrunddaten bei Fehler erhalten und HTML-Loginseiten trotz HTTP 200 erkennen.

### Kontoisolation

Kurzzeitige Unterbrechungen und Neustarts mit gleichem Konto erhalten lokale Daten. Nach erneuter Proxy-Anmeldung Identität prüfen. Beim Trennen Versand stoppen, alte Requests entwerten, Ansicht und temporäre Medien leeren. Bei anderem Konto getrennte Caches, Entwürfe, Lesepositionen und Outbox verwenden. Unzugeordnete Altbestände weder automatisch senden noch ungefragt löschen. Vor P5 Herkunft der Kontokennung, Grenzen für frühe Ereignisse und Umgang mit Altbeständen konkretisieren.

## Phasen und prüfbare Abnahme

Jede Phase setzt den abgenommenen Vorgänger voraus. Anwendung lauffähig halten, bestehende Funktionen prüfen, neue Logik testen und temporäre Adapter mit Entfernungstermin dokumentieren.

| Phase | Ergebnis | Abnahme |
|---|---|---|
| P0 | Go-Test korrigiert, Baseline B1–B6 | Go-Tests und Vet bestehen. Messskript, Rohdaten und bekannte Abweichungen liegen vor. |
| P1 | TypeScript, Biome, CI, API-Typen | Gemischter JS/TS-Build funktioniert ohne Go. Typfehler und kritische Vertragsabweichungen werden erkannt. |
| P2 | StoreController, API und Lebenszyklen | Keine doppelten Abos nach erneutem Einfügen. 502, Login-HTML, Timeout und Abbruch unterscheiden sich. Retry-Limits gelten. |
| P3 | AppStore, ChatStore und Navigation | A–B–C, Push-Links, Vorwärts/Zurück, Lesestatus über zwei Geräte, Hintergrund-Tab und Mirror-Modus funktionieren. |
| P4 | MessageStore und Fachfunktionen | Keine Duplikate bei frühem/spätem Echo. Elfter Chat, TTL, frühe Medien, gleichzeitige Zeitstempel, alte Leseposition und weiches Limit getestet. |
| P5 | REST-Abgleich, SSE-Überlauf, Historie und Kontoisolation | Bei 200 verpassten Nachrichten alle 200 genau einmal. Auch Neustart, Überschneidung mit Live-Eingang, 503/504 und Kontowechsel prüfen. Keine Fremdzustellung. |
| P6 | Rendering und Bereinigung | Bisherigen Test auf Mindestwartezeit durch Tests für schnelle und langsame Antworten ersetzen. Stabile Scrollposition mit Bildern und Zitaten. Alte Proxys, Event-Bus und Übergangsadapter entfernt. |
| P7 | Integration und Vergleich | B1–B6 unter vergleichbaren Bedingungen erneut messen. Abweichungen erklären. Reale WhatsApp-, MQTT- und Push-Prüfungen getrennt ausweisen. |

### Nachweise und Grenzen

B1 misst Chatwechsel mit und ohne Cache, B2 die Darstellung von 500 gemischten Nachrichten, B3 die Verarbeitung von 1.000 Live-Ereignissen, B4 den Speicherverlauf bei 100 Wechseln samt Galerie, B5 den Reconnect nach 200 fehlenden Nachrichten und B6 komprimierte Build-Größen und Abhängigkeiten. P0 dokumentiert den Istzustand. B5 muss als Regressionstest ab P5 auf Vollständigkeit bestehen.

Funktionstests verwenden node:test, happy-dom, Playwright und Go inklusive Race Detector. Umfangreiche Benchmarks separat ausführen. R0 liefert die Testgrundlage, R1 die Korrekturen zur Wiederherstellung, R3 die Lit-Bereinigung und R6 die Gesamtabnahme. Die allgemeine Backend-Aufteilung in R4 sowie Medienlimits und MQTT-/Push-Warteschlangen in R5 bleiben ausgeklammert.
