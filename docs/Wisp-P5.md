# Wisp R2 – P5

## Wiederverbinden

Beim Start, nach Wiederverbinden, bei Rückkehr zum Tab und über **Settings → Refresh** prüft Wisp den Kontostatus, die Konfiguration, die Chats und den Lesestand. Parallele Aufrufe teilen sich einen laufenden Abgleich und lösen höchstens einen weiteren Durchlauf aus. Bei vorübergehenden Fehlern gibt es bis zu zwei Wiederholungen pro Durchlauf. Im stabilen Betrieb läuft kein Abfrageintervall.

Im aktuellen Chat dient die letzte bestätigte REST-Nachricht als Grenze. Auf die neuesten 50 Nachrichten folgen lokale Seiten mit bis zu 200 Zeilen. Der Cursor kombiniert Zeit und ID. Wisp prüft auch den älteren geladenen Bereich auf Änderungen. Ein Live-Ereignis allein schließt keine Lücke. Fehlt bei Seitenende oder ausbleibendem Fortschritt die bestätigte Grenze, baut Wisp die Ansicht aus der jüngsten Seite neu auf. Bis zum Abgleich bleiben Lesebestätigungen gesperrt.

Eine überfüllte SSE-Warteschlange beendet die betroffene Verbindung. MQTT und Push behalten ihre eigenen Warteschlangen. Ein Browserabgleich sendet keine Nachrichten erneut an diese Dienste.

## Kontowechsel und Update

Frontend und Backend gemeinsam installieren. Bereits offene Tabs anschließend neu laden. Text, Bilder und Reaktionen erfordern jetzt den Header `X-Wisp-Account` mit der Kennung aus `whatsapp.account`. Details stehen in `docs/api-contract.md`.

Die Kennung bleibt bei gleicher Datenbank und gleichem WhatsApp-Konto stabil. Die lokale Datenbank enthält den geheimen Schlüssel. Eine neue Datenbank erzeugt neue Kennungen. Altbestände ohne Zuordnung bleiben erhalten und werden weder geladen noch versendet. Es gibt keine automatische Migration.

Ein explizites Trennen verwirft den temporären Browserzustand. Beim nächsten Anmelden stehen gespeicherte Entwürfe und fehlgeschlagene Versandaufträge nur dem zugehörigen Konto zur Verfügung. Bereits an WhatsApp übermittelte Nachrichten lassen sich durch Abbruch im Browser nicht zurückholen.

**Betriebsgrenze** — Die SQLite-Historie und die serverseitigen Medien gehören weiter zur Installation. Für getrennte Nutzer jeweils eine eigene Instanz mit eigenem Datenverzeichnis betreiben.

## Abnahme

Nach `npm ci` prüft `npm run check` auch den B5-Fall. Nach einem Frontend-Build lässt sich dieser mit `node tests/reconnect.mjs` separat wiederholen. Die Prüfung erwartet 50 bisherige und 200 nachgeladene Nachrichten ohne doppelte IDs.

Die Tests verwenden simulierte WhatsApp-Antworten. Vor dem produktiven Einsatz mit einem Testkonto die Verbindung unterbrechen, Nachrichten auf einem zweiten Gerät senden, Wisp neu starten, die Verbindung wiederherstellen und die Lesebestätigungen auf beiden Geräten vergleichen. MQTT, Push und die erneute Proxy-Anmeldung separat mit der eigenen Umgebung prüfen.
