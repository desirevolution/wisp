# Wisp P7 – Integration und Vergleich vom 16. Dezember 2026

Nach der Wiederverbindung waren in allen drei Durchläufen die 250 erwarteten IDs genau einmal in der richtigen Reihenfolge vorhanden. P0 zeigte nur 100 davon. Die 150 fehlenden Nachrichten waren eine Lücke in der Ansicht. Ein Datenverlust in SQLite wurde dabei nicht festgestellt.

## Ergebnisse

Zeitangaben zeigen den Median und in Klammern Minimum und Maximum in Millisekunden. P0 ist die archivierte Referenz. Die mittlere Spalte zeigt die erneute Messung vor der Korrektur des DOM-Wachstums.

| Test | P0 | P6 | P7 |
|---|---:|---:|---:|
| B1 Erstöffnung | 229 ms (224–230) | 47 ms (39–50) | 47 ms (42–53) |
| B1 Cache | 231 ms (228–235) | 48 ms (45–48) | 47,5 ms (45–49) |
| B2 500 Nachrichten | 347 ms (333–373) | 170 ms (154–176) | 197 ms (156–283) |
| B3 1.000 Live-Ereignisse | 396 ms (387–561) | 174 ms (164–186) | 191 ms (148–215) |
| B4 JS-Heap in MiB | 2,44 → 3,34 | 2,46 → 3,39 | 2,46 → 3,31 |
| B4 DOM-Knoten nach 100 Wechseln | 8654 | 8670 | 3670 |
| B5 letzte ID sichtbar im DOM | 182 ms (182–201) | 186 ms (182–196) | 182 ms (181–293) |
| B5 fehlende IDs | 150 | 0 | 0 |
| B6 Byte | 208989 | 215124 | 215308 |
| B6 gzip in Byte | 58039 | 61198 | 61254 |

Bei B2 und B3 lagen die Mediane in P7 über P6. Die Messbereiche überschneiden sich. Drei Durchläufe reichen nicht aus, um die Unterschiede der DOM-Korrektur zuzuschreiben. Bei B1 ist der Cache-Vorteil in diesem lokalen Test ohne simulierte Netzwerklatenz nicht messbar.

B1 umfasst sechs Messungen je Zustand. B2, B3 und B5 basieren jeweils auf drei Seiten. B1 und B2 enden einen Frame nach der Positionierung. Der Wegfall der festen Wartezeit von 150 ms erklärt einen großen Teil der Verbesserung. Die Bilddekodierung und das Ende der Animation zählen nicht zur Messung. B2 enthält 100 Bilder mit demselben Testmotiv. B3 prüft die Vorschau eines inaktiven Chats und den Empfang aller Ereignisse. B5 enthält 100 ms Wiederverbindungsverzögerung. Die Prüfung aller IDs erfolgt eine Sekunde nach dem Auftauchen der letzten ID.

B4 misst nach erzwungener Speicherbereinigung bei zwei Chats und zehn Galerieöffnungen. Die folgenden Werte stammen aus einem einzelnen Lauf. Die Anzahl der Knoten und die Größe des JS-Heaps sind unterschiedliche Messgrößen.

| Wechsel | Kindknoten der Liste | DOM gesamt | Listener | Heap in MiB |
|---|---:|---:|---:|---:|
| 0 | 259 | 3647 | 425 | 2.46 |
| 25 | 259 | 3670 | 427 | 3.07 |
| 50 | 259 | 3670 | 427 | 3.19 |
| 75 | 259 | 3670 | 427 | 3.24 |
| 100 | 259 | 3670 | 427 | 3.31 |

Ein Kontrolllauf ohne Galerie hielt die Liste über 300 Wechsel bei 259 Kindknoten und das Dokument bei 3.647 Knoten. Der Heap stieg von 2,46 auf 3,12 MiB. Der lineare Knotenzuwachs ist behoben. Die Messung belegt keinen dauerhaft konstanten Speicherverbrauch.

B6 summiert HTML, CSS und JavaScript, einzeln per gzipSync komprimiert. Die zusätzlichen Funktionen für Abgleich, Kontotrennung und Zustandsverwaltung erhöhen die Paketgröße. Lit bleibt die einzige direkte Laufzeitabhängigkeit.

## Kritische Durchsicht

Die wichtigste Bereinigung in P7 betrifft den Lebenszyklus der Nachrichtenliste. Beim Wechsel zwischen zwei Chats mit je 50 Nachrichten stieg die Anzahl der direkten Kindknoten von 259 auf 5.259. Die Anzahl der Elemente im Dokument blieb bei 860. Die zusätzlichen Knoten waren beim bloßen Zählen sichtbarer Elemente unsichtbar. P7 bindet den äußeren Lit-Block über keyed an die Chat-ID. Innerhalb desselben Chats bleibt repeat mit der Nachrichten-ID erhalten. Der DOM-Test vergleicht auch die Identität der ersten Zeile nach einer Aktualisierung.

### Sinnvolle nächste Schritte

1. **Frontend** — In wisp-app.js laufen auf 824 Zeilen Navigation, Darstellung, Kontowechsel und Abgleich zusammen. Zuerst die Koordination des Abgleichs nach services/sync.ts verschieben. Dort sind Wiederholungen und Seitenabruf bereits implementiert. Den Abbruch beim Chatwechsel und die Sperre von Lesebestätigungen zusammen testen.
2. **Live-Ereignisse** — ChatStore.preview benachrichtigt bereits die abonnierte Chatliste. Zusätzlich aktualisiert der Nachrichtenhandler die Liste und den Kopfbereich auch bei Eingängen in anderen Chats. Vor dem Entfernen expliziter Updates den Tabtitel, Suche und Stummschaltablauf getrennt absichern. B3 misst nur zwei Chats. Bei großen Listen erst einen repräsentativen Test ergänzen.
3. **Backend** — In internal/whatsapp/client.go liegen Verbindungsaufbau, Verlauf und Medienabruf zusammen. Für R4 die vorhandenen Medienmethoden zunächst im selben Paket in eine eigene Datei verschieben. Dabei die gemeinsame Sperre für parallele Downloads erhalten. Eine neue Dienstschicht ist dafür unnötig.
4. **Betrieb** — Der Browser trennt Entwürfe und Versandaufträge je Konto. SQLite und Mediendateien bleiben installationsbezogen. Für getrennte Nutzer eigene Instanzen und Datenverzeichnisse einsetzen. Vor einem Mehrkontobetrieb wäre eine eigene Datenmigration erforderlich.

Für diese Messwerte sehe ich keinen Anlass, ein weiteres Frontend-Framework einzuführen. Vor einer Virtualisierung sollte ein Test mit längeren aktiven Verläufen und unterschiedlichen realen Bildern stehen.

## Abnahme und Reproduktion

Linux x86_64, Node 24.24.0, Go 1.26.10, Chromium 158.0.8127.0 headless, 1280 × 800, Service Worker deaktiviert. Die Rohdaten liegen in docs/p0-baseline.json, docs/p7-before.json, docs/p7-results.json und docs/p7-300.json. Der Zusatzlauf verwendet nur B4 mit 300 Wechseln und ohne Galerie. Für den Standardlauf im Projektverzeichnis ausführen.

```sh
npm ci
export WISP_CHROME=/usr/bin/chromium
npm run check
node tests/p00.mjs > p7-local.json
```

- Frontend und Backend wurden automatisch geprüft. Die Linux-Builds für amd64 und arm64 wurden kompiliert. Docker-Starts auf Zielhardware stehen aus.
- WhatsApp wurde mit simulierten Antworten geprüft. Kopplung und Versand auf einem echten Gerät stehen aus.
- MQTT wurde mit dem Paho-Client gegen einen lokalen Testbroker geprüft. Der eigene Broker steht aus.
- Push wurde mit Testantworten geprüft. Die Zustellung an ein echtes Gerät steht aus.
