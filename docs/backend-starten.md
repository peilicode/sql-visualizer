# Backend starten (eigene Abfragen gegen Oracle)

Mit dem lokalen Backend laufen deine **eigenen Anweisungen** (SELECT, INSERT, UPDATE, DELETE, CREATE/ALTER/DROP
für Tabellen und Indizes) gegen deine Oracle-Datenbank – Schritt für Schritt auf der Bühne bzw. im Schema,
genau wie die Demo-Beispiele.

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

Beim Start öffnet sich das Fenster „Verbindung zu Oracle“ (sonst oben rechts auf **„Login“** klicken):
Host, Port (meist 1521), Service-Name, Benutzer, Passwort → „Verbinden“. Danach zeigt der Knopf oben rechts
„Verbunden: …“. Ein Klick darauf öffnet das Fenster wieder – zum Trennen oder um eine andere Datenbank zu nehmen.
Danach führt „Ausführen“ deine Abfrage in Oracle aus. Die Beispiele aus der Liste kannst du weiterhin ansehen.

## Was passiert mit meiner Anweisung?

Das Backend führt immer genau **eine** Anweisung aus (ohne `;` dazwischen). PL/SQL-Blöcke, `TRUNCATE`,
`GRANT`, `COMMIT` usw. lehnt es ab.

**SELECT**
1. Es öffnet eine **nur lesende Transaktion** (`SET TRANSACTION READ ONLY`) und führt die Abfrage aus.
2. Für die Bühne führt es Teilabfragen aus: FROM, jeden JOIN, WHERE, GROUP BY, HAVING, SELECT, ORDER BY.
   Daraus entstehen die Schritte. Am Ende vergleicht es die Schritte mit dem echten Ergebnis von Oracle.
3. Zum Schluss: `ROLLBACK`.

**INSERT, UPDATE, DELETE (Probelauf)**
1. Es merkt sich die Zeilen der Tabelle, führt deine Anweisung **wirklich** aus und vergleicht danach, welche
   Zeilen neu, geändert oder gelöscht sind.
2. Verletzt eine Zeile eine Regel (PK, UNIQUE, FK, CHECK, NOT NULL), führt es die Anweisung Zeile für Zeile
   noch einmal aus, um die schuldige Zeile zu finden. Oracle nimmt dann die ganze Anweisung zurück.
3. Zum Schluss: `ROLLBACK` – die Tabelle ist wieder wie vorher.
4. **Wirklich speichern:** Kreuz „Wirklich speichern (COMMIT)“ an. Nach dem Probelauf fragt ein Dialog, ob die
   angezeigte Anzahl Zeilen gespeichert werden soll. Nur mit „Ja, speichern“ läuft die Anweisung noch einmal und
   wird mit `COMMIT` gespeichert. Das Häkchen gilt immer nur für einen Durchlauf.
5. **Achtung:** Trigger laufen beim Probelauf mit, und Sequenzen (`NEXTVAL`) werden dabei verbraucht. Das nimmt
   `ROLLBACK` nicht zurück.

**CREATE TABLE, ALTER TABLE, CREATE INDEX, DROP TABLE, DROP INDEX**
1. Zuerst zeigt ein Dialog, was passiert: Schema, Objektname, bei DROP TABLE auch die Anzahl der Zeilen und
   Tabellen, die darauf verweisen.
2. Erst nach „Ja, ausführen“ läuft die Anweisung – **sofort und dauerhaft** (Oracle macht bei DDL automatisch
   ein COMMIT).
3. Die Schema-Ansicht baut die Tabelle Schritt für Schritt auf (Spalten, dann jede Regel) bzw. zeigt, was
   gelöscht wird.

Möglich sind: `CREATE TABLE`, `ALTER TABLE … ADD` (Spalten und Regeln), `ALTER TABLE … DROP CONSTRAINT`,
`CREATE INDEX`, `DROP TABLE` (auch `CASCADE CONSTRAINTS`, `PURGE`), `DROP INDEX`.

Grenzen: höchstens 500 Zeilen pro Teilabfrage, 10 Sekunden pro Teilabfrage, höchstens 3 Tabellen pro JOIN.
Bei Tabellen mit mehr als 500 Zeilen zeigt die Bühne bei DML nur die betroffenen Zeilen und ein paar andere.

## Was die Bühne (noch) nicht Schritt für Schritt zeigt

UNION/INTERSECT/MINUS, WITH, Unterabfragen im FROM, Sichten (Views), analytische Funktionen (`OVER`),
ROWNUM/CONNECT BY, ROLLUP/CUBE, NATURAL JOIN, OFFSET/WITH TIES. Solche Abfragen laufen trotzdem: Du siehst das
Ergebnis und einen Hinweis.

Bei DML: `MERGE`, `INSERT ALL`, `RETURNING`, `LOG ERRORS`, Views oder Synonyme als Ziel – hier siehst du nur,
wie viele Zeilen betroffen sind (im Probelauf wieder zurückgenommen).

## Sicherheit

- Das Backend hört nur auf `127.0.0.1` (nicht im Netzwerk erreichbar).
- Jede Anfrage braucht den zufälligen Schlüssel aus dem Link; fremde Webseiten werden abgewiesen.
- Das Passwort wird nur zum Verbinden verwendet und danach verworfen: nicht gespeichert, nicht protokolliert,
  nie in einer Fehlermeldung.
- Achtung: Eine SELECT-Abfrage kann Funktionen aufrufen. Eine selbst geschriebene Funktion mit
  `PRAGMA AUTONOMOUS_TRANSACTION` könnte trotzdem etwas ändern. Das ist bei Schul-Schemas unüblich.
