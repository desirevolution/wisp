# Wisp R2 – P4

## Nachrichten und Leseposition

Der MessageStore hält pro Chat eine Map mit der Nachrichten-ID als Schlüssel. Eine sortierte Ansicht entsteht erst bei Bedarf. Verlauf, Vorschau und Lesestatus vergleichen Zeitstempel und bei Gleichstand die ID in derselben Reihenfolge wie SQLite. Die Outbox ergänzt ausstehende Nachrichten für die Anzeige und entfernt bestätigte Textzeilen, sobald die Servernachricht vorliegt.

Beim Wechsel merkt sich Wisp die erste sichtbare Nachricht samt Abstand zum oberen Rand. Die zehn zuletzt verwendeten Chats einschließlich des aktiven Chats bleiben im Speicher. Inaktive Chats behalten maximal 50 aktuelle Nachrichten für 15 Minuten. Ein isolierter Suchtreffer gilt nie als aktuelle Vorschau. Fehlt der Leseanker, prüft Wisp den Kontext und lädt den zusammenhängenden lokalen Verlauf bis zum Anker nach. Bei weit zurückliegenden Positionen kann das mehrere Anfragen erfordern.

Die Grenze von 500 aktiven Nachrichten ist weich. Beim Live-Eingang am unteren Ende kann Wisp kürzen. Während des Lesens oder Nachladens darf der Verlauf größer bleiben. Ältere Zeilen bleiben über den Cursor erreichbar.

## Entscheidungen und Grenzen

Für frühe Änderungen werden bis zu 500 Nachrichtenkennungen mitsamt dem letzten bekannten Änderungsstand vorgemerkt. Zusätzlich merkt sich Wisp die letzten 500 Live-Kennungen, damit auch ungeöffnete Chats bei wiederholten Ereignissen den lokalen Zähler nur einmal erhöhen. Beide Grenzen gelten über alle Chats hinweg. Nach Verdrängung greifen die vorhandenen Nachrichten und der Serverzustand. Diese Zwischenspeicher liegen nur im Arbeitsspeicher.

Die bestehenden Dienste koordinieren weiter HTTP, Anzeige und Navigation. Der vollständige Abgleich nach Verbindungsabbrüchen und die Kontotrennung folgen in P5. Die bisherige Wartezeit beim Öffnen bleibt bis P6 erhalten.

## Prüfung

Mit Node 24, Go und Chromium zuerst `npm ci`, dann `npm run check` ausführen. Go und Frontend lesen dieselben Grenzfälle aus `internal/store/testdata/message-order.json`. Der Browsertest lädt eine ältere Seite nach, wechselt den Chat und prüft beim Zurückkehren die Position mit weniger als zwei Pixeln Abweichung sowie 60 eindeutige Zeilen.

Für die manuelle Abnahme einen längeren Chat auf einem echten Gerät öffnen, ältere Nachrichten nachladen und eine Textstelle merken. Während des Lesens eine Nachricht auf einem zweiten Gerät bearbeiten, eine Reaktion hinzufügen und ein Bild senden. Nach einem Chatwechsel die Textstelle, das Bild und den Zähler prüfen. Die automatisierten Browserprüfungen verwenden simulierte Antworten.
