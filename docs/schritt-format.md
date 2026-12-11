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
| `formatVersion` | `"1.1"` (1.1 = mit JOINs; `"1.0"`-Dateien bleiben gültig) |
| `source` | `demo` oder `oracle` |
| `dataset` | Name des Datensatzes (wählt die Zuordnungsdatei), z. B. `schule` |
| `statement` | SQL-Text, Art (`SELECT`, …), Quelltabellen mit Alias |
| `schema.tables` | Tabellen wie im Oracle-Data-Dictionary: Spalten, Typen, PK, UK, FK, CHECK |
| `entities` | Alle Quellzeilen (Figuren) mit Schlüssel und allen Spaltenwerten |
| `steps` | Die Schritte in logischer Reihenfolge (siehe unten) |
| `result` | Endergebnis – oder `null`, wenn ein Fehler aufgetreten ist |
| `error` | Oracle-Fehler (`code`, Originalmeldung, verständliche Erklärung, Stelle im SQL) – oder `null` |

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
- `status`: `kept` (bleibt), `removed` (fällt in diesem Schritt raus) oder `unmatched`
  (OUTER JOIN: Zeile ohne Partner, die fehlende Seite ist NULL). Weitere Werte
  (`grouped`, `inserted`, …) sind für GROUP BY und DML reserviert.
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
