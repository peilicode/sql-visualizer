# Backend starten (eigene Abfragen gegen Oracle)

Mit dem lokalen Backend laufen deine **eigenen SELECT-Abfragen** gegen deine Oracle-Datenbank – Schritt für
Schritt auf der Bühne, genau wie die Demo-Beispiele.

## Was du brauchst

- **Java 21** (JDK). Prüfen: `java -version` muss `21` zeigen. Installieren z. B. mit Eclipse Temurin 21.
- Eine **Oracle-Datenbank**, auf die du mit Benutzer und Passwort zugreifen darfst, z. B.:
  - Oracle Free auf deinem Rechner (Docker/Podman), Service-Name meist `FREEPDB1`
  - die Datenbank deiner Schule
- Optional die Beispieltabellen: die Skripte in `data/oracle/` in deinem Schema ausführen (siehe README).

## Starten

```bash
./start.sh        # macOS / Linux
start.cmd         # Windows
```

- Beim ersten Start lädt Gradle die Bibliotheken aus dem Internet (einige Minuten).
- Danach öffnet sich der Browser mit `http://127.0.0.1:8421/#token=…`. Der Link gilt nur für diesen Start.
  Falls sich kein Browser öffnet: Den Link aus dem Startfenster kopieren.
- Beenden: im Startfenster **Strg+C**.

Lädst du die Seite neu, ist der Schlüssel weg (er steht absichtlich nur im Arbeitsspeicher). Öffne dann den Link
aus dem Startfenster noch einmal.

## Verbinden

Im Feld „Verbindung zu Oracle“: Host, Port (meist 1521), Service-Name, Benutzer, Passwort → „Verbinden“.
Danach führt „Ausführen“ deine Abfrage in Oracle aus. Die Beispiele aus der Liste kannst du weiterhin ansehen.

## Was passiert mit meiner Abfrage?

1. Das Backend prüft: genau **eine** Anweisung, und sie beginnt mit `SELECT` (oder `WITH`). Sonst lehnt es ab.
2. Es öffnet eine **nur lesende Transaktion** (`SET TRANSACTION READ ONLY`) und führt die Abfrage aus.
3. Für die Bühne führt es Teilabfragen aus: FROM, jeden JOIN, WHERE, GROUP BY, HAVING, SELECT, ORDER BY.
   Daraus entstehen die Schritte. Am Ende vergleicht es die Schritte mit dem echten Ergebnis von Oracle.
4. Zum Schluss: `ROLLBACK`. Es wird nichts geändert.

Grenzen: höchstens 500 Zeilen pro Teilabfrage, 10 Sekunden pro Teilabfrage, höchstens 3 Tabellen pro JOIN.

## Was die Bühne (noch) nicht Schritt für Schritt zeigt

UNION/INTERSECT/MINUS, WITH, Unterabfragen im FROM, Sichten (Views), analytische Funktionen (`OVER`),
ROWNUM/CONNECT BY, ROLLUP/CUBE, NATURAL JOIN, OFFSET/WITH TIES. Solche Abfragen laufen trotzdem: Du siehst das
Ergebnis und einen Hinweis.

## Sicherheit

- Das Backend hört nur auf `127.0.0.1` (nicht im Netzwerk erreichbar).
- Jede Anfrage braucht den zufälligen Schlüssel aus dem Link; fremde Webseiten werden abgewiesen.
- Das Passwort wird nur zum Verbinden verwendet und danach verworfen: nicht gespeichert, nicht protokolliert,
  nie in einer Fehlermeldung.
- Achtung: Eine SELECT-Abfrage kann Funktionen aufrufen. Eine selbst geschriebene Funktion mit
  `PRAGMA AUTONOMOUS_TRANSACTION` könnte trotzdem etwas ändern. Das ist bei Schul-Schemas unüblich.
