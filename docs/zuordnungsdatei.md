# Zuordnungsdatei für Figuren

Die SQL-Bühne soll mit **beliebigen Tabellen** funktionieren. Deshalb entscheidet sie automatisch, wie die
Figuren einer Tabelle aussehen. Mit einer **Zuordnungsdatei** kann man das pro Tabelle anpassen.
Sie ist **freiwillig**.

## Automatische Regeln

| Merkmal | Regel |
|---|---|
| **Namensschild** | Die erste Textspalte (`VARCHAR2`, `CHAR`, …), die weder Primär- noch Fremdschlüssel ist. Gibt es keine, steht der Schlüsselwert drauf; bei zusammengesetzten Schlüsseln z. B. `(1\|3)`. |
| **Körperfarbe** | Nach der ersten Fremdschlüssel-Spalte (z. B. `KLASSE_ID`). Höchstens **6 Farben**; weitere Werte teilen sich ein neutrales Grau („andere“). NULL = weiße Figur mit gestricheltem Rand. Eine Legende unter der Bühne erklärt die Farben – Farbe ist nie die einzige Information. |
| **Abzeichen** (Kreis oben rechts) | Bei WHERE die Spalte aus der Bedingung, nach SELECT die Sortierspalte bzw. die zweite Ergebnisspalte. NULL wird als gestricheltes „NULL“ gezeigt. |

## Datei anlegen

Ort: `frontend/demo/mappings/<datensatz>.json`, z. B. `esl.json` für den Datensatz `esl`.
Format: [`schema/mapping.schema.json`](../schema/mapping.schema.json).

```json
{
  "formatVersion": "1.0",
  "dataset": "esl",
  "tables": {
    "ESL":   { "displayName": "Preisschilder", "nameTag": "HARDWARE_ID", "colorBy": "STATUS", "badge": "BATTERIE_PROZENT" },
    "PREIS": { "displayName": "Preise", "nameTag": "PREIS_ID", "colorBy": "PRODUKT_ID" }
  }
}
```

| Feld | Bedeutung |
|---|---|
| `displayName` | Anzeigename der Tabelle (max. 40 Zeichen) |
| `nameTag` | Spalte fürs Namensschild – oder eine Liste von bis zu 3 Spalten, z. B. `["VORNAME", "NACHNAME"]` |
| `colorBy` | Spalte, nach der eingefärbt wird; `null` = alle Figuren gleich |
| `badge` | Spalte fürs Abzeichen, wenn der Schritt selbst keine vorgibt; `null` = keines |

Tabellen- und Spaltennamen so schreiben, wie Oracle sie speichert (meist **GROSSBUCHSTABEN**).
Unbekannte Spalten werden ignoriert (Hinweis in der Browser-Konsole). Prüfen mit:

```bash
.venv/bin/python tools/validate_json.py
```
