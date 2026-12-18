# SQL-Bühne

Ein Lernwerkzeug für **Oracle SQL**: Du gibst eine Abfrage ein und siehst zu, wie jede Klausel die Zeilen bewegt. Jede Zeile ist eine kleine Figur. Sie steht im Regal (FROM), fällt durchs Sieb (WHERE), bekommt ein neues Namensschild (SELECT) und stellt sich in die richtige Reihenfolge (ORDER BY).

> **Stand:** Meilenstein 6 – Demo-Modus mit vorbereiteten Beispielen (SELECT, JOIN, GROUP BY, DML, DDL) und
> lokales Backend: **eigene Anweisungen** laufen Schritt für Schritt gegen deine eigene Oracle-Datenbank –
> SELECT, INSERT/UPDATE/DELETE als Probelauf (auf Wunsch mit COMMIT) und CREATE/ALTER/DROP nach Rückfrage.

## Demo online

**<https://peilicode.github.io/sql-visualizer/>** – sofort im Browser ausprobieren, ohne Installation. Die Online-Demo zeigt die vorbereiteten
Beispiele und Aufgaben (mit aufgezeichneter Musterlösung); eigene Abfragen brauchen das lokale Backend (siehe unten).

## Demo lokal starten

Die Demo braucht **kein Java und keine Datenbank**, nur einen Browser und einen einfachen Webserver.
Ein Doppelklick auf `index.html` reicht leider nicht, weil Browser dann das Laden der Beispiele blockieren.

```bash
cd frontend
python3 -m http.server 8000
```

Dann im Browser öffnen: <http://localhost:8000>

Mehr Details: [docs/demo-starten.md](docs/demo-starten.md)

## Mit deiner eigenen Oracle-Datenbank (lokales Backend)

Du brauchst **Java 21** (JDK, z. B. Eclipse Temurin 21) und eine Oracle-Datenbank, auf die du zugreifen darfst
(z. B. Oracle Free auf deinem Rechner oder die Schuldatenbank).

```bash
./start.sh        # macOS / Linux
start.cmd         # Windows
```

Beim ersten Start lädt Gradle die nötigen Bibliotheken (dauert etwas). Dann öffnet sich der Browser mit einem
Link wie `http://127.0.0.1:8421/#token=…`. Im Login-Fenster (oben rechts, „Login“) trägst du deine Verbindung ein (Host, Port,
Service-Name, Benutzer, Passwort) und klickst auf „Verbinden“. Ab jetzt läuft „Ausführen“ gegen deine Datenbank.

Sicherheit:
- Das Backend ist nur auf deinem eigenen Rechner erreichbar (127.0.0.1) und nur mit dem Link aus dem Startfenster.
- Es führt immer nur **eine Anweisung** aus, mit Zeitlimit (10 s) und höchstens 500 Zeilen pro Schritt.
  SELECT läuft in einer **nur lesenden** Transaktion.
- **INSERT, UPDATE, DELETE** sind ein **Probelauf**: Oracle führt sie wirklich aus, danach kommt `ROLLBACK`.
  Nur wenn du „Wirklich speichern (COMMIT)“ ankreuzt und im Dialog bestätigst, wird gespeichert.
  Achtung: Trigger und Sequenzen werden beim Probelauf nicht zurückgesetzt.
- **CREATE TABLE, ALTER TABLE, CREATE INDEX, DROP TABLE, DROP INDEX** wirken sofort und dauerhaft (Oracle macht
  dabei automatisch ein COMMIT). Vorher zeigt ein Dialog Schema und Objektnamen; erst mit „Ja, ausführen“ läuft es.
- Das Passwort bleibt nur im Arbeitsspeicher. Es wird nicht gespeichert und nicht protokolliert.
- Was die Bühne noch nicht Schritt für Schritt zeigen kann (z. B. UNION, WITH, analytische Funktionen), läuft
  trotzdem: Du siehst dann das Ergebnis und einen Hinweis.

Mehr Details: [docs/backend-starten.md](docs/backend-starten.md)

## Was kann die Demo?

- Beispiele aus zwei Welten: **Schule** (Klassen, Schüler:innen) und **Krautkopf-Markt** (elektronische Preisschilder),
  **nach Thema geordnet** (SELECT-Grundlagen, JOIN, GROUP BY und Aggregate, Daten ändern, Tabellen bauen) mit eigenem
  Filter für Fehlerbeispiele; zu jedem Beispiel steht „Wozu?“ – wofür es im Unterricht gut ist
- **JOINs** mit bis zu 3 Tabellen: INNER, LEFT, RIGHT, FULL, Oracle-`(+)` und Komma-Schreibweise (Kreuzprodukt).
  Figuren gehen in „Häuser“ (eine Elternzeile = ein Haus) oder stehen als Paare am Seil; NULL-Partner sind sichtbar
- **GROUP BY, HAVING, DISTINCT:** Figuren gehen in Körbe (COUNT, AVG, MIN, MAX pro Korb), Körbe gehen durchs
  HAVING-Tor, Duplikate verschmelzen bei DISTINCT; dazu typische Stolperfallen (NULL-Gruppe, COUNT(*) vs.
  COUNT(spalte), WHERE vs. HAVING, ORA-00979)
- **INSERT, UPDATE, DELETE als Probelauf:** neue Figur („neu“), „alt → neu“, gelöschte Zeilen in der Grube,
  am Ende ROLLBACK. Regelverletzungen (PK, UNIQUE, FK, CHECK, NOT NULL) prallen am Wächter ab – Oracle
  nimmt die ganze Anweisung zurück
- **Schema-Ansicht (ERD):** Tabellen mit PK/FK/UK/CHECK/NOT NULL und Fremdschlüssel-Linien; CREATE TABLE,
  ALTER TABLE und CREATE INDEX (als sortiertes Register) bauen es Schritt für Schritt auf
- Abspielen, Pause, Schritt vor/zurück, von vorne, Tempo – oder direkt auf einen Schritt (FROM, WHERE, …) springen
- Die gerade arbeitende Stelle im SQL ist markiert
- **Zwischenergebnis** als Tabelle und **„Was passiert hier?“** mit Oracle-Tipps
- Fehlerbeispiel mit verständlicher Erklärung **und** der Originalmeldung (`ORA-…`)
- Links auf einen bestimmten Schritt, z. B. `#schule/01-where-order-by.json@2`
- **Aufgaben:** 26 Übungen (SELECT, JOIN, GROUP BY, INSERT/UPDATE/DELETE) mit Tipp und aufgezeichneter
  Musterlösung, nach denselben Themen geordnet. Mit dem lokalen Backend prüft „Prüfen“ deine Lösung auf deinen eigenen Daten und sagt, was
  nicht passt – ohne die Lösung zu verraten. Details: [Aufgaben](docs/aufgaben.md)

## Beispieldaten in Oracle anlegen

Die Skripte in [`data/oracle/`](data/oracle/) legen die Beispieltabellen in deinem eigenen Schema an
(z. B. in SQL Developer mit „Skript ausführen“, F5):

- `schule_setup.sql` – Tabellen `KLASSE` und `SCHUELER`
- `esl_setup.sql` – Krautkopf-Markt (Preisschilder, Produkte, Preise, …)

**Achtung:** Die Skripte löschen vorhandene Tabellen mit denselben Namen.

## Projektaufbau

| Ordner | Inhalt |
|---|---|
| `frontend/` | Die Web-App (ohne Build-Schritt). Wird so wie sie ist veröffentlicht. |
| `backend/` | Lokales Java-Backend (Spring Boot, Gradle) für eigene Abfragen gegen Oracle |
| `frontend/demo/` | Vorbereitete Beispiele (Schritt-Dateien) und Figuren-Zuordnungen |
| `schema/` | JSON-Schemas für Schritt-, Zuordnungs- und Aufgaben-Dateien |
| `tasks/` | Übungsaufgaben mit Musterlösung; eigene Aufgaben in `tasks-local/` (nicht im Repo) |
| `data/oracle/` | Oracle-Skripte für die Beispieldaten |
| `tools/` | Hilfsprogramme für die Entwicklung (nicht für Schüler:innen nötig) |
| `tests/browser/` | Automatische Tests, laufen im Browser |
| `docs/` | Dokumentation (Deutsch); `docs/dev/` Entwicklungsnotizen (Englisch) |
| `.github/workflows/` | Veröffentlicht `frontend/` bei jedem Push auf `main` als Online-Demo (GitHub Pages) |

Dokumentation:
[Schritt-Format](docs/schritt-format.md) ·
[Zuordnungsdatei für Figuren](docs/zuordnungsdatei.md) ·
[Demo starten](docs/demo-starten.md) ·
[Backend starten](docs/backend-starten.md) ·
[Aufgaben](docs/aufgaben.md) ·
[Entwicklungsplan](docs/dev/plan.md) ·
[Architektur](docs/dev/architecture.md)

## Für Entwickler:innen

```bash
# Beispiele aus den SQL-Skripten neu erzeugen
python3 tools/gen_demo.py

# Musterlösungen der Aufgaben für die Demo aufzeichnen (braucht Oracle, siehe unten)
tools/record_tasks.sh

# JSON-Dateien prüfen (einmalig: python3 -m venv .venv && .venv/bin/pip install jsonschema)
.venv/bin/python tools/validate_json.py

# Automatische Tests (braucht Google Chrome)
tools/run_browser_tests.sh

# Smoke-Tests in Chromium und WebKit (Safari), Desktop und Handy (braucht Node;
# beim ersten Mal mit --install, lädt ca. 1 GB Browser nach tests/e2e/.browsers)
tools/run_e2e.sh

# Entwicklungs-Datenbank: Oracle Free in Podman, nur auf 127.0.0.1 (Passwort in .local/, nicht im Repo)
tools/dev_db.sh start

# Backend-Tests: Unit-Tests + Vergleich aller Demo-SELECTs mit einer echten Oracle (braucht Podman)
tools/run_backend_tests.sh

# Live-Test im Browser: Backend + Entwicklungs-Datenbank
tools/run_live_check.sh
```

Alle Namen, Adressen und Personen in den Beispieldaten sind frei erfunden.

## Lizenz

[MIT](LICENSE). Die Schriften in `frontend/fonts/` (Nunito, JetBrains Mono) stehen unter der
SIL Open Font License 1.1 (siehe die `OFL-*.txt`-Dateien dort).
