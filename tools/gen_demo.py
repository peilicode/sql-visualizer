#!/usr/bin/env python3
"""Generate the demo step files in frontend/demo/ from data/oracle/*.sql.

Dev tool only (students never run it). Row data is read from the INSERT
statements of the setup scripts, so demo JSON and SQL cannot drift apart.
Each demo query is described explicitly below (no SQL parser): predicate,
select list, sort keys and fetch limit are written as Python functions that
mimic Oracle semantics (three-valued logic, NULLS LAST/FIRST defaults).

From milestone 5 on, demo files can be recorded from the real backend instead.

Usage:  python3 tools/gen_demo.py   (then: .venv/bin/python tools/validate_json.py)
"""
import json
import re
from decimal import Decimal
from functools import cmp_to_key
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "frontend" / "demo"

# ---------------------------------------------------------------- metadata
# Table metadata as Oracle's data dictionary would report it.
# Keep in sync with data/oracle/*.sql (load_rows() checks the column names).

def col(name, typ, nullable, length=None, precision=None, scale=None, default=None):
    c = {"name": name, "type": typ, "nullable": nullable}
    if length is not None: c["length"] = length
    if precision is not None: c["precision"] = precision
    if scale is not None: c["scale"] = scale
    if default is not None: c["default"] = default
    return c

def pk(name, *cols): return {"name": name, "columns": list(cols)}
def uk(name, *cols): return {"name": name, "columns": list(cols)}
def fk(name, cols, ref, refcols): return {"name": name, "columns": cols, "refTable": ref, "refColumns": refcols}
def ck(name, cond): return {"name": name, "condition": cond}

TABLES = {
    "KLASSE": {
        "columns": [col("ID", "NUMBER", False, precision=3, scale=0),
                    col("KLASSE", "VARCHAR2", False, length=10)],
        "primaryKey": pk("PK_KLASSE", "ID"),
        "uniqueKeys": [uk("UK_KLASSE_NAME", "KLASSE")], "foreignKeys": [], "checks": []},
    "SCHUELER": {
        "columns": [col("ID", "NUMBER", False, precision=5, scale=0),
                    col("NAME", "VARCHAR2", False, length=40),
                    col("NOTE", "NUMBER", True, precision=1, scale=0),
                    col("KLASSE_ID", "NUMBER", True, precision=3, scale=0)],
        "primaryKey": pk("PK_SCHUELER", "ID"), "uniqueKeys": [],
        "foreignKeys": [fk("FK_SCHUELER_KLASSE", ["KLASSE_ID"], "KLASSE", ["ID"])],
        "checks": [ck("CK_SCHUELER_NOTE", "note BETWEEN 1 AND 5")]},
    "PRODUKT": {
        "columns": [col("PRODUKT_ID", "NUMBER", False, precision=6, scale=0),
                    col("PLU", "VARCHAR2", False, length=10),
                    col("EAN", "VARCHAR2", False, length=13),
                    col("NAME", "VARCHAR2", False, length=80),
                    col("BESCHREIBUNG", "VARCHAR2", True, length=200),
                    col("PACKUNGSGROESSE", "VARCHAR2", False, length=20)],
        "primaryKey": pk("PK_PRODUKT", "PRODUKT_ID"),
        "uniqueKeys": [uk("UK_PRODUKT_PLU", "PLU"), uk("UK_PRODUKT_EAN", "EAN")],
        "foreignKeys": [], "checks": []},
    "ESL": {
        "columns": [col("ESL_ID", "NUMBER", False, precision=6, scale=0),
                    col("HARDWARE_ID", "VARCHAR2", False, length=12),
                    col("BATTERIE_PROZENT", "NUMBER", False, precision=3, scale=0),
                    col("STATUS", "VARCHAR2", False, length=10, default="'OK'"),
                    col("GATEWAY_ID", "NUMBER", False, precision=4, scale=0),
                    col("TYP_ID", "NUMBER", False, precision=3, scale=0),
                    col("FIRMWARE_ID", "NUMBER", False, precision=3, scale=0)],
        "primaryKey": pk("PK_ESL", "ESL_ID"),
        "uniqueKeys": [uk("UK_ESL_HW", "HARDWARE_ID")],
        "foreignKeys": [fk("FK_ESL_GATEWAY", ["GATEWAY_ID"], "GATEWAY", ["GATEWAY_ID"]),
                        fk("FK_ESL_TYP", ["TYP_ID"], "ESL_TYP", ["TYP_ID"]),
                        fk("FK_ESL_FIRMWARE", ["FIRMWARE_ID"], "FIRMWARE", ["FIRMWARE_ID"])],
        "checks": [ck("CK_ESL_BATTERIE", "batterie_prozent BETWEEN 0 AND 100"),
                   ck("CK_ESL_STATUS", "status IN ('OK','DEFEKT','OFFLINE')")]},
    "PREIS": {
        "columns": [col("PREIS_ID", "NUMBER", False, precision=8, scale=0),
                    col("PRODUKT_ID", "NUMBER", False, precision=6, scale=0),
                    col("FILIALE_ID", "NUMBER", False, precision=4, scale=0),
                    col("PREISTYP", "VARCHAR2", False, length=10),
                    col("BETRAG", "NUMBER", False, precision=6, scale=2),
                    col("GUELTIG_VON", "DATE", False),
                    col("GUELTIG_BIS", "DATE", True)],
        "primaryKey": pk("PK_PREIS", "PREIS_ID"),
        "uniqueKeys": [uk("UK_PREIS", "PRODUKT_ID", "FILIALE_ID", "PREISTYP", "GUELTIG_VON")],
        "foreignKeys": [fk("FK_PREIS_PRODUKT", ["PRODUKT_ID"], "PRODUKT", ["PRODUKT_ID"]),
                        fk("FK_PREIS_FILIALE", ["FILIALE_ID"], "FILIALE", ["FILIALE_ID"])],
        "checks": [ck("CK_PREIS_TYP", "preistyp IN ('NORMAL','AKTION')"),
                   ck("CK_PREIS_BETRAG", "betrag > 0"),
                   ck("CK_PREIS_ZEITRAUM", "gueltig_bis IS NULL OR gueltig_bis >= gueltig_von")]},
    "ESL_ZUWEISUNG": {
        "columns": [col("ZUWEISUNG_ID", "NUMBER", False, precision=8, scale=0),
                    col("ESL_ID", "NUMBER", False, precision=6, scale=0),
                    col("PRODUKT_ID", "NUMBER", False, precision=6, scale=0),
                    col("POSITION_ID", "NUMBER", False, precision=5, scale=0),
                    col("ZUGEWIESEN_AM", "DATE", False),
                    col("ENTFERNT_AM", "DATE", True)],
        "primaryKey": pk("PK_ESL_ZUWEISUNG", "ZUWEISUNG_ID"),
        "uniqueKeys": [uk("UK_ZUWEISUNG", "ESL_ID", "ZUGEWIESEN_AM")],
        "foreignKeys": [fk("FK_ZUW_ESL", ["ESL_ID"], "ESL", ["ESL_ID"]),
                        fk("FK_ZUW_PRODUKT", ["PRODUKT_ID"], "PRODUKT", ["PRODUKT_ID"]),
                        fk("FK_ZUW_POSITION", ["POSITION_ID"], "REGALPOSITION", ["POSITION_ID"])],
        "checks": [ck("CK_ZUW_ZEITRAUM", "entfernt_am IS NULL OR entfernt_am >= zugewiesen_am")]},
}

# ---------------------------------------------------------------- SQL data
INSERT_RE = re.compile(r"INSERT INTO (\w+)\s*\(([^)]*)\)\s*VALUES\s*\((.*)\);\s*$", re.I)
VALUE_RE = re.compile(r"""\s*(NULL|DATE\s*'[^']*'|TO_DATE\('[^']*'\s*,\s*'[^']*'\)|'(?:[^']|'')*'|-?\d+(?:\.\d+)?)\s*(?:,|$)""", re.I)


def parse_value(tok):
    """SQL literal -> JSON string value (Oracle's lossless text form). DATE -> ISO 8601."""
    t = tok.strip()
    if t.upper() == "NULL":
        return None
    m = re.match(r"DATE\s*'(\d{4}-\d{2}-\d{2})'", t, re.I)
    if m:
        return m.group(1) + "T00:00:00"
    m = re.match(r"TO_DATE\('(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})'", t, re.I)
    if m:
        return f"{m.group(1)}T{m.group(2)}:{m.group(3)}:00"
    if t.startswith("'"):
        return t[1:-1].replace("''", "'")
    return t  # numeric literal as written (our data has no trailing zeros, like Oracle output)


def load_rows(sql_file):
    rows = {}
    for line in (ROOT / "data" / "oracle" / sql_file).read_text(encoding="utf-8").splitlines():
        m = INSERT_RE.match(line.strip())
        if not m:
            continue
        table = m.group(1).upper()
        cols = [c.strip().upper() for c in m.group(2).split(",")]
        vals = [parse_value(v.group(1)) for v in VALUE_RE.finditer(m.group(3))]
        assert len(cols) == len(vals), line
        if table in TABLES:
            known = [c["name"] for c in TABLES[table]["columns"]]
            assert cols == known, f"{table}: columns {cols} != metadata {known}"
        rows.setdefault(table, []).append(dict(zip(cols, vals)))
    return rows


DATA = {"schule": load_rows("schule_setup.sql"), "esl": load_rows("esl_setup.sql")}

# ---------------------------------------------------------------- semantics helpers
def num(v): return None if v is None else Decimal(v)


def cmp_values(a, b):
    """Compare two non-NULL values (numbers numerically, else binary string order)."""
    try:
        a, b = Decimal(a), Decimal(b)
    except Exception:
        pass
    return (a > b) - (a < b)


def oracle_sort(items, keys):
    """keys: list of (fn(item)->value|None, 'ASC'|'DESC', 'FIRST'|'LAST'). Stable."""
    def cmp(x, y):
        for fn, direction, nulls in keys:
            a, b = fn(x), fn(y)
            if a is None and b is None:
                continue
            if a is None or b is None:
                a_first = (a is None) == (nulls == "FIRST")
                return -1 if a_first else 1
            c = cmp_values(a, b)
            if c:
                return c if direction == "ASC" else -c
        return 0
    return sorted(items, key=cmp_to_key(cmp))


def rng(sql, part):
    i = sql.index(part)
    return {"start": i, "end": i + len(part)}


def msg(key, **params):
    m = {"key": key}
    if params:
        m["params"] = params
    return m


# ---------------------------------------------------------------- step builder
def build(spec):
    sql = spec["sql"]
    table = spec["table"]
    meta = TABLES[table]
    rows = DATA[spec["dataset"]][table]
    pkcols = meta["primaryKey"]["columns"]
    colnames = [c["name"] for c in meta["columns"]]

    def eid(r): return f"{table}#" + "|".join(r[c] or "NULL" for c in pkcols)

    entities = {eid(r): {"table": table, "key": {c: r[c] for c in pkcols}, "values": dict(r)} for r in rows}
    allcols = [{"label": c, "sourceTable": table, "sourceColumn": c} for c in colnames]
    rid = {eid(r): f"r{i + 1}" for i, r in enumerate(rows)}

    def row(r, status, cells, note=None):
        d = {"rowId": rid[eid(r)], "entities": [eid(r)], "status": status, "cells": cells}
        if note:
            d["note"] = note
        return d

    steps = []
    steps.append({
        "id": "from", "clause": "FROM", "sqlRange": rng(sql, spec["fromText"]),
        "explanation": msg("step.from", table=table, rows=len(rows)),
        "columns": allcols, "rows": [row(r, "kept", [r[c] for c in colnames]) for r in rows],
        "rowCount": len(rows), "rowLimitHit": False})

    current = list(rows)
    if "where" in spec:
        w = spec["where"]
        out, kept, any_unknown = [], [], False
        for r in current:
            res = w["pred"](r)  # True / False / None (UNKNOWN)
            note = None
            if res is None:
                any_unknown = True
                note = msg("note.where.nullIsUnknown", column=w["nullColumn"])
            out.append(row(r, "kept" if res else "removed", [r[c] for c in colnames], note))
            if res:
                kept.append(r)
        hints = [msg("hint.where.nullComparison")] if any_unknown else []
        hints += [msg(h) for h in w.get("hints", [])]
        step = {"id": "where", "clause": "WHERE", "sqlRange": rng(sql, w["text"]),
                "explanation": msg("step.where", condition=w["condition"], kept=len(kept),
                                   removed=len(current) - len(kept)),
                "columns": allcols, "rows": out, "rowCount": len(out), "rowLimitHit": False,
                "detail": {"condition": w["condition"]}}
        if hints:
            step["hints"] = hints
        steps.append(step)
        current = kept

    sel = spec["select"]
    selcols = []
    for label, _fn, src, expr in sel["columns"]:
        c = {"label": label, "sourceTable": table if src else None, "sourceColumn": src}
        if expr:
            c["expression"] = expr
        selcols.append(c)

    def project(r): return [fn(r) for _l, fn, _s, _e in sel["columns"]]

    step = {"id": "select", "clause": "SELECT", "sqlRange": rng(sql, sel["text"]),
            "explanation": msg("step.select", columns=", ".join(c["label"] for c in selcols)),
            "columns": selcols, "rows": [row(r, "kept", project(r)) for r in current],
            "rowCount": len(current), "rowLimitHit": False}
    if sel.get("hints"):
        step["hints"] = [msg(h) for h in sel["hints"]]
    steps.append(step)

    if "order" in spec:
        o = spec["order"]
        current = oracle_sort(current, [(k["fn"], k["dir"], k["nulls"]) for k in o["keys"]])
        hints = [msg(h) for h in o.get("hints", [])]
        step = {"id": "orderBy", "clause": "ORDER_BY", "sqlRange": rng(sql, o["text"]),
                "explanation": msg("step.orderBy", keys=o["keysText"]),
                "columns": selcols, "rows": [row(r, "kept", project(r)) for r in current],
                "rowCount": len(current), "rowLimitHit": False,
                "detail": {"sortKeys": [{"label": k["label"], "direction": k["dir"], "nulls": k["nulls"]}
                                        for k in o["keys"]]}}
        if hints:
            step["hints"] = hints
        steps.append(step)

    if "fetch" in spec:
        f = spec["fetch"]
        n = f["rows"]
        out = [row(r, "kept" if i < n else "removed", project(r)) for i, r in enumerate(current)]
        steps.append({"id": "fetch", "clause": "FETCH", "sqlRange": rng(sql, f["text"]),
                      "explanation": msg("step.fetch", rows=n, removed=max(0, len(current) - n)),
                      "hints": [msg(h) for h in f.get("hints", [])],
                      "columns": selcols, "rows": out, "rowCount": len(out), "rowLimitHit": False,
                      "detail": {"fetch": {"rows": n}}})
        current = current[:n]

    return {
        "formatVersion": "1.0", "source": "demo", "dataset": spec["dataset"],
        "statement": {"sql": sql, "kind": "SELECT", "sources": [{"table": table, "alias": spec.get("alias")}]},
        "schema": {"tables": [dict(name=table, owner=None, **meta, rowCount=len(rows))]},
        "entities": entities, "steps": steps,
        "result": {"columns": selcols,
                   "rows": [{"rowId": rid[eid(r)], "cells": project(r)} for r in current],
                   "rowCount": len(current), "rowLimitHit": False},
        "error": None,
    }


# ---------------------------------------------------------------- demo queries
def le(col, limit):
    def p(r):
        v = num(r[col])
        return None if v is None else v <= Decimal(limit)
    return p


def lt(col, limit):
    def p(r):
        v = num(r[col])
        return None if v is None else v < Decimal(limit)
    return p


def is_null(col): return lambda r: r[col] is None
def get(col): return lambda r: r[col]


SPECS = [
    {
        "file": "schule/01-where-order-by.json", "dataset": "schule",
        "title": "Gute Noten, alphabetisch",
        "sql": "SELECT s.name, s.note\nFROM schueler s\nWHERE s.note <= 3\nORDER BY s.name",
        "table": "SCHUELER", "alias": "s", "fromText": "FROM schueler s",
        "where": {"text": "WHERE s.note <= 3", "condition": "s.note <= 3", "pred": le("NOTE", 3), "nullColumn": "NOTE"},
        "select": {"text": "SELECT s.name, s.note", "columns": [
            ("NAME", get("NAME"), "NAME", None), ("NOTE", get("NOTE"), "NOTE", None)]},
        "order": {"text": "ORDER BY s.name", "keysText": "s.name", "hints": ["hint.orderBy.defaultAsc"],
                  "keys": [{"label": "s.name", "fn": get("NAME"), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "schule/02-order-desc-nulls.json", "dataset": "schule",
        "title": "Absteigend sortieren – wo landet NULL?",
        "sql": "SELECT name, note\nFROM schueler\nORDER BY note DESC, name",
        "table": "SCHUELER", "fromText": "FROM schueler",
        "select": {"text": "SELECT name, note", "columns": [
            ("NAME", get("NAME"), "NAME", None), ("NOTE", get("NOTE"), "NOTE", None)]},
        "order": {"text": "ORDER BY note DESC, name", "keysText": "note DESC, name",
                  "hints": ["hint.orderBy.nullsFirstDesc"],
                  "keys": [{"label": "note", "fn": get("NOTE"), "dir": "DESC", "nulls": "FIRST"},
                           {"label": "name", "fn": get("NAME"), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "schule/03-ausdruecke.json", "dataset": "schule",
        "title": "Berechnete Spalten mit NVL und CASE",
        "sql": ("SELECT name,\n       NVL(TO_CHAR(note), 'fehlt') AS note_text,\n"
                "       CASE WHEN note = 5 THEN 'nicht bestanden'\n"
                "            WHEN note IS NULL THEN 'offen'\n"
                "            ELSE 'bestanden' END AS ergebnis\n"
                "FROM schueler\nWHERE klasse_id = 1"),
        "table": "SCHUELER", "fromText": "FROM schueler",
        "where": {"text": "WHERE klasse_id = 1", "condition": "klasse_id = 1",
                  "pred": lambda r: None if r["KLASSE_ID"] is None else r["KLASSE_ID"] == "1",
                  "nullColumn": "KLASSE_ID"},
        "select": {"text": ("SELECT name,\n       NVL(TO_CHAR(note), 'fehlt') AS note_text,\n"
                            "       CASE WHEN note = 5 THEN 'nicht bestanden'\n"
                            "            WHEN note IS NULL THEN 'offen'\n"
                            "            ELSE 'bestanden' END AS ergebnis"),
                   "hints": ["hint.select.alias", "hint.expr.nvl", "hint.expr.case"],
                   "columns": [
                       ("NAME", get("NAME"), "NAME", None),
                       ("NOTE_TEXT", lambda r: r["NOTE"] if r["NOTE"] is not None else "fehlt",
                        None, "NVL(TO_CHAR(note), 'fehlt')"),
                       ("ERGEBNIS", lambda r: "nicht bestanden" if r["NOTE"] == "5"
                        else ("offen" if r["NOTE"] is None else "bestanden"),
                        None, "CASE WHEN note = 5 THEN … END")]},
    },
    {
        "file": "schule/04-fetch-first.json", "dataset": "schule",
        "title": "Die drei besten Noten (FETCH FIRST)",
        "sql": "SELECT name, note\nFROM schueler\nWHERE note IS NOT NULL\nORDER BY note, name\nFETCH FIRST 3 ROWS ONLY",
        "table": "SCHUELER", "fromText": "FROM schueler",
        "where": {"text": "WHERE note IS NOT NULL", "condition": "note IS NOT NULL",
                  "pred": lambda r: r["NOTE"] is not None, "nullColumn": "NOTE",
                  "hints": ["hint.where.isNull"]},
        "select": {"text": "SELECT name, note", "columns": [
            ("NAME", get("NAME"), "NAME", None), ("NOTE", get("NOTE"), "NOTE", None)]},
        "order": {"text": "ORDER BY note, name", "keysText": "note, name",
                  "keys": [{"label": "note", "fn": get("NOTE"), "dir": "ASC", "nulls": "LAST"},
                           {"label": "name", "fn": get("NAME"), "dir": "ASC", "nulls": "LAST"}]},
        "fetch": {"text": "FETCH FIRST 3 ROWS ONLY", "rows": 3,
                  "hints": ["hint.fetch.oracleVersion", "hint.fetch.orderFirst"]},
    },
    {
        "file": "esl/01-batterie-schwach.json", "dataset": "esl",
        "title": "Preisschilder mit schwacher Batterie",
        "sql": "SELECT hardware_id, batterie_prozent, status\nFROM esl\nWHERE batterie_prozent < 20\nORDER BY batterie_prozent",
        "table": "ESL", "fromText": "FROM esl",
        "where": {"text": "WHERE batterie_prozent < 20", "condition": "batterie_prozent < 20",
                  "pred": lt("BATTERIE_PROZENT", 20), "nullColumn": "BATTERIE_PROZENT"},
        "select": {"text": "SELECT hardware_id, batterie_prozent, status", "columns": [
            ("HARDWARE_ID", get("HARDWARE_ID"), "HARDWARE_ID", None),
            ("BATTERIE_PROZENT", get("BATTERIE_PROZENT"), "BATTERIE_PROZENT", None),
            ("STATUS", get("STATUS"), "STATUS", None)]},
        "order": {"text": "ORDER BY batterie_prozent", "keysText": "batterie_prozent",
                  "keys": [{"label": "batterie_prozent", "fn": get("BATTERIE_PROZENT"), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "esl/02-ohne-beschreibung.json", "dataset": "esl",
        "title": "Produkte ohne Beschreibung (IS NULL)",
        "sql": "SELECT name, beschreibung\nFROM produkt\nWHERE beschreibung IS NULL\nORDER BY name",
        "table": "PRODUKT", "fromText": "FROM produkt",
        "where": {"text": "WHERE beschreibung IS NULL", "condition": "beschreibung IS NULL",
                  "pred": is_null("BESCHREIBUNG"), "nullColumn": "BESCHREIBUNG",
                  "hints": ["hint.where.isNull"]},
        "select": {"text": "SELECT name, beschreibung", "columns": [
            ("NAME", get("NAME"), "NAME", None), ("BESCHREIBUNG", get("BESCHREIBUNG"), "BESCHREIBUNG", None)]},
        "order": {"text": "ORDER BY name", "keysText": "name",
                  "keys": [{"label": "name", "fn": get("NAME"), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "esl/03-aktionspreise.json", "dataset": "esl",
        "title": "Aktionspreise – mehr als 15 Zeilen",
        "sql": "SELECT preis_id, produkt_id, betrag\nFROM preis\nWHERE preistyp = 'AKTION'\nORDER BY betrag, preis_id",
        "table": "PREIS", "fromText": "FROM preis",
        "where": {"text": "WHERE preistyp = 'AKTION'", "condition": "preistyp = 'AKTION'",
                  "pred": lambda r: r["PREISTYP"] == "AKTION", "nullColumn": "PREISTYP"},
        "select": {"text": "SELECT preis_id, produkt_id, betrag", "columns": [
            ("PREIS_ID", get("PREIS_ID"), "PREIS_ID", None),
            ("PRODUKT_ID", get("PRODUKT_ID"), "PRODUKT_ID", None),
            ("BETRAG", get("BETRAG"), "BETRAG", None)]},
        "order": {"text": "ORDER BY betrag, preis_id", "keysText": "betrag, preis_id",
                  "hints": ["hint.orderBy.tieBreaker"],
                  "keys": [{"label": "betrag", "fn": get("BETRAG"), "dir": "ASC", "nulls": "LAST"},
                           {"label": "preis_id", "fn": get("PREIS_ID"), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "esl/04-aktive-zuweisungen.json", "dataset": "esl",
        "title": "Aktive Zuweisungen (Tabelle ohne Textspalte)",
        "sql": "SELECT esl_id, produkt_id, zugewiesen_am\nFROM esl_zuweisung\nWHERE entfernt_am IS NULL",
        "table": "ESL_ZUWEISUNG", "fromText": "FROM esl_zuweisung",
        "where": {"text": "WHERE entfernt_am IS NULL", "condition": "entfernt_am IS NULL",
                  "pred": is_null("ENTFERNT_AM"), "nullColumn": "ENTFERNT_AM"},
        "select": {"text": "SELECT esl_id, produkt_id, zugewiesen_am", "columns": [
            ("ESL_ID", get("ESL_ID"), "ESL_ID", None),
            ("PRODUKT_ID", get("PRODUKT_ID"), "PRODUKT_ID", None),
            ("ZUGEWIESEN_AM", get("ZUGEWIESEN_AM"), "ZUGEWIESEN_AM", None)]},
    },
]


def error_example():
    """ORA-00923 because of a missing comma. Message text from Oracle docs as known to us;
    to be re-recorded against Oracle Free in milestone 5."""
    sql = "SELECT name note klasse_id\nFROM schueler"
    meta = TABLES["SCHUELER"]
    return {
        "formatVersion": "1.0", "source": "demo", "dataset": "schule",
        "statement": {"sql": sql, "kind": "SELECT", "sources": [{"table": "SCHUELER", "alias": None}]},
        "schema": {"tables": [dict(name="SCHUELER", owner=None, **meta, rowCount=len(DATA["schule"]["SCHUELER"]))]},
        "entities": {}, "steps": [], "result": None,
        "error": {"code": "ORA-00923", "message": "ORA-00923: FROM keyword not found where expected",
                  "friendly": msg("error.fromNotFound", token="klasse_id"),
                  "sqlRange": rng(sql, "klasse_id")},
    }


def main():
    index = {"formatVersion": "1.0", "datasets": [
        {"id": "schule", "title": "Schule", "examples": []},
        {"id": "esl", "title": "Krautkopf-Markt (Preisschilder)", "examples": []}]}
    by_id = {d["id"]: d for d in index["datasets"]}
    outputs = [(s["file"], s["dataset"], s["title"], build(s)) for s in SPECS]
    outputs.insert(4, ("schule/05-fehler-komma.json", "schule", "Fehler: Komma vergessen", error_example()))
    for file, ds, title, doc in outputs:
        path = OUT / file
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        by_id[ds]["examples"].append({"file": file, "title": title, "sql": doc["statement"]["sql"]})
        print("wrote", path.relative_to(ROOT))
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("wrote", (OUT / "index.json").relative_to(ROOT))


if __name__ == "__main__":
    main()
