# Wisp R2 · P3 – AppStore, ChatStore und Navigation

Der Quellstand baut auf P2 auf. Für P3 gibt es keine Änderung an Go, SQLite, API-Formaten oder Laufzeitabhängigkeiten.

## Zuständigkeiten

- AppStore hält WhatsApp-Verbindung, Sende- und Mirror-Berechtigungen, Lesemodus, Versionsinformationen, Push- und Installationszustand. Unvollständige Konfigurationsereignisse bewahren Felder, die im Ereignis fehlen.
- ChatStore hält Chatliste, bekannte Namen, Vorschauen, Stummschaltung, Lesesequenzen und Ungelesen-Zähler. Er akzeptiert nur neuere Chat-Versionen. Sobald ein Serverzähler vorliegt, überschreiben lokale Zählversuche diesen Wert nicht mehr. Die Ansicht blendet geschlossene Chats aus. Stummgeschaltete Chats behalten ihren Zähler, erhöhen aber den Zähler im Tabtitel nicht.
- Der History-Dienst hält die aktuell dargestellte Route mit Chat-ID, Ansicht, Galerieauswahl und Bild. Browser-History-Einträge beschreiben das Navigationsziel. Der Read-Tracker liest die aktuelle Auswahl bei Bedarf aus der Route.
- Chatliste und Verbindungsanzeige abonnieren den jeweils zuständigen Store über den Lit StoreController. Beim Austausch der Quelle und Entfernen der Komponente wird das alte Abo beendet. Die vier State-Proxys aus P2 entfallen.
- Die Nachrichtenliste und der Cache verbleiben bis P4 in der Anwendungslogik. Auch das bisherige SSE-Verhalten, der begrenzte Abgleich nach Reconnect und die Mindestladezeit bleiben vorerst bestehen.

## Navigation und Abnahme

Beim Start verarbeitet Wisp bestehende Push-Links wie /?chat=c&message=m1 sowie /#chat=c&message=m1. Die Parameterwerte müssen URL-kodiert sein. Nach Übernahme verschwinden die Zielparameter aus der sichtbaren Adresse. Andere Parameter bleiben bestehen. Die Einstellungen erhalten einen History-Eintrag, damit Zurück zum vorherigen Chat führt.

Für die automatisierten Prüfungen mit Node 24, Go und installiertem Chromium npm ci und npm run check ausführen. Die neuen Tests prüfen die Zustandsübergänge, verspätete Vorschauen, die Trennung von lokalem und serverseitigem Lesestatus, den Wechsel der Controller-Quelle, beide Link-Formate und die Einstellungen mit Zurück und Vorwärts.

Manuelle Gegenprobe mit zwei Browserprofilen und demselben Wisp-Konto

1. Einen Chat mit ungelesenen Nachrichten in Profil A öffnen. In Profil B den bestätigten Lesestand und den Tabtitel kontrollieren.
2. In B stummschalten und in A das Symbol prüfen. Im Hintergrund darf eine neue Nachricht nicht allein durch einen Tabwechsel als gelesen bestätigt werden.
3. Schnell zwischen drei Chats wechseln. Danach die Einstellungen öffnen und mit Zurück, Vorwärts und erneut Zurück navigieren. Der zuletzt gewählte Chat muss sichtbar bleiben.
4. Eine Galerie öffnen, neu laden und zurück zum Chat wechseln. Im Mirror-Modus müssen die Sendeaktionen verborgen bleiben.

Die Browser-Suiten verwenden simulierte Antworten. Eine echte Geräte- und WhatsApp-Abnahme steht aus.
