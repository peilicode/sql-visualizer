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
| `formatVersion` | `"1.0"` |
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
- `status`: `kept` (bleibt) oder `removed` (fällt in diesem Schritt raus). Weitere Werte
  (`unmatched`, `grouped`, `inserted`, …) sind für JOIN, GROUP BY und DML reserviert.
- `entities`: Bei JOINs stehen hier später mehrere Figuren; `null` = fehlender Partner (NULL-Platzhalter).

## Prüfen

```bash
.venv/bin/python tools/validate_json.py
```

Prüft das Schema und zusätzlich: Gibt es jede Figur? Passen Zellen und Spalten zusammen? Liegt die
Markierung im SQL-Text? Stimmen Zeilenzahlen und Kennungen?
