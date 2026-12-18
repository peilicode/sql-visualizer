# Demo starten

Die Demo ist eine reine Webseite. Sie braucht **kein Java, keine Datenbank und keine Installation** –
nur einen Browser (Chrome, Edge oder Safari) und einen einfachen Webserver.

## Am einfachsten: online

Die Demo läuft online unter **<https://peilicode.github.io/sql-visualizer/>** – nichts installieren, einfach öffnen (auch am Handy oder iPad).
Sie wird bei jeder Änderung im Repository automatisch aktualisiert. Die folgenden Abschnitte braucht
nur, wer die Demo auf dem eigenen Rechner starten will (z. B. ohne Internet).

## Warum nicht einfach `index.html` doppelklicken?

Browser blockieren aus Sicherheitsgründen das Nachladen von Dateien, wenn eine Seite direkt von der
Festplatte (`file://…`) geöffnet wird. Die Demo lädt ihre Beispiele aber nach. Deshalb braucht es einen
kleinen Webserver – Python bringt einen mit.

## Mit Python (macOS, Linux, Windows)

```bash
cd frontend
python3 -m http.server 8000
```

Unter Windows heißt der Befehl oft `py -m http.server 8000`.
Dann <http://localhost:8000> im Browser öffnen. Beenden mit <kbd>Strg</kbd>+<kbd>C</kbd>.

## Mit VS Code

Erweiterung „Live Server“ installieren, im Ordner `frontend` die `index.html` öffnen und unten rechts auf
„Go Live“ klicken.

## Auf GitHub Pages

Sobald das Repository öffentlich ist, kann der Ordner `frontend/` direkt über GitHub Pages veröffentlicht
werden. Dann reicht ein Link.

## Bedienung

| Element | Was es tut |
|---|---|
| Themen (Alle, SELECT-Grundlagen, JOIN, …) | Zeigen nur die Beispiele dieses Themas; „Fehlerbeispiele“ zeigt alle Beispiele mit Oracle-Fehler. Die Auswahl bleibt beim nächsten Öffnen erhalten. |
| Beispiel | Wählt eine vorbereitete Abfrage aus (nach Thema gruppiert); darunter steht „Wozu?“: wofür das Beispiel gut ist |
| Ausführen | Spielt die Abfrage (neu) ab |
| ▶ / ⏸ | Abspielen / Pause |
| ‹ › | Einen Schritt zurück / vor |
| ⏮ | Zurück zum Anfang |
| FROM, WHERE, … | Direkt zu diesem Schritt springen |
| Tempo | 0,5× bis 2× |

**Link auf einen Schritt:** Die Adresse ändert sich beim Durchklicken, z. B.
`…/#schule/04-fetch-first.json@5`. Diesen Link kann man weitergeben – er öffnet direkt Schritt 5.

**Eigene Abfragen:** Im Demo-Modus kann man das SQL zwar ändern, abgespielt werden aber nur die
vorbereiteten Beispiele. Eigene Abfragen brauchen das lokale Backend mit Oracle-Verbindung
(späterer Meilenstein).

Wer im Betriebssystem „Bewegung reduzieren“ eingeschaltet hat, sieht die Schritte ohne Animation.
