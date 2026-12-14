# Schritt-Format (Step JSON)

Jede Abfrage wird als **Schritt-Datei** beschrieben. Die Web-App liest nur dieses Format – egal, ob die
Datei vorbereitet ist (Demo) oder später vom Java-Backend aus der echten Oracle-Datenbank kommt.
Das genaue Schema steht in [`schema/step.schema.json`](../schema/step.schema.json).

## Grundsätze

1. **Nur Fakten, kein Aussehen.** Die Datei sagt, *welche* Zeilen es gibt und was in jedem Schritt mit
   ihnen passiert. *Wie* eine Figur aussieht (Namensschild, Farbe, Abzeichen), entscheidet die Web-App –
   siehe [Zuordnungsdatei](zuordnungsdatei.md).
2. **Kein fertiger Text.** Erklärungen sind Schlüssel mit Parametern, z. B.
   `{"key": "step.where", "params": {"kept": 5, "removed": 3}}`. Die deutschen Texte stehen in
   `frontend/js/i18n/de-AT.js`.
3. **Werte sind Text, NULL ist `null`.** So gehen Zahlen und Datumswerte nicht verloren.
   Datum im Format `2026-09-01T00:00:00`; die App zeigt `01.09.2026`.
4. **Jede Zeile der Quelltabelle ist eine Figur** mit fester Kennung `TABELLE#Schlüssel`,
   z. B. `SCHUELER#3`. Zusammengesetzte Schlüssel: `TABELLE#1|3`. Gleiche Kennung = gleiche Figur in jedem Schritt.

## Aufbau

| Feld | Inhalt |
|---|---|
| `formatVersion` | `"1.3"` (1.1 = JOINs, 1.2 = GROUP BY/HAVING/DISTINCT, 1.3 = DML/DDL; ältere Dateien bleiben gültig) |
| `source` | `demo` (vorbereitete Datei) oder `oracle` (vom lokalen Backend live erzeugt; `dataset` ist dann `oracle`) |
| `dataset` | Name des Datensatzes (wählt die Zuordnungsdatei), z. B. `schule` |
| `statement` | SQL-Text, Art (`SELECT`, …), Quelltabellen mit Alias |
| `schema.tables` | Tabellen wie im Oracle-Data-Dictionary: Spalten, Typen, PK, UK, FK, CHECK |
| `entities` | Alle Quellzeilen (Figuren) mit Schlüssel und allen Spaltenwerten |
| `steps` | Die Schritte in logischer Reihenfolge (siehe unten) |
| `result` | Endergebnis (bei DML: die Tabelle danach) – oder `null` bei einem Fehler und bei DDL |
| `dml` | nur bei INSERT/UPDATE/DELETE: `rowsAffected` (wie viele Zeilen betroffen sind) |
| `error` | Oracle-Fehler (`code`, Originalmeldung, verständliche Erklärung, Stelle im SQL) – oder `null` |
| `notices` | optional: allgemeine Hinweise. Kann die Bühne eine Abfrage nicht zeigen, sind `steps` leer, `result` ist gefüllt und ein Hinweis sagt, warum. |

## Ein Schritt

```json
{
  "id": "where",
  "clause": "WHERE",
  "sqlRange": { "start": 38, "end": 55 },
  "explanation": { "key": "step.where", "params": { "condition": "s.note <= 3", "kept": 5, "removed": 3 } },
  "hints": [ { "key": "hint.where.nullComparison" } ],
  "columns": [ { "label": "NAME", "sourceTable": "SCHUELER", "sourceColumn": "NAME" } ],
  "rows": [
    { "rowId": "r8", "entities": ["SCHUELER#8"], "status": "removed", "cells": ["Ivo"],
      "note": { "key": "note.where.nullIsUnknown", "params": { "column": "NOTE" } } }
  ],
  "rowCount": 8,
  "rowLimitHit": false,
  "detail": { "condition": "s.note <= 3" }
}
```

- `sqlRange`: welche Zeichen im SQL markiert werden (Start inklusive, Ende exklusive).
- `rows`: Die Reihenfolge ist die Reihenfolge auf der Bühne (nach ORDER BY also sortiert).
- `status`: `kept` (bleibt), `removed` (fällt in diesem Schritt raus), `unmatched`
  (OUTER JOIN: Zeile ohne Partner, die fehlende Seite ist NULL), `grouped` (Gruppe aus GROUP BY)
  oder `merged` (DISTINCT: Duplikat). Weitere Werte (`inserted`, …) sind für DML reserviert.
- Spalten: berechnete Spalten (z. B. `COUNT(*)`) können ein `type` haben (z. B. `NUMBER`),
  damit die App `2,5` statt `2.5` anzeigt.
- `entities`: eine Figur pro Quelltabelle, die bis zu diesem Schritt dazugekommen ist;
  `null` = fehlender Partner (die Bühne zeigt eine NULL-Figur).
- `rowId`: die Figuren-Kennungen mit `+` verbunden, `-` für NULL, z. B. `SCHUELER#7+-`.

## JOIN-Schritte

Jeder JOIN (auch `(+)` und die Komma-Schreibweise) ist ein eigener Schritt mit `"clause": "JOIN"`.
Zusätzlich gibt es:

```json
"detail": {
  "join": {
    "type": "LEFT",
    "syntax": "ANSI",
    "condition": "s.klasse_id = k.id",
    "source": { "table": "KLASSE", "alias": "k" },
    "foreignKey": { "name": "FK_SCHUELER_KLASSE", "childAlias": "s", "childColumns": ["KLASSE_ID"],
                    "parentAlias": "k", "parentColumns": ["ID"] }
  }
}
```

- `type`: `INNER`, `LEFT`, `RIGHT`, `FULL` oder `CROSS`; `syntax`: `ANSI`, `ORACLE_PLUS` oder `COMMA`.
- `foreignKey`: der Fremdschlüssel, über den verbunden wird – oder `null`.
- Spalten haben ein `sourceAlias`, damit `s.id` und `k.id` unterscheidbar sind.
- Zeilen der neuen Tabelle, die keinen Partner finden und wegfallen, stehen als `removed` in `rows`.
  Die Tabelle in der App zeigt sie nicht als Zeile, sondern darunter als „Nicht im Ergebnis: …“.

Wie die Bühne das zeichnet (entscheidet die App, nicht die Datei): Ist der JOIN ein
Fremdschlüssel-JOIN zur Elterntabelle mit höchstens 6 Elternzeilen, gibt es pro Elternzeile ein
**Haus**, in das die Figuren hineingehen (plus ein gestricheltes NULL-Haus). Sonst stehen die
Figuren als **Paare/Dreiergruppen an einem Seil**. Kommt eine Zeile mehrmals vor, gibt es das
Original plus Kopien und ein „×n“.

## Prüfen

```bash
.venv/bin/python tools/validate_json.py
```

Prüft das Schema und zusätzlich: Gibt es jede Figur? Passen Zellen und Spalten zusammen? Liegt die
Markierung im SQL-Text? Stimmen Zeilenzahlen und Kennungen?

## GROUP BY, HAVING, DISTINCT

Ab dem GROUP-BY-Schritt ist jede Zeile eine **Gruppe** (auf der Bühne ein Korb):

```json
{ "rowId": "G:1", "entities": [], "status": "grouped", "cells": ["1", "3"],
  "members": ["SCHUELER#1", "SCHUELER#2", "SCHUELER#8"] }
```

- `members`: die Zeilen des vorigen Schritts, die in dieser Gruppe landen.
- `rowId`: `G:` plus Gruppenwert(e), `G:NULL` für die NULL-Gruppe, `G:*` für ein Aggregat ohne GROUP BY.
- `detail.groupBy`: `expressions` (z. B. `["klasse_id"]`) und `aggregates`
  (`label`, `function`, `argument`, `distinct`). Die Spalten des GROUP-BY-Schritts sind erst die
  Gruppierungsausdrücke, dann die Aggregate – auch solche, die nur im HAVING oder ORDER BY vorkommen.
- HAVING markiert Gruppen mit `kept` / `removed`, wie WHERE bei Zeilen.
- DISTINCT: Ein Duplikat hat `"status": "merged"` und `"mergedInto": "<rowId der ersten gleichen Zeile>"`.

Auf der Bühne gehen die Figuren in Körbe; im Korb sind höchstens 6 kleine Köpfe zu sehen, dann „+n“.
Der Korb zeigt die Aggregate und wandert als Zeile weiter: durchs HAVING-Tor, ins Ergebnis, durchs ORDER BY.
Bei DISTINCT gehen Duplikate zur ersten gleichen Zeile und verschwinden dort („×n“).

## INSERT, UPDATE, DELETE

Die Bühne zeigt die **Zieltabelle**. Die Schritte: FROM (die Tabelle, wie sie vorher ist) → WHERE (falls
vorhanden) → die Aktion (`INSERT`, `UPDATE` oder `DELETE`) → `ROLLBACK` (bzw. `COMMIT`).

- Neue Zeilen haben die Kennung `TABELLE#new1` und im Eintrag unter `entities` `"isNew": true`.
- Status im Aktionsschritt: `inserted`, `updated` (mit `changes`: `[{ "column", "old", "new" }]`),
  `deleted`, oder `violation` (mit `violation`: `constraint`, `kind` = `PK` / `UK` / `FK` / `FK_CHILD` /
  `CHECK` / `NOT_NULL`, optional `column`). Nicht betroffene Zeilen sind `kept`.
- Der letzte Schritt hat `"clause": "ROLLBACK"` und `detail.transaction.kind`: `ROLLBACK` (Probelauf, die
  Demo speichert nie) oder `STATEMENT_ROLLBACK` (eine Regel wurde verletzt, Oracle nimmt die ganze
  Anweisung zurück). Nach „Wirklich speichern“ (nur Backend) ist der letzte Schritt `"clause": "COMMIT"` mit
  `detail.transaction.kind` = `COMMIT`: geänderte Zeilen stehen mit den neuen Werten im Regal, neue Zeilen
  (`inserted`) dahinter, gelöschte (`deleted`) bleiben in der Grube; `dml.committed` ist dann `true`.
- `dml.rowsAffected`: so viele Zeilen meldet Oracle. Kann die Bühne eine Anweisung nicht zeigen (Backend,
  z. B. `MERGE`, `"kind": "MERGE"`), sind `steps` leer, `result` und `error` sind `null`, und ein Hinweis
  in `notices` sagt, warum.
- Bei einer Regelverletzung gibt es Schritte **und** `error` (der ORA-Text erscheint beim letzten Schritt).

## CREATE TABLE, ALTER TABLE, CREATE INDEX, DROP

DDL-Schritte haben `"clause": "DDL"` und `detail.ddl`: `action` (`CREATE_TABLE`, `ALTER_TABLE`,
`CREATE_INDEX`, `DROP_TABLE`, `DROP_INDEX`; `ALTER TABLE … DROP CONSTRAINT` ist `ALTER_TABLE`), `adds` – die
Objekte, die in diesem Schritt dazukommen – und optional `removes` – die Objekte, die gelöscht werden (in
diesem Schritt als „wird gelöscht“ markiert, danach ausgeblendet; `schema.tables` zeigt dann den Zustand
**davor**)
(`kind` = `table` / `column` / `constraint` / `index`, `table`, `name`). `schema.tables` beschreibt den
Zustand **danach**; die Ansicht „Schema“ blendet jedes Objekt erst ab seinem Schritt ein. DDL-Schritte
haben keine Zeilen; `result` ist `null`. Indizes stehen in `schema.tables[].indexes`
(`name`, `columns`, `unique`).
