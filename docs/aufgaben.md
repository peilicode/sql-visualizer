# Aufgaben mit automatischer Prüfung

SQL-Bühne hat einen Übungssatz mit Aufgaben zu beiden Beispielwelten (Schule und Krautkopf-Markt).
Er liegt in [`tasks/`](../tasks/).

## Für Schüler:innen

Oben rechts neben dem SQL-Feld auf den Reiter **„Aufgaben“** wechseln und eine Aufgabe wählen. Darunter stehen die
Aufgabe, die Tabellen mit ihren Spalten (PK, Fremdschlüssel →) und die Knöpfe für Tipp, **„Schema ansehen“**
(Diagramm aller Tabellen im Reiter „Schema“) und Lösung. Die eigene Lösung kommt ins Feld
**„Deine Lösung (SQL)“**, dann **„Prüfen“** (direkt daneben: „Ausführen“ führt nur aus, ohne zu prüfen).

- **Demo (ohne Backend):** Du siehst alle Aufgaben, kannst den Tipp aufklappen und dir die Musterlösung als
  Animation ansehen („Lösung ansehen“). Prüfen geht hier nicht.
- **Mit dem lokalen Backend:** Schreib deine Lösung ins SQL-Feld und klick auf **„Prüfen“**. SQL-Bühne führt
  deine Anweisung und die Musterlösung auf **deinen eigenen Daten** aus und vergleicht die Ergebnisse.
  Dazu müssen die Beispieltabellen angelegt sein (siehe README, „Beispieldaten in Oracle anlegen“).
  - SELECT-Aufgaben: Beide Abfragen laufen nur lesend. Geprüft werden die Spaltenanzahl, die Zeilen
    (fehlende und überzählige Zeilen, mit bis zu 3 Beispielen) und – wenn die Aufgabe es verlangt – die
    Reihenfolge.
  - INSERT/UPDATE/DELETE-Aufgaben: Beide Anweisungen laufen als **Probelauf** und werden zurückgenommen
    (ROLLBACK). Verglichen wird, wie die Tabelle danach aussähe. Es wird nichts gespeichert.
    Achtung: Trigger und Sequenzen werden dabei nicht zurückgesetzt.
  - CREATE, ALTER, DROP usw. werden beim Prüfen **nie** ausgeführt.
- Die Rückmeldung verrät die Lösung nicht. **„Lösung zeigen“** wird nach dem ersten Prüfen freigeschaltet.
- Dein Fortschritt (Häkchen, Anzahl der Versuche) bleibt nur in deinem Browser (`localStorage`).
  „Fortschritt löschen“ setzt ihn zurück. Es gibt kein Konto und keine Übertragung.

## Für Lehrer:innen: eigene Aufgaben

Eigene Aufgaben kommen in den Ordner **`tasks-local/`** im Projektordner (Git ignoriert ihn; er wird also nie
mit veröffentlicht). Das Backend liest beim Start alle `*.json`-Dateien aus `tasks/` und `tasks-local/`.
Eigene Aufgaben gibt es nur mit dem Backend, nicht in der Demo.

Aufbau einer Datei (Schema: [`schema/tasks.schema.json`](../schema/tasks.schema.json)):

```json
{
  "formatVersion": "1.0",
  "id": "meine-3ahif",
  "title": "3AHIF – Wiederholung",
  "dataset": "schule",
  "setup": "data/oracle/schule_setup.sql",
  "tables": ["KLASSE", "SCHUELER"],
  "tasks": [
    {
      "id": "w01",
      "title": "Schlechte Noten",
      "topic": "select",
      "kind": "SELECT",
      "text": "Zeige Name und Note aller Schüler:innen mit Note 5.",
      "solution": "SELECT name, note FROM schueler WHERE note = 5",
      "check": { "ordered": false },
      "hint": "Vergleich mit =",
      "showSolution": true
    },
    {
      "id": "w02",
      "title": "Klasse umbenennen",
      "topic": "dml",
      "kind": "UPDATE",
      "text": "Die Klasse 3AHIF heißt jetzt 3XHIF.",
      "solution": "UPDATE klasse SET klasse = '3XHIF' WHERE klasse = '3AHIF'",
      "check": { "table": "KLASSE" }
    }
  ]
}
```

| Feld | Bedeutung |
|---|---|
| `id` | Kennung des Satzes (Buchstaben, Ziffern, `-`, `_`); muss über alle Dateien eindeutig sein |
| `dataset` | `schule`, `esl` oder ein eigener Name (steuert die Figuren-Zuordnung, sonst Heuristik) |
| `tables` | Tabellen, die Schüler:innen als Schema sehen (Großbuchstaben, in dieser Reihenfolge). Am besten **alle** Tabellen der Beispielwelt, nicht nur die der Lösung – sonst verrät die Liste den Lösungsweg. Mit dem Backend werden die Spalten live aus dem Schema der Schüler:innen gelesen; fehlt eine Tabelle, steht das dabei. |
| `setup` | optional: Skript, das die nötigen Tabellen anlegt (nur zur Information) |
| `topic` | Thema – dieselben Themen wie bei den Beispielen: `select` (SELECT-Grundlagen), `join` (JOIN), `group` (GROUP BY und Aggregate), `subquery` (Unterabfragen), `dml` (Daten ändern), `ddl` (Tabellen bauen). Die Aufgabenliste ist danach gruppiert, der Themenname steht über dem Aufgabentext. Anderer Text ist in eigenen Aufgaben erlaubt: Die Aufgabe steht dann unter „Sonstige“. |
| `kind` | `SELECT`, `INSERT`, `UPDATE` oder `DELETE` – die Lösung der Schüler:innen muss dieselbe Art sein |
| `solution` | genau **eine** Anweisung dieser Art (ohne Semikolon). Andere Anweisungen lehnt das Backend ab. |
| `check.ordered` | nur SELECT: `true` = die Reihenfolge zählt (dann braucht die Lösung ein `ORDER BY`) |
| `check.columnNames` | nur SELECT: `true` = die Spaltennamen müssen gleich heißen (Groß/klein egal) |
| `check.table` | nur INSERT/UPDATE/DELETE: die Tabelle, die nach der Anweisung verglichen wird |
| `hint` | optional: Tipp, den Schüler:innen aufklappen können |
| `showSolution` | optional, Standard `true`; `false` = es gibt keinen „Lösung zeigen“-Knopf |

Eine fehlerhafte Datei wird beim Start übersprungen (im Startfenster steht, welche). Prüfen kannst du sie
vorher mit `.venv/bin/python tools/validate_json.py tasks-local/meine.json`.

**Hinweis:** Die Musterlösung läuft auf den Daten der Schüler:innen. Haben sie ihre Tabellen verändert,
vergleicht SQL-Bühne mit dem, was die Musterlösung auf **diesen** Daten liefert.
Das Ausblenden der Lösung (`showSolution: false`) schützt nicht vor neugierigen Blicken in die Datei:
Die Aufgaben-Dateien liegen auf dem Rechner der Schüler:innen. Für Prüfungen ist das daher nicht geeignet.
