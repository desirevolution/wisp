# Wisp R2 – P6

Der Chat erscheint nach dem ersten positionierten Layout. Nur die Ladeanzeige wartet 150 ms. Ein vorbereiteter Cache-Treffer erscheint ohne Animation. Bei neu geladenen Chats dauert die Überblendung 100 ms und entfällt bei reduzierter Bewegung. Fehler geben die Wiederholung direkt frei.

Die Nachrichtenliste, der Composer und die Einstellungen nutzen die reaktiven Lit-Eigenschaften. Eine laufende Reaktion erhält einen neuen Set-Verweis, damit Lit beide Zustandswechsel erkennt. Der neue EventSource-Dienst ruft die Handler direkt auf. Das separate Frontend-Ereignissystem entfällt.

Die Browserprüfung verzögert beim erneuten Öffnen nach einem Fehler die relevanten Timer auf fünf Sekunden. Der Chat muss davor sichtbar sein. Ein weiterer Test hält die Antwort zurück und prüft den verzögerten Ladehinweis, den gesperrten Composer und die Position der ersten sichtbaren Ansicht. Weitere Fälle decken Cache, schnelle Wechsel, Zurück, spätes Laden von Bildern und reduzierte Bewegung ab.

Für den Frontend-Test nach npm ci die Befehle npm run check:types, npm test, npm run test:dom, npm run build und npm run test:browser in dieser Reihenfolge ausführen. Die Browserprüfungen verwenden simulierte Antworten. Der vollständige Benchmarkvergleich folgt in P7.
