# SQL-Bühne

Ein Lernwerkzeug für **Oracle SQL**: Du gibst eine Abfrage ein und siehst zu, wie jede Klausel die Zeilen bewegt. Jede Zeile ist eine kleine Figur. Sie steht im Regal (FROM), fällt durchs Sieb (WHERE), bekommt ein neues Namensschild (SELECT) und stellt sich in die richtige Reihenfolge (ORDER BY).

> **Stand:** Meilenstein 1 – Demo-Modus mit vorbereiteten Beispielen (SELECT, WHERE, ORDER BY, FETCH FIRST, Ausdrücke).
> Eigene Abfragen gegen deine Oracle-Datenbank kommen mit dem Java-Backend in einem späteren Meilenstein.

## Demo starten

Die Demo braucht **kein Java und keine Datenbank**, nur einen Browser und einen einfachen Webserver.
Ein Doppelklick auf `index.html` reicht leider nicht, weil Browser dann das Laden der Beispiele blockieren.

```bash
cd frontend
python3 -m http.server 8000
```

Dann im Browser öffnen: <http://localhost:8000>

Mehr Details: [docs/demo-starten.md](docs/demo-starten.md)

## Was kann die Demo?

- Beispiele aus zwei Welten: **Schule** (Klassen, Schüler:innen) und **Krautkopf-Markt** (elektronische Preisschilder)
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
- **Vorhersage:** Tipp abgeben, wie viele Zeilen herauskommen (bei DML: wie viele betroffen sind) – am Ende wird aufgelöst
- Fehlerbeispiel mit verständlicher Erklärung **und** der Originalmeldung (`ORA-…`)
- Links auf einen bestimmten Schritt, z. B. `#schule/01-where-order-by.json@2`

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
| `frontend/demo/` | Vorbereitete Beispiele (Schritt-Dateien) und Figuren-Zuordnungen |
| `schema/` | JSON-Schemas für Schritt-Dateien und Zuordnungsdateien |
| `data/oracle/` | Oracle-Skripte für die Beispieldaten |
| `tools/` | Hilfsprogramme für die Entwicklung (nicht für Schüler:innen nötig) |
| `tests/browser/` | Automatische Tests, laufen im Browser |
| `docs/` | Dokumentation (Deutsch); `docs/dev/` Entwicklungsnotizen (Englisch) |

Dokumentation:
[Schritt-Format](docs/schritt-format.md) ·
[Zuordnungsdatei für Figuren](docs/zuordnungsdatei.md) ·
[Demo starten](docs/demo-starten.md) ·
[Entwicklungsplan](docs/dev/plan.md)

## Für Entwickler:innen

```bash
# Beispiele aus den SQL-Skripten neu erzeugen
python3 tools/gen_demo.py

# JSON-Dateien prüfen (einmalig: python3 -m venv .venv && .venv/bin/pip install jsonschema)
.venv/bin/python tools/validate_json.py

# Automatische Tests (braucht Google Chrome)
tools/run_browser_tests.sh

# Smoke-Tests in Chromium und WebKit (Safari), Desktop und Handy (braucht Node;
# beim ersten Mal mit --install, lädt ca. 1 GB Browser nach tests/e2e/.browsers)
tools/run_e2e.sh
```

Alle Namen, Adressen und Personen in den Beispieldaten sind frei erfunden.
