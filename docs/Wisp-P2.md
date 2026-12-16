# Wisp R2 · P2 – Stores, Lit und API

P2 baut auf dem Quellstand P1 auf. Go-Code, Datenbankschema, Abhängigkeiten und Versandwarteschlange bleiben unverändert.

## Verwendung

- Der bestehende AppStore delegiert an Store aus frontend/src/core/store.ts. Abonnenten erhalten eine Benachrichtigung ohne Nutzdaten und lesen den aktuellen Zustand beim Rendern. subscribe liefert die Abmeldung. Der bisherige AppStore ist bis zur Migration in P3/P4 die Brücke zu den bestehenden Ansichten.
- StoreController registriert sich beim Lit-Host und übernimmt Anmeldung, Abmeldung und Aktualisierung nach einer Unterbrechung. Die Lit-Integration ist in tests/store.dom.mjs mit einem echten LitElement geprüft. Die produktiven Komponenten werden bei ihrer fachlichen Migration angeschlossen. Ein pauschales Abo der gesamten App entfällt.
- ViewRequest.start() bricht den vorigen Vorgang derselben Instanz ab. Das zurückgegebene Signal dient zugleich als Identität der Anfrage. Nach asynchroner Arbeit vor dem Schreiben in die Ansicht auf Abbruch prüfen. Chatwechsel, Navigation in einen Nachrichtenkontext, Galerie, globale Suche und Chat-Auswahl nutzen diese Grundlage. Die Suche im Chat hat bereits einen eigenen Controller.
- apiJson aus frontend/src/lib/api.ts meldet abort, timeout, auth, http, network oder invalid-response. HTTP-Status und JSON-Fehlerkörper bleiben bei HTTP-Fehlern verfügbar. HTTP 401 und erfolgreiche HTML-Antworten an JSON-Endpunkten weisen auf eine mögliche abgelaufene Anmeldung hin. Ein 403 mit JSON bleibt ein fachlicher Fehler.
- Standardmäßig gelten 90 Sekunden je Versuch, damit auch historische Anfragen Zeit haben. Der Medien-Retry nutzt 25 Sekunden. Vorübergehende Netzwerkfehler, Zeitüberschreitungen und 408, 500, 502, 503 oder 504 erlauben bei GET einen weiteren Versuch nach 200 ms. Such- und Chat-Auswahlanfragen sowie schreibende Anfragen werden nicht automatisch wiederholt. Ein übergebener AbortSignal-Abbruch beendet auch die Wartezeit.
- Bei der späteren zentralen Synchronisation retry auf false setzen, damit nur die Synchronisation über ihr Gesamtbudget entscheidet. Outbox und Push-Registrierung behalten ihre eigenen Transportregeln.

## Prüfung und Abgrenzung

npm run check führt die bestehenden Prüfungen sowie die neuen API-, Galerie-, Verlaufs- und Store-Tests aus. Der Browser-Test für den manuellen Wiederholungsbutton erzwingt zwei 502-Antworten und prüft die Zahl der Anfragen, bevor er den Button betätigt.

Leere lokale Nachrichtenseiten in Form von JSON null werden an den betroffenen Lesestellen wie leere Listen verarbeitet. Die Unterscheidung zwischen tatsächlichem Verlaufsende und fehlgeschlagener WhatsApp-Abfrage benötigt P5. Auch die in P0 beobachtete Reconnect-Lücke bleibt bis P5 offen. Der DOM-Speicherverlauf wird in P6 untersucht. Reale WhatsApp- und Proxy-Sitzungen sind durch die simulierten Antworttests nicht abgedeckt.
