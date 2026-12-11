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
# A "tuple" is one row of the (joined) intermediate result: {source_key: row dict or None}.
# Spec lambdas get the plain row for single-table queries and the tuple for joins.

FORMAT_VERSION = "1.1"


def build(spec):
    sql = spec["sql"]
    data = DATA[spec["dataset"]]
    sources = spec.get("sources") or [(spec["table"], spec.get("alias"))]
    keys = [alias or table for table, alias in sources]       # tuple keys
    single = len(sources) == 1
    view = (lambda t: t[keys[0]]) if single else (lambda t: t)

    def eid(table, r):
        pkcols = TABLES[table]["primaryKey"]["columns"]
        return f"{table}#" + "|".join(r[c] or "NULL" for c in pkcols)

    entities = {}
    for table, _alias in sources:
        for r in data[table]:
            entities[eid(table, r)] = {"table": table, "key": {c: r[c] for c in TABLES[table]["primaryKey"]["columns"]},
                                       "values": dict(r)}

    def columns_for(n):
        out = []
        for (table, alias), key in zip(sources[:n], keys[:n]):
            for c in TABLES[table]["columns"]:
                label = c["name"] if single else f"{key.upper()}.{c['name']}"
                col = {"label": label, "sourceTable": table, "sourceColumn": c["name"]}
                if not single:
                    col["sourceAlias"] = alias
                out.append(col)
        return out

    def ent_ids(t, n):
        return [eid(table, t[key]) if t.get(key) is not None else None
                for (table, _a), key in zip(sources[:n], keys[:n])]

    def row_id(t, n):
        return "+".join(e or "-" for e in ent_ids(t, n))

    def raw_cells(t, n):
        out = []
        for (table, _a), key in zip(sources[:n], keys[:n]):
            r = t.get(key)
            out += [None if r is None else r[c["name"]] for c in TABLES[table]["columns"]]
        return out

    def row(t, n, status, cells, note=None):
        d = {"rowId": row_id(t, n), "entities": ent_ids(t, n), "status": status, "cells": cells}
        if note:
            d["note"] = note
        return d

    steps = []
    first_rows = data[sources[0][0]]
    current = [{keys[0]: r} for r in first_rows]
    steps.append({
        "id": "from", "clause": "FROM", "sqlRange": rng(sql, spec["fromText"]),
        "explanation": msg("step.from", table=sources[0][0], rows=len(first_rows)),
        "columns": columns_for(1), "rows": [row(t, 1, "kept", raw_cells(t, 1)) for t in current],
        "rowCount": len(current), "rowLimitHit": False})

    # --- JOIN steps (one per additional source)
    for j, jn in enumerate(spec.get("joins", [])):
        n = j + 2
        table, alias = sources[j + 1]
        key = keys[j + 1]
        right = data[table]
        out_rows, nxt = [], []
        matched_right = set()
        counts = {"matched": 0, "unmatched": 0, "removed": 0}
        for t in current:
            hits = [r for r in right if jn["type"] == "CROSS" or jn["on"](t, r) is True]
            for r in hits:
                matched_right.add(id(r))
                nt = {**t, key: r}
                nxt.append(nt)
                out_rows.append(row(nt, n, "kept", raw_cells(nt, n)))
                counts["matched"] += 1
            if not hits:
                nt = {**t, key: None}
                if jn["type"] in ("LEFT", "FULL"):
                    nxt.append(nt)
                    out_rows.append(row(nt, n, "unmatched", raw_cells(nt, n),
                                        msg("note.join.noPartner", table=table)))
                    counts["unmatched"] += 1
                else:
                    out_rows.append(row(nt, n, "removed", raw_cells(nt, n),
                                        msg("note.join.noPartner", table=table)))
                    counts["removed"] += 1
        for r in right:
            if id(r) in matched_right or jn["type"] == "CROSS":
                continue
            nt = {**{k: None for k in keys[:n - 1]}, key: r}
            left_name = sources[0][0] if n == 2 else "+".join(t for t, _ in sources[:n - 1])
            if jn["type"] in ("RIGHT", "FULL"):
                nxt.append(nt)
                out_rows.append(row(nt, n, "unmatched", raw_cells(nt, n), msg("note.join.noPartner", table=left_name)))
                counts["unmatched"] += 1
            else:
                out_rows.append(row(nt, n, "removed", raw_cells(nt, n), msg("note.join.noPartner", table=left_name)))
                counts["removed"] += 1
        fk_detail = None
        if jn.get("fk"):
            child_alias, fk_name, parent_alias = jn["fk"]
            child_table = dict(zip(keys, [t for t, _ in sources]))[child_alias]
            fkm = next(f for f in TABLES[child_table]["foreignKeys"] if f["name"] == fk_name)
            fk_detail = {"name": fk_name, "childAlias": child_alias, "childColumns": fkm["columns"],
                         "parentAlias": parent_alias, "parentColumns": fkm["refColumns"]}
        type_key = {"INNER": "inner", "LEFT": "left", "RIGHT": "right", "FULL": "full", "CROSS": "cross"}[jn["type"]]
        params = dict(table=table, condition=jn.get("condition") or "", rows=len(nxt), **counts,
                      left=len(current), right=len(right))
        step = {"id": f"join{j + 1}", "clause": "JOIN", "sqlRange": rng(sql, jn["text"]),
                "explanation": msg(f"step.join.{type_key}", **params),
                "columns": columns_for(n), "rows": out_rows, "rowCount": len(out_rows), "rowLimitHit": False,
                "detail": {"join": {"type": jn["type"], "syntax": jn["syntax"], "condition": jn.get("condition"),
                                    "source": {"table": table, "alias": alias}, "foreignKey": fk_detail}}}
        if jn.get("hints"):
            step["hints"] = [msg(h) for h in jn["hints"]]
        steps.append(step)
        current = nxt

    n_all = len(sources)

    # --- WHERE
    if "where" in spec:
        w = spec["where"]
        out, kept, any_unknown = [], [], False
        for t in current:
            res = w["pred"](view(t))  # True / False / None (UNKNOWN)
            note = None
            if res is None:
                any_unknown = True
                note = msg("note.where.nullIsUnknown", column=w["nullColumn"])
            out.append(row(t, n_all, "kept" if res else "removed", raw_cells(t, n_all), note))
            if res:
                kept.append(t)
        hints = [msg("hint.where.nullComparison")] if any_unknown else []
        hints += [msg(h) for h in w.get("hints", [])]
        step = {"id": "where", "clause": "WHERE", "sqlRange": rng(sql, w["text"]),
                "explanation": msg("step.where", condition=w["condition"], kept=len(kept),
                                   removed=len(current) - len(kept)),
                "columns": columns_for(n_all), "rows": out, "rowCount": len(out), "rowLimitHit": False,
                "detail": {"condition": w["condition"]}}
        if hints:
            step["hints"] = hints
        steps.append(step)
        current = kept

    # --- SELECT
    sel = spec["select"]
    selcols = []
    for label, _fn, src, expr in sel["columns"]:
        if src and not single:
            src_key, src_col = src
            src_table = dict(zip(keys, [t for t, _ in sources]))[src_key]
            src_alias = dict(zip(keys, [a for _, a in sources]))[src_key]
            c = {"label": label, "sourceTable": src_table, "sourceColumn": src_col, "sourceAlias": src_alias}
        else:
            c = {"label": label, "sourceTable": sources[0][0] if src else None, "sourceColumn": src}
        if expr:
            c["expression"] = expr
        selcols.append(c)

    def project(t): return [fn(view(t)) for _l, fn, _s, _e in sel["columns"]]

    step = {"id": "select", "clause": "SELECT", "sqlRange": rng(sql, sel["text"]),
            "explanation": msg("step.select", columns=", ".join(c["label"] for c in selcols)),
            "columns": selcols, "rows": [row(t, n_all, "kept", project(t)) for t in current],
            "rowCount": len(current), "rowLimitHit": False}
    if sel.get("hints"):
        step["hints"] = [msg(h) for h in sel["hints"]]
    steps.append(step)

    # --- ORDER BY
    if "order" in spec:
        o = spec["order"]
        current = oracle_sort(current, [(lambda t, f=k["fn"]: f(view(t)), k["dir"], k["nulls"]) for k in o["keys"]])
        step = {"id": "orderBy", "clause": "ORDER_BY", "sqlRange": rng(sql, o["text"]),
                "explanation": msg("step.orderBy", keys=o["keysText"]),
                "columns": selcols, "rows": [row(t, n_all, "kept", project(t)) for t in current],
                "rowCount": len(current), "rowLimitHit": False,
                "detail": {"sortKeys": [{"label": k["label"], "direction": k["dir"], "nulls": k["nulls"]}
                                        for k in o["keys"]]}}
        if o.get("hints"):
            step["hints"] = [msg(h) for h in o["hints"]]
        steps.append(step)

    # --- FETCH
    if "fetch" in spec:
        f = spec["fetch"]
        nrows = f["rows"]
        out = [row(t, n_all, "kept" if i < nrows else "removed", project(t)) for i, t in enumerate(current)]
        steps.append({"id": "fetch", "clause": "FETCH", "sqlRange": rng(sql, f["text"]),
                      "explanation": msg("step.fetch", rows=nrows, removed=max(0, len(current) - nrows)),
                      "hints": [msg(h) for h in f.get("hints", [])],
                      "columns": selcols, "rows": out, "rowCount": len(out), "rowLimitHit": False,
                      "detail": {"fetch": {"rows": nrows}}})
        current = current[:nrows]

    tables_used = []
    for table, _a in sources:
        if table not in tables_used:
            tables_used.append(table)
    return {
        "formatVersion": FORMAT_VERSION, "source": "demo", "dataset": spec["dataset"],
        "statement": {"sql": sql, "kind": "SELECT", "sources": [{"table": t, "alias": a} for t, a in sources]},
        "schema": {"tables": [dict(name=t, owner=None, **TABLES[t], rowCount=len(data[t])) for t in tables_used]},
        "entities": entities, "steps": steps,
        "result": {"columns": selcols,
                   "rows": [{"rowId": row_id(t, n_all), "cells": project(t)} for t in current],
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


# ---------------------------------------------------------------- join demo queries
def sk_on(t, k):
    """s.klasse_id = k.id (NULL never matches)."""
    v = t["s"]["KLASSE_ID"]
    return None if v is None else v == k["ID"]


def sk_select():
    return {"text": "SELECT s.name, k.klasse", "columns": [
        ("NAME", lambda t: t["s"]["NAME"] if t["s"] else None, ("s", "NAME"), None),
        ("KLASSE", lambda t: t["k"]["KLASSE"] if t["k"] else None, ("k", "KLASSE"), None)]}


def school_join(file, title, kind, keyword, hints):
    text = f"{keyword} klasse k ON s.klasse_id = k.id"
    return {
        "file": file, "dataset": "schule", "title": title,
        "sql": f"SELECT s.name, k.klasse\nFROM schueler s\n{text}",
        "sources": [("SCHUELER", "s"), ("KLASSE", "k")], "fromText": "FROM schueler s",
        "joins": [{"type": kind, "syntax": "ANSI", "text": text, "condition": "s.klasse_id = k.id",
                   "on": sk_on, "fk": ("s", "FK_SCHUELER_KLASSE", "k"), "hints": hints}],
        "select": sk_select(),
    }


JOIN_SPECS = [
    school_join("schule/06-inner-join.json", "INNER JOIN: nur mit Partner", "INNER", "INNER JOIN",
                ["hint.join.innerDrops"]),
    school_join("schule/07-left-join.json", "LEFT JOIN: alle Schüler:innen", "LEFT", "LEFT JOIN",
                ["hint.join.outerNull"]),
    school_join("schule/08-right-join.json", "RIGHT JOIN: alle Klassen", "RIGHT", "RIGHT JOIN",
                ["hint.join.outerNull"]),
    school_join("schule/09-full-join.json", "FULL JOIN: alle von beiden Seiten", "FULL", "FULL JOIN",
                ["hint.join.full", "hint.join.outerNull"]),
    {
        "file": "schule/10-oracle-plus.json", "dataset": "schule", "title": "Alte Oracle-Schreibweise (+)",
        "sql": "SELECT s.name, k.klasse\nFROM schueler s, klasse k\nWHERE s.klasse_id = k.id(+)",
        "sources": [("SCHUELER", "s"), ("KLASSE", "k")], "fromText": "FROM schueler s",
        "joins": [{"type": "LEFT", "syntax": "ORACLE_PLUS", "text": "WHERE s.klasse_id = k.id(+)",
                   "condition": "s.klasse_id = k.id(+)", "on": sk_on, "fk": ("s", "FK_SCHUELER_KLASSE", "k"),
                   "hints": ["hint.join.oraclePlus", "hint.join.outerNull"]}],
        "select": sk_select(),
    },
    {
        "file": "schule/11-kreuzprodukt.json", "dataset": "schule", "title": "Komma ohne Bedingung: Kreuzprodukt",
        "sql": "SELECT s.name, k.klasse\nFROM schueler s, klasse k",
        "sources": [("SCHUELER", "s"), ("KLASSE", "k")], "fromText": "FROM schueler s",
        "joins": [{"type": "CROSS", "syntax": "COMMA", "text": ", klasse k", "condition": None,
                   "on": None, "fk": None, "hints": ["hint.join.crossProduct"]}],
        "select": sk_select(),
    },
    {
        "file": "schule/12-join-where-order.json", "dataset": "schule", "title": "JOIN, WHERE und ORDER BY zusammen",
        "sql": ("SELECT s.name, s.note, k.klasse\nFROM schueler s\nJOIN klasse k ON s.klasse_id = k.id\n"
                "WHERE s.note <= 3\nORDER BY k.klasse, s.name"),
        "sources": [("SCHUELER", "s"), ("KLASSE", "k")], "fromText": "FROM schueler s",
        "joins": [{"type": "INNER", "syntax": "ANSI", "text": "JOIN klasse k ON s.klasse_id = k.id",
                   "condition": "s.klasse_id = k.id", "on": sk_on, "fk": ("s", "FK_SCHUELER_KLASSE", "k"),
                   "hints": ["hint.join.joinIsInner"]}],
        "where": {"text": "WHERE s.note <= 3", "condition": "s.note <= 3", "nullColumn": "S.NOTE",
                  "pred": lambda t: None if t["s"]["NOTE"] is None else Decimal(t["s"]["NOTE"]) <= 3},
        "select": {"text": "SELECT s.name, s.note, k.klasse", "columns": [
            ("NAME", lambda t: t["s"]["NAME"], ("s", "NAME"), None),
            ("NOTE", lambda t: t["s"]["NOTE"], ("s", "NOTE"), None),
            ("KLASSE", lambda t: t["k"]["KLASSE"], ("k", "KLASSE"), None)]},
        "order": {"text": "ORDER BY k.klasse, s.name", "keysText": "k.klasse, s.name",
                  "keys": [{"label": "k.klasse", "fn": lambda t: t["k"]["KLASSE"], "dir": "ASC", "nulls": "LAST"},
                           {"label": "s.name", "fn": lambda t: t["s"]["NAME"], "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "esl/05-drei-tabellen.json", "dataset": "esl", "title": "Drei Tabellen: Schild, Produkt, Zuweisung",
        "sql": ("SELECT e.hardware_id, p.name, z.zugewiesen_am\nFROM esl_zuweisung z\n"
                "JOIN esl e ON z.esl_id = e.esl_id\nJOIN produkt p ON z.produkt_id = p.produkt_id\n"
                "WHERE z.entfernt_am IS NULL"),
        "sources": [("ESL_ZUWEISUNG", "z"), ("ESL", "e"), ("PRODUKT", "p")], "fromText": "FROM esl_zuweisung z",
        "joins": [
            {"type": "INNER", "syntax": "ANSI", "text": "JOIN esl e ON z.esl_id = e.esl_id",
             "condition": "z.esl_id = e.esl_id", "on": lambda t, e: t["z"]["ESL_ID"] == e["ESL_ID"],
             "fk": ("z", "FK_ZUW_ESL", "e"), "hints": ["hint.join.joinIsInner"]},
            {"type": "INNER", "syntax": "ANSI", "text": "JOIN produkt p ON z.produkt_id = p.produkt_id",
             "condition": "z.produkt_id = p.produkt_id", "on": lambda t, p: t["z"]["PRODUKT_ID"] == p["PRODUKT_ID"],
             "fk": ("z", "FK_ZUW_PRODUKT", "p"), "hints": ["hint.join.chain"]}],
        "where": {"text": "WHERE z.entfernt_am IS NULL", "condition": "z.entfernt_am IS NULL",
                  "nullColumn": "Z.ENTFERNT_AM", "pred": lambda t: t["z"]["ENTFERNT_AM"] is None,
                  "hints": ["hint.where.isNull"]},
        "select": {"text": "SELECT e.hardware_id, p.name, z.zugewiesen_am", "columns": [
            ("HARDWARE_ID", lambda t: t["e"]["HARDWARE_ID"], ("e", "HARDWARE_ID"), None),
            ("NAME", lambda t: t["p"]["NAME"], ("p", "NAME"), None),
            ("ZUGEWIESEN_AM", lambda t: t["z"]["ZUGEWIESEN_AM"], ("z", "ZUGEWIESEN_AM"), None)]},
    },
]


def error_example():
    """ORA-00923 because of a missing comma. Message text from Oracle docs as known to us;
    to be re-recorded against Oracle Free in milestone 5."""
    sql = "SELECT name note klasse_id\nFROM schueler"
    meta = TABLES["SCHUELER"]
    return {
        "formatVersion": FORMAT_VERSION, "source": "demo", "dataset": "schule",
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
    outputs += [(s["file"], s["dataset"], s["title"], build(s)) for s in JOIN_SPECS]
    outputs.sort(key=lambda o: (o[1] != "schule", o[0]))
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
