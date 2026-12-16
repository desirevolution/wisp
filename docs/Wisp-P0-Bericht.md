# Wisp P0 – Messbericht vom 16.12.2026

Ausgangsstand 618c769. Die einzige Änderung an vorhandenem Go-Code betrifft die beiden Rückgabewerte von SaveLive in internal/whatsapp/read_sync_test.go. Der neue Benchmark läuft separat. Die Produktionslogik blieb unverändert.

## Wichtigster Befund

In allen drei Reconnect-Durchläufen fehlten im DOM 150 von 200 neuen Nachrichten. Vor der Trennung waren a1 bis a50 geladen. Beim Wiederverbinden standen a1 bis a250 auf dem simulierten Server bereit. Die Oberfläche zeigte a1 bis a50 sowie a201 bis a250. Die Lücke a51 bis a200 bestand auch eine Sekunde nach Erscheinen von a250. Das zeigt eine unvollständige Ansicht. Der Versuch liefert keinen Hinweis auf Datenverlust in SQLite. In P5 müssen alle 200 neuen IDs genau einmal vorhanden sein.

## Referenzlauf

Zeiten als Median mit Minimum und Maximum. B1 umfasst sechs Werte je Zustand, B2, B3 und B5 jeweils drei unabhängige Seiten. B4 ist ein einzelner Verlauf. Die Rohdaten stehen in docs/p0-baseline.json.

| Messung | Ergebnis | Messgrenze |
|---|---|---|
| B1 Erstöffnung | 229 ms (224–230 ms) | Zwei erstmals geöffnete Chats je Seite, keine App-Startzeit |
| B1 Cache | 231 ms (228–235 ms) | Dieselben beiden Chats erneut geöffnet |
| B2 Verlauf | 347 ms (333–373 ms) | 500 Nachrichten, 100 Bild-Elemente mit demselben lokalen Testmotiv, 6803 Elemente unter #messages |
| B3 SSE | 396 ms (387–561 ms) | 1.000 Nachrichten für einen inaktiven Chat bis zur letzten Vorschau, Empfang über Chromium geprüft |
| B4 JS-Heap | 2.44 → 3.34 MiB | 100 Wechsel zwischen zwei Chats, zehn Galerieöffnungen, nach erzwungener Garbage Collection |
| B5 Reconnect | 182 ms (182–201 ms) | Bis a250 im DOM steht, einschließlich 100 ms SSE-Retry. Kein vollständiger Abgleich |
| B6 Build | 208989 Byte, gzip 58039 Byte | HTML, CSS und JS einzeln per Node gzipSync komprimiert. Einzige direkte Laufzeitabhängigkeit ist Lit 3.3.3 |

B1 und B2 messen ab programmatischem Klick bis zum nächsten Animationsframe nach Ende der Chatvorbereitung und Vorhandensein der letzten ID. Das schließt die bisherige Mindestwartezeit ein. Bilddekodierung und Animationsende werden nicht abgewartet. B3 bewertet die Aktualisierung der Seitenleiste, keinen aktiven Verlauf mit 1.000 gerenderten Zeilen.

## Speicherverlauf

| Wechsel | JS-Heap in MiB | DOM-Knoten laut Chromium | Listener |
|---|---|---|---|
| 0 | 2.44 | 3631 | 435 |
| 25 | 3.05 | 4904 | 437 |
| 50 | 3.22 | 6154 | 437 |
| 75 | 3.25 | 7404 | 437 |
| 100 | 3.34 | 8654 | 437 |

Der Anstieg der Knotenzahl verdient eine Prüfung in P6 mit einem Heap-Snapshot und einem Vergleichslauf ohne Galerie. Die Zähler umfassen auch vom Browser gehaltene Knoten. Die Messung allein belegt kein Speicherleck.

## Prüfung und Wiederholung

npm run check bestand inklusive 53 JS-Tests, sechs DOM-Suiten, neun Browser-Suiten, Go-Tests, Vet, Race-Tests der sechs konfigurierten Pakete und Linux-Builds für amd64 und arm64. Die Simulation nutzt HTTP und SSE über Loopback. Keine echten WhatsApp-, MQTT-, Push- oder Docker-Laufzeittests.

Linux x86_64, Go 1.26.10, Node 24.24.0, Chromium 158.0.8127.0 headless, 1280 × 800, Service Worker deaktiviert. Im entpackten Projekt mit installiertem Chromium ausführen. WISP_CHROME kann bei installiertem Playwright-Browser entfallen.

```sh
npm ci
export WISP_CHROME=/usr/bin/chromium
npm run check
node tests/p00.mjs > p0-local.json
```

Der Benchmark misst den aktuellen Build in public. Alternativ vor dem Benchmark npm run build ausführen. B5 protokolliert die Lücke in P0 bewusst als Messwert. Die regulären Tests decken diesen Fall bislang nicht ab. Der abschließende Messlauf erfolgte nach den Build- und Testjobs. Bei einem Vergleich Browser, Testdaten und Messbedingungen konstant halten.
