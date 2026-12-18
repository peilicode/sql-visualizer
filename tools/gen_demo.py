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
from decimal import ROUND_HALF_UP, Decimal, localcontext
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


def rng(sql, part, after=None):
    """Range of the first occurrence of part (after the first occurrence of `after`, if given)."""
    i = sql.index(part, sql.index(after) + len(after) if after else 0)
    return {"start": i, "end": i + len(part)}


def msg(key, **params):
    m = {"key": key}
    if params:
        m["params"] = params
    return m


# ---------------------------------------------------------------- step builder
# A "tuple" is one row of the (joined) intermediate result: {source_key: row dict or None}.
# Spec lambdas get the plain row for single-table queries and the tuple for joins.

FORMAT_VERSION = "1.3"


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

    # --- GROUP BY (or aggregates without GROUP BY: one group of all rows)
    grouped = "group" in spec
    if grouped:
        g = spec["group"]
        buckets = {}
        for t in current:
            k = tuple(fn(view(t)) for _l, fn, _s in g["keys"])
            buckets.setdefault(k, []).append(t)
        if not g["keys"] and not buckets:
            buckets[()] = []
        keys_sorted = oracle_sort(list(buckets), [(lambda k, i=i: k[i], "ASC", "LAST") for i in range(len(g["keys"]))])
        groups = []
        for k in keys_sorted:
            members = buckets[k]
            agg = {a["label"]: aggregate(a, [view(t) for t in members]) for a in g["aggregates"]}
            gid = "G:" + ("|".join("NULL" if v is None else v for v in k) if g["keys"] else "*")
            groups.append({"id": gid, "key": list(k), "agg": agg, "members": [row_id(t, n_all) for t in members],
                           "rows": [view(t) for t in members]})
        gcols = []
        for label, _fn, src in g["keys"]:
            if src and not single:
                src_key, src_col = src
                gcols.append({"label": label, "sourceTable": dict(zip(keys, [t for t, _ in sources]))[src_key],
                              "sourceColumn": src_col, "sourceAlias": dict(zip(keys, [a for _, a in sources]))[src_key]})
            else:
                gcols.append({"label": label, "sourceTable": sources[0][0] if src else None, "sourceColumn": src})
        gcols += [{"label": a["label"], "sourceTable": None, "sourceColumn": None, "expression": a["label"],
                   "type": expr_type(a["label"], [t for t, _ in sources])} for a in g["aggregates"]]
        if g["keys"]:
            expl = msg("step.groupBy", expressions=", ".join(g["expressions"]), groups=len(groups), rows=len(current))
        else:
            expl = msg("step.groupAll", rows=len(current))
        step = {"id": "groupBy", "clause": "GROUP_BY", "sqlRange": rng(sql, g["text"]), "explanation": expl,
                "columns": gcols,
                "rows": [{"rowId": gr["id"], "entities": [], "members": gr["members"], "status": "grouped",
                          "cells": gr["key"] + [gr["agg"][a["label"]] for a in g["aggregates"]]} for gr in groups],
                "rowCount": len(groups), "rowLimitHit": False,
                "detail": {"groupBy": {"expressions": g["expressions"], "aggregates": [
                    {k2: a[k2] for k2 in ("label", "function", "argument", "distinct")} for a in g["aggregates"]]}}}
        hints = [msg(h) for h in g.get("hints", [])]
        if "order" not in spec and g["keys"]:
            hints.append(msg("hint.group.noOrder"))
        if hints:
            step["hints"] = hints
        steps.append(step)
        current = groups

    def fv(t): return t if grouped else view(t)
    def rid(t): return t["id"] if grouped else row_id(t, n_all)

    def mk(t, status, cells, note=None, **extra):
        if grouped:
            d = {"rowId": t["id"], "entities": [], "members": t["members"], "status": status, "cells": cells}
        else:
            d = row(t, n_all, status, cells)
        if note:
            d["note"] = note
        d.update(extra)
        return d

    # --- HAVING
    if "having" in spec:
        h = spec["having"]
        out, kept = [], []
        for t in current:
            res = h["pred"](t)
            note = msg("note.where.nullIsUnknown", column=h["nullColumn"]) if res is None else None
            cells = [*t["key"], *[t["agg"][a["label"]] for a in spec["group"]["aggregates"]]]
            out.append(mk(t, "kept" if res else "removed", cells, note))
            if res:
                kept.append(t)
        step = {"id": "having", "clause": "HAVING", "sqlRange": rng(sql, h["text"]),
                "explanation": msg("step.having", condition=h["condition"], kept=len(kept),
                                   removed=len(current) - len(kept)),
                "columns": gcols, "rows": out, "rowCount": len(out), "rowLimitHit": False,
                "detail": {"condition": h["condition"]}}
        if h.get("hints"):
            step["hints"] = [msg(x) for x in h["hints"]]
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
            typ = expr_type(expr, [t for t, _ in sources])
            if typ:
                c["type"] = typ
        selcols.append(c)

    def project(t): return [fn(fv(t)) for _l, fn, _s, _e in sel["columns"]]

    step = {"id": "select", "clause": "SELECT", "sqlRange": rng(sql, sel["text"]),
            "explanation": msg("step.select", columns=", ".join(c["label"] for c in selcols)),
            "columns": selcols, "rows": [mk(t, "kept", project(t)) for t in current],
            "rowCount": len(current), "rowLimitHit": False}
    if sel.get("hints"):
        step["hints"] = [msg(h) for h in sel["hints"]]
    steps.append(step)

    # --- DISTINCT
    if "distinct" in spec:
        d = spec["distinct"]
        first, out, kept = {}, [], []
        for t in current:
            cells = project(t)
            k = tuple(cells)  # NULLs count as equal for DISTINCT
            if k in first:
                f = first[k]
                out.append(mk(t, "merged", cells, msg("note.distinct.duplicate", row=", ".join(
                    "NULL" if v is None else v for v in project(f))), mergedInto=rid(f)))
            else:
                first[k] = t
                out.append(mk(t, "kept", cells))
                kept.append(t)
        step = {"id": "distinct", "clause": "DISTINCT", "sqlRange": rng(sql, d["text"]),
                "explanation": msg("step.distinct", kept=len(kept), merged=len(current) - len(kept)),
                "columns": selcols, "rows": out, "rowCount": len(out), "rowLimitHit": False}
        if d.get("hints"):
            step["hints"] = [msg(x) for x in d["hints"]]
        steps.append(step)
        current = kept

    # --- ORDER BY
    if "order" in spec:
        o = spec["order"]
        current = oracle_sort(current, [(lambda t, f=k["fn"]: f(fv(t)), k["dir"], k["nulls"]) for k in o["keys"]])
        step = {"id": "orderBy", "clause": "ORDER_BY", "sqlRange": rng(sql, o["text"]),
                "explanation": msg("step.orderBy", keys=o["keysText"]),
                "columns": selcols, "rows": [mk(t, "kept", project(t)) for t in current],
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
        out = [mk(t, "kept" if i < nrows else "removed", project(t)) for i, t in enumerate(current)]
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
                   "rows": [{"rowId": rid(t), "cells": project(t)} for t in current],
                   "rowCount": len(current), "rowLimitHit": False},
        "error": None,
    }


def fmt_num(d):
    """Oracle-like NUMBER text: no exponent, no trailing zeros, at most 40 significant digits."""
    with localcontext() as ctx:
        ctx.prec = 40
        d = +d
    t = format(d.normalize(), "f")
    return "0" if t in ("-0", "") else t


def oracle_number(d):
    """Round like Oracle NUMBER: 20 base-100 digits, i.e. 40 significant decimal digits when the leading
    base-100 digit has two decimal digits, else 39 (checked against Oracle 23.26: AVG = 61.66…67 with 38 decimals)."""
    if d == 0:
        return d
    adj = d.adjusted()
    sig = 40 if adj % 2 else 39
    with localcontext() as ctx:
        ctx.prec = 80
        return d.quantize(Decimal(1).scaleb(adj - sig + 1), rounding=ROUND_HALF_UP)


def aggregate(a, rows):
    """COUNT/SUM/AVG/MIN/MAX like Oracle: NULLs are ignored (except COUNT(*)), empty → NULL (COUNT → 0)."""
    if a["argument"] == "*":
        return str(len(rows))
    vals = [a["fn"](r) for r in rows]
    vals = [v for v in vals if v is not None]
    if a["distinct"]:
        vals = list(dict.fromkeys(vals))
    f = a["function"]
    if f == "COUNT":
        return str(len(vals))
    if not vals:
        return None
    if f in ("MIN", "MAX"):
        best = vals[0]
        for v in vals[1:]:
            c = cmp_values(v, best)
            if (c < 0 and f == "MIN") or (c > 0 and f == "MAX"):
                best = v
        return best
    total = sum(Decimal(v) for v in vals)
    if f == "SUM":
        return fmt_num(total)
    with localcontext() as ctx:
        ctx.prec = 60
        return fmt_num(oracle_number(total / len(vals)))


AGG_RE = re.compile(r"^\s*(COUNT|SUM|AVG|MIN|MAX|ROUND)\s*\(\s*(?:\w+\.)?(\w+|\*)", re.I)


def expr_type(expr, tables):
    """Oracle type of an aggregate expression: NUMBER, or for MIN/MAX the argument column's type."""
    m = AGG_RE.match(expr or "")
    if not m:
        return None
    func, arg = m.group(1).upper(), m.group(2).upper()
    if func in ("MIN", "MAX"):
        for table in tables:
            for c in TABLES[table]["columns"]:
                if c["name"] == arg:
                    return c["type"]
        return None
    return "NUMBER"


def agg(label, function, argument, fn=None, distinct=False):
    return {"label": label, "function": function, "argument": argument, "distinct": distinct, "fn": fn}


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


# ---------------------------------------------------------------- M3: GROUP BY, HAVING, DISTINCT
def gkey(i=0): return lambda g: g["key"][i]
def gagg(label): return lambda g: g["agg"][label]


def num_cmp(fn, op, limit):
    """Comparison on a value that may be NULL → True/False/None."""
    def p(x):
        v = fn(x)
        if v is None:
            return None
        return {"<=": Decimal(v) <= Decimal(limit), ">=": Decimal(v) >= Decimal(limit)}[op]
    return p


def oracle_round(v, digits):
    if v is None:
        return None
    q = Decimal(1).scaleb(-digits)
    return fmt_num(Decimal(v).quantize(q, rounding="ROUND_HALF_UP"))


KLASSE_KEY = ("KLASSE_ID", get("KLASSE_ID"), "KLASSE_ID")
ORDER_KLASSE = {"text": "ORDER BY klasse_id", "keysText": "klasse_id",
                "keys": [{"label": "klasse_id", "fn": gkey(), "dir": "ASC", "nulls": "LAST"}]}


def school_group(file, title, sql, select_text, aggs, sel_cols, group_hints=(), where=None, having=None,
                 order=ORDER_KLASSE, sel_hints=()):
    spec = {"file": file, "dataset": "schule", "title": title, "sql": sql,
            "table": "SCHUELER", "fromText": "FROM schueler",
            "group": {"text": "GROUP BY klasse_id", "expressions": ["klasse_id"], "keys": [KLASSE_KEY],
                      "aggregates": aggs, "hints": list(group_hints)},
            "select": {"text": select_text, "hints": list(sel_hints), "columns": sel_cols}}
    if where:
        spec["where"] = where
    if having:
        spec["having"] = having
    if order:
        spec["order"] = order
    return spec


COUNT_STAR = agg("COUNT(*)", "COUNT", "*")
AVG_NOTE = agg("AVG(note)", "AVG", "note", get("NOTE"))

GROUP_SPECS = [
    school_group(
        "schule/13-count-pro-klasse.json", "COUNT pro Klasse – auch für NULL",
        "SELECT klasse_id, COUNT(*) AS anzahl\nFROM schueler\nGROUP BY klasse_id\nORDER BY klasse_id",
        "SELECT klasse_id, COUNT(*) AS anzahl", [COUNT_STAR],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("ANZAHL", gagg("COUNT(*)"), None, "COUNT(*)")],
        group_hints=["hint.group.nullGroup"]),
    school_group(
        "schule/14-avg-min-max.json", "Durchschnitt, beste und schlechteste Note",
        "SELECT klasse_id, AVG(note) AS schnitt,\n       MIN(note) AS beste, MAX(note) AS schlechteste\n"
        "FROM schueler\nGROUP BY klasse_id\nORDER BY klasse_id",
        "SELECT klasse_id, AVG(note) AS schnitt,\n       MIN(note) AS beste, MAX(note) AS schlechteste",
        [AVG_NOTE, agg("MIN(note)", "MIN", "note", get("NOTE")), agg("MAX(note)", "MAX", "note", get("NOTE"))],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("SCHNITT", gagg("AVG(note)"), None, "AVG(note)"),
         ("BESTE", gagg("MIN(note)"), None, "MIN(note)"), ("SCHLECHTESTE", gagg("MAX(note)"), None, "MAX(note)")],
        group_hints=["hint.group.aggIgnoresNull"]),
    school_group(
        "schule/15-count-stern-spalte.json", "COUNT(*) oder COUNT(note)?",
        "SELECT klasse_id, COUNT(*) AS zeilen, COUNT(note) AS mit_note\nFROM schueler\nGROUP BY klasse_id\n"
        "ORDER BY klasse_id",
        "SELECT klasse_id, COUNT(*) AS zeilen, COUNT(note) AS mit_note",
        [COUNT_STAR, agg("COUNT(note)", "COUNT", "note", get("NOTE"))],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("ZEILEN", gagg("COUNT(*)"), None, "COUNT(*)"),
         ("MIT_NOTE", gagg("COUNT(note)"), None, "COUNT(note)")],
        group_hints=["hint.group.countStarVsColumn"]),
    {
        "file": "schule/16-ohne-group-by.json", "dataset": "schule", "title": "Aggregat ohne GROUP BY: eine Gruppe",
        "sql": "SELECT COUNT(*) AS anzahl, COUNT(note) AS mit_note, MIN(note) AS beste\nFROM schueler",
        "table": "SCHUELER", "fromText": "FROM schueler",
        "group": {"text": "COUNT(*)", "expressions": [], "keys": [],
                  "aggregates": [COUNT_STAR, agg("COUNT(note)", "COUNT", "note", get("NOTE")),
                                 agg("MIN(note)", "MIN", "note", get("NOTE"))],
                  "hints": ["hint.group.allOneGroup"]},
        "select": {"text": "SELECT COUNT(*) AS anzahl, COUNT(note) AS mit_note, MIN(note) AS beste", "columns": [
            ("ANZAHL", gagg("COUNT(*)"), None, "COUNT(*)"), ("MIT_NOTE", gagg("COUNT(note)"), None, "COUNT(note)"),
            ("BESTE", gagg("MIN(note)"), None, "MIN(note)")]},
    },
    school_group(
        "schule/17-having.json", "HAVING: nur Klassen mit mindestens 2",
        "SELECT klasse_id, COUNT(*) AS anzahl\nFROM schueler\nGROUP BY klasse_id\nHAVING COUNT(*) >= 2\n"
        "ORDER BY klasse_id",
        "SELECT klasse_id, COUNT(*) AS anzahl", [COUNT_STAR],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("ANZAHL", gagg("COUNT(*)"), None, "COUNT(*)")],
        having={"text": "HAVING COUNT(*) >= 2", "condition": "COUNT(*) >= 2", "nullColumn": "COUNT(*)",
                "pred": num_cmp(gagg("COUNT(*)"), ">=", 2), "hints": ["hint.having.afterGroup"]}),
    school_group(
        "schule/18-where-vor-group.json", "WHERE filtert Zeilen vor dem Gruppieren",
        "SELECT klasse_id, COUNT(*) AS gute\nFROM schueler\nWHERE note <= 3\nGROUP BY klasse_id\nORDER BY klasse_id",
        "SELECT klasse_id, COUNT(*) AS gute", [COUNT_STAR],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("GUTE", gagg("COUNT(*)"), None, "COUNT(*)")],
        where={"text": "WHERE note <= 3", "condition": "note <= 3", "pred": le("NOTE", 3), "nullColumn": "NOTE",
               "hints": ["hint.where.beforeGroup"]}),
    school_group(
        "schule/19-having-nach-group.json", "HAVING filtert Gruppen nach dem Gruppieren",
        "SELECT klasse_id, AVG(note) AS schnitt\nFROM schueler\nGROUP BY klasse_id\nHAVING AVG(note) <= 3\n"
        "ORDER BY klasse_id",
        "SELECT klasse_id, AVG(note) AS schnitt", [AVG_NOTE],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("SCHNITT", gagg("AVG(note)"), None, "AVG(note)")],
        having={"text": "HAVING AVG(note) <= 3", "condition": "AVG(note) <= 3", "nullColumn": "AVG(note)",
                "pred": num_cmp(gagg("AVG(note)"), "<=", 3), "hints": ["hint.having.vsWhere"]}),
    {
        "file": "schule/20-distinct.json", "dataset": "schule", "title": "DISTINCT: doppelte Zeilen zusammenlegen",
        "sql": "SELECT DISTINCT klasse_id\nFROM schueler\nORDER BY klasse_id",
        "table": "SCHUELER", "fromText": "FROM schueler",
        "select": {"text": "SELECT DISTINCT klasse_id", "columns": [("KLASSE_ID", get("KLASSE_ID"), "KLASSE_ID", None)]},
        "distinct": {"text": "DISTINCT", "hints": ["hint.distinct.nullEqual"]},
        "order": {"text": "ORDER BY klasse_id", "keysText": "klasse_id",
                  "keys": [{"label": "klasse_id", "fn": get("KLASSE_ID"), "dir": "ASC", "nulls": "LAST"}]},
    },
    school_group(
        "schule/21-group-order.json", "Größte Klasse zuerst",
        "SELECT klasse_id, COUNT(*) AS anzahl\nFROM schueler\nWHERE klasse_id IS NOT NULL\nGROUP BY klasse_id\n"
        "ORDER BY anzahl DESC, klasse_id",
        "SELECT klasse_id, COUNT(*) AS anzahl", [COUNT_STAR],
        [("KLASSE_ID", gkey(), "KLASSE_ID", None), ("ANZAHL", gagg("COUNT(*)"), None, "COUNT(*)")],
        where={"text": "WHERE klasse_id IS NOT NULL", "condition": "klasse_id IS NOT NULL",
               "pred": lambda r: r["KLASSE_ID"] is not None, "nullColumn": "KLASSE_ID"},
        order={"text": "ORDER BY anzahl DESC, klasse_id", "keysText": "anzahl DESC, klasse_id",
               "hints": ["hint.orderBy.alias"],
               "keys": [{"label": "anzahl", "fn": gagg("COUNT(*)"), "dir": "DESC", "nulls": "FIRST"},
                        {"label": "klasse_id", "fn": gkey(), "dir": "ASC", "nulls": "LAST"}]}),
    {
        "file": "schule/22-join-group.json", "dataset": "schule", "title": "JOIN + GROUP BY: auch leere Klassen",
        "sql": ("SELECT k.klasse, COUNT(s.id) AS anzahl\nFROM klasse k\n"
                "LEFT JOIN schueler s ON s.klasse_id = k.id\nGROUP BY k.klasse\nORDER BY k.klasse"),
        "sources": [("KLASSE", "k"), ("SCHUELER", "s")], "fromText": "FROM klasse k",
        "joins": [{"type": "LEFT", "syntax": "ANSI", "text": "LEFT JOIN schueler s ON s.klasse_id = k.id",
                   "condition": "s.klasse_id = k.id", "on": lambda t, s: s["KLASSE_ID"] == t["k"]["ID"],
                   "fk": ("s", "FK_SCHUELER_KLASSE", "k"), "hints": ["hint.join.outerNull"]}],
        "group": {"text": "GROUP BY k.klasse", "expressions": ["k.klasse"],
                  "keys": [("KLASSE", lambda t: t["k"]["KLASSE"], ("k", "KLASSE"))],
                  "aggregates": [agg("COUNT(s.id)", "COUNT", "s.id", lambda t: t["s"]["ID"] if t["s"] else None)],
                  "hints": ["hint.group.countZeroJoin"]},
        "select": {"text": "SELECT k.klasse, COUNT(s.id) AS anzahl", "columns": [
            ("KLASSE", gkey(), ("k", "KLASSE"), None), ("ANZAHL", gagg("COUNT(s.id)"), None, "COUNT(s.id)")]},
        "order": {"text": "ORDER BY k.klasse", "keysText": "k.klasse",
                  "keys": [{"label": "k.klasse", "fn": gkey(), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "esl/06-status-gruppen.json", "dataset": "esl", "title": "Preisschilder pro Status mit Ø Akku",
        "sql": ("SELECT status, COUNT(*) AS anzahl,\n       ROUND(AVG(batterie_prozent), 1) AS akku\n"
                "FROM esl\nGROUP BY status\nORDER BY anzahl DESC, status"),
        "table": "ESL", "fromText": "FROM esl",
        "group": {"text": "GROUP BY status", "expressions": ["status"], "keys": [("STATUS", get("STATUS"), "STATUS")],
                  "aggregates": [COUNT_STAR, agg("AVG(batterie_prozent)", "AVG", "batterie_prozent",
                                                 get("BATTERIE_PROZENT"))]},
        "select": {"text": "SELECT status, COUNT(*) AS anzahl,\n       ROUND(AVG(batterie_prozent), 1) AS akku",
                   "hints": ["hint.group.roundAvg"], "columns": [
            ("STATUS", gkey(), "STATUS", None), ("ANZAHL", gagg("COUNT(*)"), None, "COUNT(*)"),
            ("AKKU", lambda g: oracle_round(g["agg"]["AVG(batterie_prozent)"], 1), None,
             "ROUND(AVG(batterie_prozent), 1)")]},
        "order": {"text": "ORDER BY anzahl DESC, status", "keysText": "anzahl DESC, status",
                  "keys": [{"label": "anzahl", "fn": gagg("COUNT(*)"), "dir": "DESC", "nulls": "FIRST"},
                           {"label": "status", "fn": gkey(), "dir": "ASC", "nulls": "LAST"}]},
    },
    {
        "file": "esl/07-preistyp.json", "dataset": "esl", "title": "Billigster und teuerster Preis pro Preistyp",
        "sql": ("SELECT preistyp, COUNT(*) AS anzahl,\n       MIN(betrag) AS billigster, MAX(betrag) AS teuerster\n"
                "FROM preis\nGROUP BY preistyp"),
        "table": "PREIS", "fromText": "FROM preis",
        "group": {"text": "GROUP BY preistyp", "expressions": ["preistyp"],
                  "keys": [("PREISTYP", get("PREISTYP"), "PREISTYP")],
                  "aggregates": [COUNT_STAR, agg("MIN(betrag)", "MIN", "betrag", get("BETRAG")),
                                 agg("MAX(betrag)", "MAX", "betrag", get("BETRAG"))]},
        "select": {"text": "SELECT preistyp, COUNT(*) AS anzahl,\n       MIN(betrag) AS billigster, MAX(betrag) AS teuerster",
                   "columns": [
            ("PREISTYP", gkey(), "PREISTYP", None), ("ANZAHL", gagg("COUNT(*)"), None, "COUNT(*)"),
            ("BILLIGSTER", gagg("MIN(betrag)"), None, "MIN(betrag)"),
            ("TEUERSTER", gagg("MAX(betrag)"), None, "MAX(betrag)")]},
    },
    {
        "file": "esl/08-having-filiale.json", "dataset": "esl", "title": "Filialen mit mindestens 7 Preisen",
        "sql": ("SELECT filiale_id, COUNT(*) AS preise\nFROM preis\nGROUP BY filiale_id\n"
                "HAVING COUNT(*) >= 7\nORDER BY filiale_id"),
        "table": "PREIS", "fromText": "FROM preis",
        "group": {"text": "GROUP BY filiale_id", "expressions": ["filiale_id"],
                  "keys": [("FILIALE_ID", get("FILIALE_ID"), "FILIALE_ID")], "aggregates": [COUNT_STAR]},
        "having": {"text": "HAVING COUNT(*) >= 7", "condition": "COUNT(*) >= 7", "nullColumn": "COUNT(*)",
                   "pred": num_cmp(gagg("COUNT(*)"), ">=", 7), "hints": ["hint.having.afterGroup"]},
        "select": {"text": "SELECT filiale_id, COUNT(*) AS preise", "columns": [
            ("FILIALE_ID", gkey(), "FILIALE_ID", None), ("PREISE", gagg("COUNT(*)"), None, "COUNT(*)")]},
        "order": {"text": "ORDER BY filiale_id", "keysText": "filiale_id",
                  "keys": [{"label": "filiale_id", "fn": gkey(), "dir": "ASC", "nulls": "LAST"}]},
    },
]


def group_error_example():
    """ORA-00979: a column in SELECT that is neither grouped nor aggregated (text recorded from Oracle 23.26)."""
    sql = "SELECT s.name, COUNT(*)\nFROM schueler s\nGROUP BY s.klasse_id"
    meta = TABLES["SCHUELER"]
    return {
        "formatVersion": FORMAT_VERSION, "source": "demo", "dataset": "schule",
        "statement": {"sql": sql, "kind": "SELECT", "sources": [{"table": "SCHUELER", "alias": "s"}]},
        "schema": {"tables": [dict(name="SCHUELER", owner=None, **meta, rowCount=len(DATA["schule"]["SCHUELER"]))]},
        "entities": {}, "steps": [], "result": None,
        "error": {"code": "ORA-00979", "message": 'ORA-00979: "S"."NAME": must appear in the GROUP BY clause or be used in an aggregate function',
                  "friendly": msg("error.notGroupBy", column="s.name", groupBy="s.klasse_id"),
                  "sqlRange": rng(sql, "s.name")},
    }


def error_example():
    """ORA-00923 because of a missing comma (text recorded from Oracle 23.26)."""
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


# ---------------------------------------------------------------- M4: DML (dry run) and DDL
# ORA message texts recorded over JDBC from Oracle AI Database 26ai Free 23.26.4 (2026-12-12); the
# schema owner is shown as DEMO. The "Help: https://docs.oracle.com/…" line is left out (the backend does
# the same). For multi-column keys the separator in ORA-03301 is not verified (no demo uses one).
OWNER = "DEMO"

# CHECK constraints as Python predicates: True / False / None (UNKNOWN passes a CHECK, like in Oracle).
CHECK_PREDICATES = {
    "CK_SCHUELER_NOTE": lambda r: None if r["NOTE"] is None else 1 <= Decimal(r["NOTE"]) <= 5,
    "CK_PREIS_BETRAG": lambda r: Decimal(r["BETRAG"]) > 0,
}

ORA = {
    "PK": ("ORA-00001", "ORA-00001: unique constraint ({owner}.{name}) violated on table {owner}.{table} columns ({cols})\n"
                        "ORA-03301: (ORA-00001 details) row with column values ({vals}) already exists"),
    "UK": ("ORA-00001", "ORA-00001: unique constraint ({owner}.{name}) violated on table {owner}.{table} columns ({cols})\n"
                        "ORA-03301: (ORA-00001 details) row with column values ({vals}) already exists"),
    "FK": ("ORA-02291", "ORA-02291: integrity constraint ({owner}.{name}) violated - parent key not found"),
    "FK_CHILD": ("ORA-02292", "ORA-02292: integrity constraint ({owner}.{name}) violated - child record found"),
    "CHECK": ("ORA-02290", "ORA-02290: check constraint ({owner}.{name}) violated"),
    "NOT_NULL": ("ORA-01400", 'ORA-01400: cannot insert NULL into ("{owner}"."{table}"."{column}")'),
}


def public_violation(v):
    """The violation fact for the step JSON (without the helper fields for the ORA text)."""
    return {k: v[k] for k in ("constraint", "kind", "column") if k in v}


def key_text(table, violation):
    """cols / vals for the ORA-00001 + ORA-03301 text, e.g. (ID) and (ID:1) or (KLASSE:'3AHIF')."""
    cols = violation.get("keyColumns") or []
    types = {c["name"]: c["type"] for c in TABLES[table]["columns"]}
    vals = [f"{c}:{v}" if types[c] == "NUMBER" else f"{c}:'{v}'" for c, v in zip(cols, violation.get("keyValues") or [])]
    return {"cols": ", ".join(cols), "vals": ", ".join(vals)}


KIND_KEY = {"PK": "pk", "UK": "uk", "FK": "fk", "FK_CHILD": "fkChild", "CHECK": "check", "NOT_NULL": "notNull"}


def find_violation(dataset, table, row, others, kind_of_change, old=None):
    """First constraint `row` breaks, given the other rows of the table after the change.
    Returns {"constraint", "kind", "column"} or None. Order: NOT NULL, CHECK, PK, UK, FK, FK_CHILD."""
    meta = TABLES[table]
    data = DATA[dataset]
    if kind_of_change in ("INSERT", "UPDATE"):
        for c in meta["columns"]:
            if not c["nullable"] and row[c["name"]] is None:
                return {"constraint": f"NOT NULL {c['name']}", "kind": "NOT_NULL", "column": c["name"]}
        for ck_ in meta["checks"]:
            pred = CHECK_PREDICATES.get(ck_["name"])
            if pred and pred(row) is False:
                return {"constraint": ck_["name"], "kind": "CHECK", "column": None}
        keys = [("PK", meta["primaryKey"])] + [("UK", u) for u in meta["uniqueKeys"]]
        for kind, key in keys:
            vals = [row[c] for c in key["columns"]]
            if any(v is None for v in vals):
                continue
            if any([o[c] for c in key["columns"]] == vals for o in others):
                return {"constraint": key["name"], "kind": kind, "column": None,
                        "keyColumns": key["columns"], "keyValues": vals}
        for f in meta["foreignKeys"]:
            vals = [row[c] for c in f["columns"]]
            if any(v is None for v in vals) or f["refTable"] not in data:
                continue
            if not any([p[c] for c in f["refColumns"]] == vals for p in data[f["refTable"]]):
                return {"constraint": f["name"], "kind": "FK", "column": None}
    if kind_of_change in ("DELETE", "UPDATE"):
        source = old or row
        for child, cmeta in TABLES.items():
            for f in cmeta["foreignKeys"]:
                if f["refTable"] != table or child not in data:
                    continue
                if kind_of_change == "UPDATE" and [row[c] for c in f["refColumns"]] == [source[c] for c in f["refColumns"]]:
                    continue
                vals = [source[c] for c in f["refColumns"]]
                if any([ch[c] for c in f["columns"]] == vals for ch in data[child]):
                    return {"constraint": f["name"], "kind": "FK_CHILD", "column": None}
    return None


def build_dml(spec):
    sql, kind, table = spec["sql"], spec["kind"], spec["table"]
    data = DATA[spec["dataset"]]
    meta = TABLES[table]
    pkcols = meta["primaryKey"]["columns"]
    colnames = [c["name"] for c in meta["columns"]]
    rows = [dict(r) for r in data[table]]

    def eid(r): return f"{table}#" + "|".join(r[c] or "NULL" for c in pkcols)
    entities = {eid(r): {"table": table, "key": {c: r[c] for c in pkcols}, "values": dict(r)} for r in rows}
    ids = {id(r): eid(r) for r in rows}
    columns = [{"label": c, "sourceTable": table, "sourceColumn": c} for c in colnames]
    cells = lambda r: [r[c] for c in colnames]

    def mk(r, status, note=None, **extra):
        d = {"rowId": ids[id(r)], "entities": [ids[id(r)]], "status": status, "cells": cells(r)}
        if note:
            d["note"] = note
        d.update(extra)
        return d

    steps = [{"id": "table", "clause": "FROM", "sqlRange": rng(sql, spec["tableText"]),
              "explanation": msg("step.dml.table", table=table, rows=len(rows), action=kind),
              "columns": columns, "rows": [mk(r, "kept") for r in rows], "rowCount": len(rows), "rowLimitHit": False}]

    affected = rows
    if "where" in spec:
        w = spec["where"]
        out, affected = [], []
        for r in rows:
            res = w["pred"](r)
            note = msg("note.where.nullIsUnknown", column=w["nullColumn"]) if res is None else None
            out.append(mk(r, "kept" if res else "removed", note))
            if res:
                affected.append(r)
        steps.append({"id": "where", "clause": "WHERE", "sqlRange": rng(sql, w["text"]),
                      "explanation": msg("step.dml.where", condition=w["condition"], affected=len(affected),
                                         action=kind),
                      "columns": columns, "rows": out, "rowCount": len(out), "rowLimitHit": False,
                      "detail": {"condition": w["condition"]}})

    violation, offender, after_rows, done = None, None, [r for r in rows], 0
    action_rows = []
    if kind == "INSERT":
        new = {c: spec["values"].get(c) for c in colnames}
        entities[f"{table}#new1"] = {"table": table, "key": {c: new[c] for c in pkcols}, "values": dict(new),
                                     "isNew": True}
        ids[id(new)] = f"{table}#new1"
        violation = find_violation(spec["dataset"], table, new, rows, "INSERT")
        action_rows = [mk(r, "kept") for r in rows]
        if violation:
            offender = new
            action_rows.append(mk(new, "violation", violation=public_violation(violation)))
        else:
            action_rows.append(mk(new, "inserted"))
            after_rows = rows + [new]
            done = 1
    else:
        aff = {id(r) for r in affected}
        result_rows = []
        stopped = False
        for r in rows:
            if id(r) not in aff:
                action_rows.append(mk(r, "kept"))
                result_rows.append(r)
                continue
            if stopped:
                action_rows.append(mk(r, "kept", msg("note.dml.notReached")))
                result_rows.append(r)
                continue
            if kind == "DELETE":
                v = find_violation(spec["dataset"], table, r, [], "DELETE")
                if v:
                    violation, offender, stopped = v, r, True
                    action_rows.append(mk(r, "violation", violation=public_violation(v)))
                    result_rows.append(r)
                else:
                    action_rows.append(mk(r, "deleted"))
                    done += 1
            else:  # UPDATE
                new = dict(r)
                for c, fn in spec["set"].items():
                    new[c] = fn(r)
                changes = [{"column": c, "old": r[c], "new": new[c]} for c in spec["set"] if r[c] != new[c]
                           or c in spec["set"]]
                others = [o for o in rows if o is not r]
                v = find_violation(spec["dataset"], table, new, others, "UPDATE", old=r)
                ids[id(new)] = ids[id(r)]
                if v:
                    violation, offender, stopped = v, r, True
                    action_rows.append(mk(new, "violation", changes=changes, violation=public_violation(v)))
                    result_rows.append(r)
                else:
                    action_rows.append(mk(new, "updated", changes=changes))
                    result_rows.append(new)
                    done += 1
        after_rows = result_rows
    act = spec["action"]
    action_params = dict(table=table, rows=done if not violation else len([x for x in action_rows
                                                                           if x["status"] != "kept"]))
    step = {"id": kind.lower(), "clause": kind, "sqlRange": rng(sql, act["text"]),
            "explanation": msg(f"step.dml.{kind.lower()}" + ("Violation" if violation else ""),
                               **action_params, **(act.get("params") or {}),
                               **({"constraint": violation["constraint"]} if violation else {})),
            "columns": columns, "rows": action_rows, "rowCount": len(action_rows), "rowLimitHit": False}
    hints = list(act.get("hints", []))
    if violation:
        hints.append(f"hint.violation.{KIND_KEY[violation['kind']]}")
    if hints:
        step["hints"] = [msg(h) for h in hints]
    steps.append(step)

    steps.append({"id": "rollback", "clause": "ROLLBACK", "sqlRange": None,
                  "explanation": msg("step.rollback.statement" if violation else "step.rollback.demo",
                                     rows=done, table=table),
                  "hints": [msg("hint.rollback.statement" if violation else "hint.rollback.demo")],
                  "columns": columns, "rows": [mk(r, "kept") for r in rows], "rowCount": len(rows),
                  "rowLimitHit": False,
                  "detail": {"transaction": {"kind": "STATEMENT_ROLLBACK" if violation else "ROLLBACK"}}})

    error = None
    if violation:
        code, text = ORA[violation["kind"]]
        error = {"code": code,
                 "message": text.format(owner=OWNER, name=violation["constraint"], table=table,
                                        column=violation.get("column"), **key_text(table, violation)),
                 "friendly": msg(f"error.violation.{KIND_KEY[violation['kind']]}", constraint=violation["constraint"],
                                 table=table, column=violation.get("column") or ""),
                 "sqlRange": rng(sql, spec["errorText"], spec.get("errorAfter"))}
    return {
        "formatVersion": FORMAT_VERSION, "source": "demo", "dataset": spec["dataset"],
        "statement": {"sql": sql, "kind": kind, "sources": [{"table": table, "alias": None}]},
        "schema": {"tables": [dict(name=table, owner=None, **TABLES[table], rowCount=len(rows))]},
        "entities": entities, "steps": steps,
        "result": None if violation else {"columns": columns,
                                           "rows": [{"rowId": ids[id(r)], "cells": cells(r)} for r in after_rows],
                                           "rowCount": len(after_rows), "rowLimitHit": False},
        "error": error,
        "dml": {"rowsAffected": 0 if violation else done},
    }


def num_op(col, fn, scale):
    """Arithmetic on a NUMBER column, rounded to the column scale like Oracle stores it (NULL stays NULL)."""
    def f(r):
        v = r[col]
        if v is None:
            return None
        res = fn(Decimal(v))
        q = Decimal(1).scaleb(-scale)
        return fmt_num(res.quantize(q, rounding="ROUND_HALF_UP"))
    return f


SCHUELER_INSERT = "INSERT INTO schueler (id, name, note, klasse_id)"

DML_SPECS = [
    {"file": "schule/24-insert.json", "dataset": "schule", "title": "INSERT: neue Schülerin",
     "sql": f"{SCHUELER_INSERT}\nVALUES (9, 'Jana', 2, 3)", "kind": "INSERT", "table": "SCHUELER",
     "tableText": "INSERT INTO schueler", "values": {"ID": "9", "NAME": "Jana", "NOTE": "2", "KLASSE_ID": "3"},
     "action": {"text": "VALUES (9, 'Jana', 2, 3)"}, "errorText": "VALUES"},
    {"file": "schule/25-update.json", "dataset": "schule", "title": "UPDATE: Noten verbessern",
     "sql": "UPDATE schueler\nSET note = note - 1\nWHERE klasse_id = 2", "kind": "UPDATE", "table": "SCHUELER",
     "tableText": "UPDATE schueler", "set": {"NOTE": num_op("NOTE", lambda v: v - 1, 0)},
     "where": {"text": "WHERE klasse_id = 2", "condition": "klasse_id = 2", "nullColumn": "KLASSE_ID",
               "pred": lambda r: None if r["KLASSE_ID"] is None else r["KLASSE_ID"] == "2"},
     "action": {"text": "SET note = note - 1", "hints": ["hint.update.whereMatters"]}, "errorText": "SET"},
    {"file": "schule/26-delete.json", "dataset": "schule", "title": "DELETE: Schüler ohne Note",
     "sql": "DELETE FROM schueler\nWHERE note IS NULL", "kind": "DELETE", "table": "SCHUELER",
     "tableText": "DELETE FROM schueler",
     "where": {"text": "WHERE note IS NULL", "condition": "note IS NULL", "nullColumn": "NOTE",
               "pred": lambda r: r["NOTE"] is None},
     "action": {"text": "DELETE FROM schueler", "hints": ["hint.delete.whereMatters"]}, "errorText": "DELETE"},
    {"file": "schule/27-fehler-pk.json", "dataset": "schule", "title": "Fehler: Primärschlüssel doppelt",
     "sql": f"{SCHUELER_INSERT}\nVALUES (1, 'Max', 2, 1)", "kind": "INSERT", "table": "SCHUELER",
     "tableText": "INSERT INTO schueler", "values": {"ID": "1", "NAME": "Max", "NOTE": "2", "KLASSE_ID": "1"},
     "action": {"text": "VALUES (1, 'Max', 2, 1)"}, "errorText": "1"},
    {"file": "schule/28-fehler-unique.json", "dataset": "schule", "title": "Fehler: Klassenname schon vergeben",
     "sql": "INSERT INTO klasse (id, klasse)\nVALUES (5, '3AHIF')", "kind": "INSERT", "table": "KLASSE",
     "tableText": "INSERT INTO klasse", "values": {"ID": "5", "KLASSE": "3AHIF"},
     "action": {"text": "VALUES (5, '3AHIF')"}, "errorText": "'3AHIF'"},
    {"file": "schule/29-fehler-fk.json", "dataset": "schule", "title": "Fehler: Klasse gibt es nicht",
     "sql": f"{SCHUELER_INSERT}\nVALUES (9, 'Jana', 2, 9)", "kind": "INSERT", "table": "SCHUELER",
     "tableText": "INSERT INTO schueler", "values": {"ID": "9", "NAME": "Jana", "NOTE": "2", "KLASSE_ID": "9"},
     "action": {"text": "VALUES (9, 'Jana', 2, 9)"}, "errorText": "9", "errorAfter": "2, "},
    {"file": "schule/30-fehler-fk-delete.json", "dataset": "schule", "title": "Fehler: Klasse hat noch Schüler:innen",
     "sql": "DELETE FROM klasse\nWHERE id = 1", "kind": "DELETE", "table": "KLASSE", "tableText": "DELETE FROM klasse",
     "where": {"text": "WHERE id = 1", "condition": "id = 1", "nullColumn": "ID", "pred": lambda r: r["ID"] == "1"},
     "action": {"text": "DELETE FROM klasse"}, "errorText": "DELETE FROM klasse"},
    {"file": "schule/31-fehler-check.json", "dataset": "schule", "title": "Fehler: Note 6 – alles wird zurückgenommen",
     "sql": "UPDATE schueler\nSET note = note + 1", "kind": "UPDATE", "table": "SCHUELER",
     "tableText": "UPDATE schueler", "set": {"NOTE": num_op("NOTE", lambda v: v + 1, 0)},
     "action": {"text": "SET note = note + 1", "hints": ["hint.check.nullPasses"]}, "errorText": "note + 1"},
    {"file": "schule/32-fehler-not-null.json", "dataset": "schule", "title": "Fehler: Name fehlt",
     "sql": "INSERT INTO schueler (id, note, klasse_id)\nVALUES (9, 2, 1)", "kind": "INSERT", "table": "SCHUELER",
     "tableText": "INSERT INTO schueler", "values": {"ID": "9", "NOTE": "2", "KLASSE_ID": "1"},
     "action": {"text": "VALUES (9, 2, 1)"}, "errorText": "(id, note, klasse_id)"},
    {"file": "esl/09-aktion-billiger.json", "dataset": "esl", "title": "Aktionspreise um 10 % senken",
     "sql": "UPDATE preis\nSET betrag = betrag * 0.9\nWHERE preistyp = 'AKTION'", "kind": "UPDATE", "table": "PREIS",
     "tableText": "UPDATE preis", "set": {"BETRAG": num_op("BETRAG", lambda v: v * Decimal("0.9"), 2)},
     "where": {"text": "WHERE preistyp = 'AKTION'", "condition": "preistyp = 'AKTION'", "nullColumn": "PREISTYP",
               "pred": lambda r: r["PREISTYP"] == "AKTION"},
     "action": {"text": "SET betrag = betrag * 0.9", "hints": ["hint.update.scaleRounding"]}, "errorText": "SET"},
    {"file": "esl/10-zuweisungen-aufraeumen.json", "dataset": "esl", "title": "Alte Zuweisungen löschen",
     "sql": "DELETE FROM esl_zuweisung\nWHERE entfernt_am IS NOT NULL", "kind": "DELETE", "table": "ESL_ZUWEISUNG",
     "tableText": "DELETE FROM esl_zuweisung",
     "where": {"text": "WHERE entfernt_am IS NOT NULL", "condition": "entfernt_am IS NOT NULL",
               "nullColumn": "ENTFERNT_AM", "pred": lambda r: r["ENTFERNT_AM"] is not None},
     "action": {"text": "DELETE FROM esl_zuweisung"}, "errorText": "DELETE"},
]

# Demo-only tables for the DDL examples (they are what the DDL statements create).
DDL_TABLES = {
    "FACH": {
        "columns": [col("ID", "NUMBER", False, precision=3, scale=0),
                    col("NAME", "VARCHAR2", False, length=40)],
        "primaryKey": pk("PK_FACH", "ID"), "uniqueKeys": [uk("UK_FACH_NAME", "NAME")],
        "foreignKeys": [], "checks": []},
    "PRUEFUNG": {
        "columns": [col("ID", "NUMBER", False, precision=6, scale=0),
                    col("SCHUELER_ID", "NUMBER", False, precision=5, scale=0),
                    col("FACH_ID", "NUMBER", False, precision=3, scale=0),
                    col("NOTE", "NUMBER", True, precision=1, scale=0),
                    col("DATUM", "DATE", False)],
        "primaryKey": pk("PK_PRUEFUNG", "ID"), "uniqueKeys": [],
        "foreignKeys": [fk("FK_PRUEFUNG_SCHUELER", ["SCHUELER_ID"], "SCHUELER", ["ID"]),
                        fk("FK_PRUEFUNG_FACH", ["FACH_ID"], "FACH", ["ID"])],
        "checks": []},
}

FACH_SQL = ("CREATE TABLE fach (\n  id   NUMBER(3)    CONSTRAINT pk_fach PRIMARY KEY,\n"
            "  name VARCHAR2(40) NOT NULL CONSTRAINT uk_fach_name UNIQUE\n)")
PRUEFUNG_SQL = ("CREATE TABLE pruefung (\n  id          NUMBER(6) CONSTRAINT pk_pruefung PRIMARY KEY,\n"
                "  schueler_id NUMBER(5) NOT NULL\n"
                "              CONSTRAINT fk_pruefung_schueler REFERENCES schueler (id),\n"
                "  fach_id     NUMBER(3) NOT NULL\n"
                "              CONSTRAINT fk_pruefung_fach REFERENCES fach (id),\n"
                "  note        NUMBER(1),\n  datum       DATE NOT NULL\n)")


def table_meta(name, drop=()):
    """Schema entry for a table; `drop` removes constraints/indexes by name (state before the statement)."""
    meta = json.loads(json.dumps(TABLES.get(name) or DDL_TABLES[name]))
    meta["uniqueKeys"] = [u for u in meta["uniqueKeys"] if u["name"] not in drop]
    meta["checks"] = [c for c in meta["checks"] if c["name"] not in drop]
    meta["foreignKeys"] = [f for f in meta["foreignKeys"] if f["name"] not in drop]
    return meta


def build_ddl(spec):
    sql = spec["sql"]
    tables = []
    for name, meta in spec["tables"]:
        rows = DATA["schule"].get(name)
        tables.append(dict(name=name, owner=None, **meta, rowCount=len(rows) if rows is not None else 0))
    steps = []
    for i, st in enumerate(spec["steps"]):
        steps.append({"id": f"ddl{i + 1}", "clause": "DDL", "sqlRange": rng(sql, st["text"]),
                      "explanation": msg(st["key"], **st.get("params", {})),
                      "hints": [msg(h) for h in st.get("hints", [])],
                      "columns": [], "rows": [], "rowCount": 0, "rowLimitHit": False,
                      "detail": {"ddl": {"action": spec["action"], "adds": st["adds"]}}})
    entities = {}
    for name in spec.get("entitiesOf", []):
        meta = TABLES[name]
        for r in DATA["schule"][name]:
            key = {c: r[c] for c in meta["primaryKey"]["columns"]}
            entities[f"{name}#" + "|".join(key.values())] = {"table": name, "key": key, "values": dict(r)}
    return {
        "formatVersion": FORMAT_VERSION, "source": "demo", "dataset": "schule",
        "statement": {"sql": sql, "kind": "DDL", "sources": [{"table": spec["target"], "alias": None}]},
        "schema": {"tables": tables}, "entities": entities, "steps": steps, "result": None, "error": None,
    }


def add(kind, table, name=None): return {"kind": kind, "table": table, "name": name}


DDL_SPECS = [
    {"file": "schule/33-create-table.json", "title": "CREATE TABLE: Tabelle fach bauen", "sql": FACH_SQL,
     "target": "FACH", "action": "CREATE_TABLE",
     "tables": [("KLASSE", table_meta("KLASSE")), ("SCHUELER", table_meta("SCHUELER")), ("FACH", table_meta("FACH"))],
     "steps": [
         {"text": "CREATE TABLE fach", "key": "step.ddl.createTable", "params": {"table": "FACH", "columns": 2},
          "hints": ["hint.ddl.oneStatement"],
          "adds": [add("table", "FACH"), add("column", "FACH", "ID"), add("column", "FACH", "NAME")]},
         {"text": "CONSTRAINT pk_fach PRIMARY KEY", "key": "step.ddl.primaryKey",
          "params": {"constraint": "PK_FACH", "columns": "ID"}, "hints": ["hint.ddl.pkMeans"],
          "adds": [add("constraint", "FACH", "PK_FACH")]},
         {"text": "CONSTRAINT uk_fach_name UNIQUE", "key": "step.ddl.unique",
          "params": {"constraint": "UK_FACH_NAME", "columns": "NAME"}, "hints": ["hint.ddl.uniqueNull"],
          "adds": [add("constraint", "FACH", "UK_FACH_NAME")]},
     ]},
    {"file": "schule/34-create-table-fk.json", "title": "CREATE TABLE mit Fremdschlüsseln", "sql": PRUEFUNG_SQL,
     "target": "PRUEFUNG", "action": "CREATE_TABLE",
     "tables": [("KLASSE", table_meta("KLASSE")), ("SCHUELER", table_meta("SCHUELER")), ("FACH", table_meta("FACH")),
                ("PRUEFUNG", table_meta("PRUEFUNG"))],
     "steps": [
         {"text": "CREATE TABLE pruefung", "key": "step.ddl.createTable", "params": {"table": "PRUEFUNG", "columns": 5},
          "hints": ["hint.ddl.fromPrevious"],
          "adds": [add("table", "PRUEFUNG")] + [add("column", "PRUEFUNG", c) for c in
                                                 ("ID", "SCHUELER_ID", "FACH_ID", "NOTE", "DATUM")]},
         {"text": "CONSTRAINT pk_pruefung PRIMARY KEY", "key": "step.ddl.primaryKey",
          "params": {"constraint": "PK_PRUEFUNG", "columns": "ID"},
          "adds": [add("constraint", "PRUEFUNG", "PK_PRUEFUNG")]},
         {"text": "CONSTRAINT fk_pruefung_schueler REFERENCES schueler (id)", "key": "step.ddl.foreignKey",
          "params": {"constraint": "FK_PRUEFUNG_SCHUELER", "columns": "SCHUELER_ID", "refTable": "SCHUELER"},
          "hints": ["hint.ddl.fkMeans"], "adds": [add("constraint", "PRUEFUNG", "FK_PRUEFUNG_SCHUELER")]},
         {"text": "CONSTRAINT fk_pruefung_fach REFERENCES fach (id)", "key": "step.ddl.foreignKey",
          "params": {"constraint": "FK_PRUEFUNG_FACH", "columns": "FACH_ID", "refTable": "FACH"},
          "hints": ["hint.ddl.parentFirst"], "adds": [add("constraint", "PRUEFUNG", "FK_PRUEFUNG_FACH")]},
     ]},
]


def ddl_check_example():
    sql = "ALTER TABLE pruefung\nADD CONSTRAINT ck_pruefung_note CHECK (note BETWEEN 1 AND 5)"
    meta = table_meta("PRUEFUNG")
    meta["checks"] = [ck("CK_PRUEFUNG_NOTE", "note BETWEEN 1 AND 5")]
    return {"file": "schule/35-alter-check.json", "title": "ALTER TABLE: Regel nachträglich hinzufügen", "sql": sql,
            "target": "PRUEFUNG", "action": "ALTER_TABLE",
            "tables": [("SCHUELER", table_meta("SCHUELER")), ("FACH", table_meta("FACH")), ("PRUEFUNG", meta)],
            "steps": [{"text": "ADD CONSTRAINT ck_pruefung_note CHECK (note BETWEEN 1 AND 5)", "key": "step.ddl.check",
                       "params": {"constraint": "CK_PRUEFUNG_NOTE", "condition": "note BETWEEN 1 AND 5"},
                       "hints": ["hint.ddl.checkExisting", "hint.check.nullPasses"],
                       "adds": [add("constraint", "PRUEFUNG", "CK_PRUEFUNG_NOTE")]}]}


def ddl_index_example():
    sql = "CREATE INDEX ix_schueler_name\nON schueler (name)"
    meta = table_meta("SCHUELER")
    meta["indexes"] = [{"name": "IX_SCHUELER_NAME", "columns": ["NAME"], "unique": False}]
    return {"file": "schule/36-create-index.json", "title": "CREATE INDEX: ein sortiertes Register", "sql": sql,
            "target": "SCHUELER", "action": "CREATE_INDEX", "entitiesOf": ["SCHUELER"],
            "tables": [("KLASSE", table_meta("KLASSE")), ("SCHUELER", meta)],
            "steps": [{"text": "CREATE INDEX ix_schueler_name", "key": "step.ddl.index",
                       "params": {"index": "IX_SCHUELER_NAME", "table": "SCHUELER", "columns": "NAME"},
                       "hints": ["hint.ddl.indexMeans", "hint.ddl.indexAuto"],
                       "adds": [add("index", "SCHUELER", "IX_SCHUELER_NAME")]}]}


def ddl_error_example():
    """ORA-00955 (text recorded from Oracle 23.26)."""
    sql = "CREATE TABLE klasse (\n  id NUMBER(3)\n)"
    return {
        "formatVersion": FORMAT_VERSION, "source": "demo", "dataset": "schule",
        "statement": {"sql": sql, "kind": "DDL", "sources": [{"table": "KLASSE", "alias": None}]},
        "schema": {"tables": [dict(name="KLASSE", owner=None, **TABLES["KLASSE"], rowCount=len(DATA["schule"]["KLASSE"]))]},
        "entities": {}, "steps": [], "result": None,
        "error": {"code": "ORA-00955", "message": "ORA-00955: name is already used by an existing object",
                  "friendly": msg("error.nameUsed", name="KLASSE"), "sqlRange": rng(sql, "klasse")},
    }


# ---------------------------------------------------------------- topics (M8)
# Topic of every example (ids, German labels in de-AT.js), whether it is an error example, and one German
# sentence saying what the example is good for ("Wozu?" line under the example picker). Content, like the titles.
TOPICS = ("select", "join", "group", "subquery", "dml", "ddl")
S, J, G, D, T = "select", "join", "group", "dml", "ddl"
META = {
    "schule/01-where-order-by.json": (S, False, "Der Einstieg: FROM holt alle Zeilen, WHERE siebt aus, SELECT wählt Spalten, ORDER BY sortiert – in genau dieser Reihenfolge."),
    "schule/02-order-desc-nulls.json": (S, False, "Oracle sortiert NULL wie den größten Wert: Bei DESC steht die fehlende Note ganz oben."),
    "schule/03-ausdruecke.json": (S, False, "Berechnete Spalten: NVL ersetzt NULL, CASE vergibt Texte je nach Wert – die Zeilen bleiben dieselben."),
    "schule/04-fetch-first.json": (S, False, "FETCH FIRST schneidet erst nach dem Sortieren ab: zuerst ORDER BY, dann nur die ersten 3 Zeilen."),
    "schule/05-fehler-komma.json": (S, True, "ORA-00923: Ohne Komma wird „note“ zum Spaltennamen-Alias, und Oracle stolpert über „klasse_id“."),
    "schule/06-inner-join.json": (J, False, "INNER JOIN behält nur Zeilen mit Partner: Schüler:innen ohne Klasse fallen weg."),
    "schule/07-left-join.json": (J, False, "LEFT JOIN behält alle Schüler:innen; wer keine Klasse hat, bekommt NULL als Partner."),
    "schule/08-right-join.json": (J, False, "RIGHT JOIN behält alle Klassen – auch eine Klasse ohne Schüler:innen, mit NULL als Partner."),
    "schule/09-full-join.json": (J, False, "FULL JOIN behält beide Seiten: Zeilen ohne Partner von links und von rechts bleiben, jeweils mit NULL."),
    "schule/10-oracle-plus.json": (J, False, "Die alte Oracle-Schreibweise (+) im WHERE ist ein LEFT JOIN – wichtig zum Lesen von altem Code."),
    "schule/11-kreuzprodukt.json": (J, False, "Stolperfalle: Komma-JOIN ohne Bedingung verbindet jede Zeile mit jeder (Kreuzprodukt)."),
    "schule/12-join-where-order.json": (J, False, "Alles zusammen: zuerst JOIN, dann WHERE, dann ORDER BY – gut zum Wiederholen der Reihenfolge."),
    "schule/13-count-pro-klasse.json": (G, False, "GROUP BY bildet pro Klasse einen Korb – Schüler:innen ohne Klasse landen in einer eigenen NULL-Gruppe."),
    "schule/14-avg-min-max.json": (G, False, "AVG, MIN und MAX pro Gruppe; fehlende Noten (NULL) zählen bei den Aggregaten nicht mit."),
    "schule/15-count-stern-spalte.json": (G, False, "Stolperfalle: COUNT(*) zählt Zeilen, COUNT(note) nur Zeilen mit Note."),
    "schule/16-ohne-group-by.json": (G, False, "Aggregate ohne GROUP BY machen aus der ganzen Tabelle eine einzige Gruppe – eine Ergebniszeile."),
    "schule/17-having.json": (G, False, "HAVING filtert ganze Gruppen: nur Klassen mit mindestens 2 Schüler:innen bleiben."),
    "schule/18-where-vor-group.json": (G, False, "WHERE filtert einzelne Zeilen vor dem Gruppieren – Gegenstück zum Beispiel mit HAVING."),
    "schule/19-having-nach-group.json": (G, False, "HAVING filtert nach dem Gruppieren mit einem Aggregat – Gegenstück zum Beispiel mit WHERE."),
    "schule/20-distinct.json": (S, False, "DISTINCT legt gleiche Ergebniszeilen zusammen – jede Klasse bleibt nur einmal übrig."),
    "schule/21-group-order.json": (G, False, "ORDER BY nach einem Aggregat: die größte Klasse zuerst; NULL wird vorher mit WHERE ausgeschlossen."),
    "schule/22-join-group.json": (G, False, "LEFT JOIN + GROUP BY: COUNT(s.id) zählt 0 für leere Klassen, COUNT(*) würde 1 zählen."),
    "schule/23-fehler-group-by.json": (G, True, "ORA-00979: Eine Spalte im SELECT muss in GROUP BY stehen oder in einem Aggregat."),
    "schule/24-insert.json": (D, False, "INSERT fügt eine neue Zeile ein; der Probelauf macht am Ende alles mit ROLLBACK rückgängig."),
    "schule/25-update.json": (D, False, "UPDATE ändert nur die Zeilen, die WHERE trifft – die Tabelle zeigt „alt → neu“."),
    "schule/26-delete.json": (D, False, "DELETE mit WHERE … IS NULL: nur Schüler:innen ohne Note werden gelöscht."),
    "schule/27-fehler-pk.json": (D, True, "ORA-00001: Ein Primärschlüssel darf nicht doppelt vorkommen."),
    "schule/28-fehler-unique.json": (D, True, "ORA-00001 bei UNIQUE: Auch ein eindeutiger Klassenname darf nur einmal vorkommen."),
    "schule/29-fehler-fk.json": (D, True, "ORA-02291: Ein Fremdschlüssel muss auf eine vorhandene Klasse zeigen."),
    "schule/30-fehler-fk-delete.json": (D, True, "ORA-02292: Eine Klasse mit Schüler:innen kann nicht gelöscht werden – der Fremdschlüssel schützt sie."),
    "schule/31-fehler-check.json": (D, True, "ORA-02290: Eine einzige Zeile verletzt die CHECK-Regel – Oracle nimmt die ganze Anweisung zurück."),
    "schule/32-fehler-not-null.json": (D, True, "ORA-01400: Eine NOT-NULL-Spalte braucht beim INSERT einen Wert."),
    "schule/33-create-table.json": (T, False, "CREATE TABLE mit Primärschlüssel, NOT NULL und UNIQUE – das Schema wächst Schritt für Schritt."),
    "schule/34-create-table-fk.json": (T, False, "Fremdschlüssel verbinden die neue Tabelle mit bestehenden – im Schema als Linien sichtbar."),
    "schule/35-alter-check.json": (T, False, "ALTER TABLE fügt einer bestehenden Tabelle nachträglich eine CHECK-Regel hinzu."),
    "schule/36-create-index.json": (T, False, "Ein Index ist wie ein sortiertes Register: Jeder Eintrag zeigt auf seine Zeile."),
    "schule/37-fehler-name-vergeben.json": (T, True, "ORA-00955: Einen Tabellennamen gibt es pro Schema nur einmal."),
    "esl/01-batterie-schwach.json": (S, False, "WHERE mit Vergleich und ORDER BY auf den Daten des Krautkopf-Markts."),
    "esl/02-ohne-beschreibung.json": (S, False, "IS NULL statt = NULL: Nur so findet man die Produkte ohne Beschreibung."),
    "esl/03-aktionspreise.json": (S, False, "Mehr Zeilen als Figuren: Die Bühne zeigt höchstens 15, die Tabelle alle Zeilen."),
    "esl/04-aktive-zuweisungen.json": (S, False, "IS NULL findet die noch aktiven Zuweisungen; die Tabelle hat keine Textspalte, darum tragen die Figuren den Schlüssel als Namen."),
    "esl/05-drei-tabellen.json": (J, False, "JOIN über drei Tabellen: Zuweisung, Preisschild und Produkt werden zu einer Zeile verbunden."),
    "esl/06-status-gruppen.json": (G, False, "GROUP BY auf Shop-Daten: Anzahl und Ø Akkustand pro Status, gerundet mit ROUND."),
    "esl/07-preistyp.json": (G, False, "MIN und MAX pro Gruppe: billigster und teuerster Preis je Preistyp."),
    "esl/08-having-filiale.json": (G, False, "HAVING auf Shop-Daten: nur Filialen mit mindestens 7 Preisen."),
    "esl/09-aktion-billiger.json": (D, False, "UPDATE mit Rechnung: Alle Aktionspreise werden um 10 % billiger – als Probelauf mit ROLLBACK."),
    "esl/10-zuweisungen-aufraeumen.json": (D, False, "DELETE mit IS NOT NULL: Nur beendete Zuweisungen werden gelöscht."),
}


def main():
    index = {"formatVersion": "1.0", "datasets": [
        {"id": "schule", "title": "Schule", "short": "Schule", "examples": []},
        {"id": "esl", "title": "Krautkopf-Markt (Preisschilder)", "short": "Krautkopf", "examples": []}]}
    by_id = {d["id"]: d for d in index["datasets"]}
    outputs = [(s["file"], s["dataset"], s["title"], build(s)) for s in SPECS]
    outputs.insert(4, ("schule/05-fehler-komma.json", "schule", "Fehler: Komma vergessen", error_example()))
    outputs += [(s["file"], s["dataset"], s["title"], build(s)) for s in JOIN_SPECS]
    outputs += [(s["file"], s["dataset"], s["title"], build(s)) for s in GROUP_SPECS]
    outputs.append(("schule/23-fehler-group-by.json", "schule", "Fehler: Spalte nicht in GROUP BY",
                    group_error_example()))
    outputs += [(s["file"], s["dataset"], s["title"], build_dml(s)) for s in DML_SPECS]
    outputs += [(s["file"], "schule", s["title"], build_ddl(s))
                for s in DDL_SPECS + [ddl_check_example(), ddl_index_example()]]
    outputs.append(("schule/37-fehler-name-vergeben.json", "schule", "Fehler: Tabelle gibt es schon",
                    ddl_error_example()))
    outputs.sort(key=lambda o: (o[1] != "schule", o[0]))
    missing = {o[0] for o in outputs} ^ set(META)
    if missing:
        raise SystemExit(f"META and examples differ: {sorted(missing)}")
    for file, ds, title, doc in outputs:
        path = OUT / file
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        topic, error, purpose = META[file]
        entry = {"file": file, "title": title, "topic": topic, "purpose": purpose, "sql": doc["statement"]["sql"]}
        if error:
            entry["error"] = True
        by_id[ds]["examples"].append(entry)
        print("wrote", path.relative_to(ROOT))
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("wrote", (OUT / "index.json").relative_to(ROOT))


if __name__ == "__main__":
    main()
