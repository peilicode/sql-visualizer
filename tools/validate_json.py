#!/usr/bin/env python3
"""Validate demo step files and mapping files.

Usage (from repo root):
    python3 -m venv .venv && .venv/bin/pip install jsonschema   # once
    .venv/bin/python tools/validate_json.py [files...]

Without arguments, every *.json under frontend/demo/ and the task sets are checked:
  - frontend/demo/mappings/*.json  -> schema/mapping.schema.json
  - frontend/demo/index.json       -> schema/demo-index.schema.json, files exist, dataset and SQL match
  - tasks/*.json, tasks-local/*.json -> schema/tasks.schema.json + task checks
  - frontend/demo/tasks/index.json -> schema/tasks.schema.json, recorded solution files exist and match
  - all other files                -> schema/step.schema.json + consistency checks
Exit code 0 = all valid, 1 = errors found.
"""
import json
import sys
from pathlib import Path

try:
    from jsonschema import Draft202012Validator
except ImportError:
    sys.exit("jsonschema missing: .venv/bin/pip install jsonschema")

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "frontend" / "demo"


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def schema_errors(validator, doc):
    return [
        f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}"
        for e in sorted(validator.iter_errors(doc), key=lambda e: list(map(str, e.path)))
    ]


def consistency_errors(doc):
    """Checks JSON Schema cannot express: cross references and alignment."""
    errs = []
    sql_len = len(doc["statement"]["sql"])
    tables = {t["name"]: t for t in doc["schema"]["tables"]}
    entities = doc["entities"]

    def check_range(where, r):
        if r is not None and not (0 <= r["start"] <= r["end"] <= sql_len):
            errs.append(f"{where}: sqlRange {r} outside statement (length {sql_len})")

    for eid, ent in entities.items():
        if ent["table"] not in tables:
            errs.append(f"entities/{eid}: unknown table {ent['table']}")
            continue
        if not eid.startswith(ent["table"] + "#"):
            errs.append(f"entities/{eid}: ID must start with '{ent['table']}#'")
        table = tables[ent["table"]]
        colnames = {c["name"] for c in table["columns"]}
        unknown = set(ent["values"]) - colnames
        if unknown:
            errs.append(f"entities/{eid}: unknown columns {sorted(unknown)}")
        pk = table["primaryKey"]
        if pk:
            if set(ent["key"]) != set(pk["columns"]):
                errs.append(f"entities/{eid}: key columns {sorted(ent['key'])} != PK {pk['columns']}")
            expected = "|".join(ent["key"][c] or "NULL" for c in pk["columns"])
            if ent.get("isNew"):
                if not eid.startswith(f"{ent['table']}#new"):
                    errs.append(f"entities/{eid}: new rows use the ID {ent['table']}#new<n>")
            elif eid != f"{ent['table']}#{expected}":
                errs.append(f"entities/{eid}: ID should be {ent['table']}#{expected}")
        elif not ent.get("rowid"):
            errs.append(f"entities/{eid}: table without PK needs rowid")

    n_sources = len(doc["statement"].get("sources") or []) or 1
    joined = 1  # sources present after FROM
    grouped = False
    for i, step in enumerate(doc["steps"]):
        where = f"steps/{i} ({step['id']})"
        check_range(where, step["sqlRange"])
        if step["clause"] == "JOIN":
            joined += 1
            j = (step.get("detail") or {}).get("join")
            if not j:
                errs.append(f"{where}: JOIN step without detail.join")
            elif j["source"]["table"] != doc["statement"]["sources"][joined - 1]["table"]:
                errs.append(f"{where}: join source {j['source']['table']} != statement.sources[{joined - 1}]")
        if step["clause"] == "GROUP_BY":
            grouped = True
            g = (step.get("detail") or {}).get("groupBy")
            if not g:
                errs.append(f"{where}: GROUP_BY step without detail.groupBy")
            elif len(step["columns"]) != len(g["expressions"]) + len(g["aggregates"]):
                errs.append(f"{where}: columns must be group expressions + aggregates")
            prev_kept = [r["rowId"] for r in (doc["steps"][i - 1]["rows"] if i else [])
                         if r["status"] not in ("removed", "merged")]
            covered = []
            for row in step["rows"]:
                if row["status"] != "grouped":
                    errs.append(f"{where}/{row['rowId']}: status must be 'grouped'")
                covered += row.get("members", [])
            if sorted(covered) != sorted(prev_kept):
                errs.append(f"{where}: members must cover every remaining row of the previous step exactly once")
        expected_entities = joined if step["clause"] in ("FROM", "JOIN") else n_sources
        for row in step["rows"]:
            if grouped:
                if row["entities"] or "members" not in row:
                    errs.append(f"{where}/{row['rowId']}: group rows need empty entities and members")
                    break
            elif len(row["entities"]) != expected_entities:
                errs.append(f"{where}/{row['rowId']}: {len(row['entities'])} entities, expected {expected_entities}")
                break
        for row in step["rows"]:
            if (row["status"] == "violation") != ("violation" in row):
                errs.append(f"{where}/{row['rowId']}: 'violation' status and field go together")
            if "changes" in row and row["status"] not in ("updated", "violation"):
                errs.append(f"{where}/{row['rowId']}: 'changes' only for updated rows")
        if step["clause"] in ("ROLLBACK", "COMMIT") and not (step.get("detail") or {}).get("transaction"):
            errs.append(f"{where}: {step['clause']} step without detail.transaction")
        if step["clause"] == "COMMIT" and step["detail"]["transaction"]["kind"] != "COMMIT":
            errs.append(f"{where}: COMMIT step needs transaction kind COMMIT")
        if step["clause"] == "DDL":
            ddl = (step.get("detail") or {}).get("ddl")
            if not ddl:
                errs.append(f"{where}: DDL step without detail.ddl")
            else:
                for a in ddl["adds"] + ddl.get("removes", []):
                    t = tables.get(a["table"])
                    names = set()
                    if t:
                        names = ({c["name"] for c in t["columns"]} if a["kind"] == "column" else
                                 {i["name"] for i in t.get("indexes", [])} if a["kind"] == "index" else
                                 {x.get("name") for x in [t["primaryKey"] or {}] + t["uniqueKeys"]
                                  + t["foreignKeys"] + t.get("checks", [])})
                    if not t or (a["kind"] != "table" and a["name"] not in names):
                        errs.append(f"{where}: adds/removes unknown {a['kind']} {a['table']}.{a.get('name')}")
        kept_ids = {r["rowId"] for r in step["rows"] if r["status"] != "merged"}
        for row in step["rows"]:
            if (row["status"] == "merged") != ("mergedInto" in row):
                errs.append(f"{where}/{row['rowId']}: 'merged' and 'mergedInto' go together")
            elif row["status"] == "merged" and row["mergedInto"] not in kept_ids:
                errs.append(f"{where}/{row['rowId']}: mergedInto {row['mergedInto']} is not a kept row of this step")
        ncol = len(step["columns"])
        seen = set()
        for row in step["rows"]:
            if row["rowId"] in seen:
                errs.append(f"{where}: duplicate rowId {row['rowId']}")
            seen.add(row["rowId"])
            if len(row["cells"]) != ncol:
                errs.append(f"{where}/{row['rowId']}: {len(row['cells'])} cells, {ncol} columns")
            for e in row["entities"]:
                if e is not None and e not in entities:
                    errs.append(f"{where}/{row['rowId']}: unknown entity {e}")
        if not step["rowLimitHit"] and step["rowCount"] != len(step["rows"]):
            errs.append(f"{where}: rowCount {step['rowCount']} != {len(step['rows'])} rows")

    ids = [s["id"] for s in doc["steps"]]
    if len(ids) != len(set(ids)):
        errs.append("steps: duplicate step ids")

    res = doc["result"]
    if res is not None:
        for j, row in enumerate(res["rows"]):
            if len(row["cells"]) != len(res["columns"]):
                errs.append(f"result/rows/{j}: cell count != column count")
        if not res["rowLimitHit"] and res["rowCount"] != len(res["rows"]):
            errs.append(f"result: rowCount {res['rowCount']} != {len(res['rows'])} rows")
    kind = doc["statement"]["kind"]
    if kind == "DDL":
        if res is not None:
            errs.append("DDL: result must be null")
    elif "dml" in doc and not doc["steps"] and res is None and doc["error"] is None:
        if not doc.get("notices"):
            errs.append("DML without steps, result and error needs a notice")  # backend "result only": rows affected
    elif (res is None) == (doc["error"] is None):
        errs.append("exactly one of result / error must be set")
    if kind in ("INSERT", "UPDATE", "DELETE") and "dml" not in doc:
        errs.append("DML statement without 'dml' facts")
    if doc["error"]:
        check_range("error", doc["error"].get("sqlRange"))
    return errs


TOPICS = ("select", "join", "group", "subquery", "dml", "ddl")


def index_errors(index_v, index):
    """demo/index.json: schema (topic, purpose), every listed file exists, belongs to its dataset and has the same SQL."""
    errs = schema_errors(index_v, index)
    if errs:
        return errs
    for ds in index.get("datasets", []):
        for ex in ds.get("examples", []):
            f = DEMO / ex["file"]
            if not f.exists():
                errs.append(f"index: missing file {ex['file']}")
                continue
            doc = load(f)
            if doc.get("dataset") != ds["id"]:
                errs.append(f"index: {ex['file']} has dataset {doc.get('dataset')}, listed under {ds['id']}")
            if doc.get("statement", {}).get("sql") != ex.get("sql"):
                errs.append(f"index: {ex['file']} sql differs from the step file")
            if not ex.get("title"):
                errs.append(f"index: {ex['file']} has no title")
    return errs


TASK_KINDS = {"SELECT": ("SELECT", "WITH"), "INSERT": ("INSERT",), "UPDATE": ("UPDATE",), "DELETE": ("DELETE",)}


def task_errors(task_v, doc, is_index, known_topics=True):
    errs = schema_errors(task_v, doc)
    if errs:
        return errs
    sets = doc["sets"] if is_index else [doc]
    for ts in sets:
        seen = set()
        if is_index and ts.get("tables"):
            names = [t.get("name") for t in ts.get("schema", {}).get("tables", [])]
            if names != ts["tables"]:
                errs.append(f"{ts['id']}: recorded schema has tables {names}, the set lists {ts['tables']}")
        elif "schema" in ts and not is_index:
            errs.append(f"{ts['id']}: 'schema' is written by tools/record_tasks.sh into the demo index only")
        elif is_index and "schema" in ts:
            errs.append(f"{ts['id']}: schema without tables")
        for t in ts["tasks"]:
            where = f"{ts['id']}/{t['id']}"
            if t["id"] in seen:
                errs.append(f"{where}: duplicate task id")
            seen.add(t["id"])
            if known_topics and t["topic"] not in TOPICS:
                errs.append(f"{where}: topic must be one of {', '.join(TOPICS)}")
            dml = t["kind"] != "SELECT"
            check = t.get("check")
            if check is None and not is_index:
                errs.append(f"{where}: check missing")
                continue
            if check is not None and dml != ("table" in check):
                errs.append(f"{where}: check.table is required for DML tasks and not allowed for SELECT tasks")
            if check is not None and dml and ({"ordered", "columnNames"} & set(check)):
                errs.append(f"{where}: ordered/columnNames only for SELECT tasks")
            if is_index:
                if "solution" in t:
                    errs.append(f"{where}: the demo index lists no solution SQL (it is in the recorded file)")
                f = t.get("file")
                path = DEMO / f if f else None
                if not path or not path.is_file():
                    errs.append(f"{where}: recorded file {f} missing")
                    continue
                rec = load(path)
                if rec.get("dataset") != ts.get("dataset"):
                    errs.append(f"{where}: recorded file has dataset {rec.get('dataset')}, set has {ts.get('dataset')}")
                if rec.get("notices") or rec.get("error") or not rec.get("steps"):
                    errs.append(f"{where}: recorded solution must animate without notices or errors")
                src = ROOT / "tasks" / f"{ts['id']}.json"
                orig = next((x for x in load(src)["tasks"] if x["id"] == t["id"]), None) if src.is_file() else None
                if orig is None:
                    errs.append(f"{where}: no such task in tasks/{ts['id']}.json")
                elif orig.get("solution") != rec.get("statement", {}).get("sql"):
                    errs.append(f"{where}: recorded SQL differs from the solution in tasks/ (run tools/record_tasks.sh)")
            else:
                if "solution" not in t or "file" in t:
                    errs.append(f"{where}: task files need 'solution' and no 'file'")
                    continue
                first = t["solution"].split(None, 1)[0].upper()
                if first not in TASK_KINDS[t["kind"]]:
                    errs.append(f"{where}: solution starts with {first}, task kind is {t['kind']}")
                if ";" in t["solution"]:
                    errs.append(f"{where}: solution must be one statement without ';'")
    return errs


def main(argv):
    step_v = Draft202012Validator(load(ROOT / "schema" / "step.schema.json"))
    map_v = Draft202012Validator(load(ROOT / "schema" / "mapping.schema.json"))
    for v in (step_v, map_v):
        Draft202012Validator.check_schema(v.schema)

    task_v = Draft202012Validator(load(ROOT / "schema" / "tasks.schema.json"))
    Draft202012Validator.check_schema(task_v.schema)
    index_v = Draft202012Validator(load(ROOT / "schema" / "demo-index.schema.json"))
    Draft202012Validator.check_schema(index_v.schema)
    files = [Path(a).resolve() for a in argv] or (
        sorted(DEMO.rglob("*.json")) + sorted((ROOT / "tasks").glob("*.json")) + sorted((ROOT / "tasks-local").glob("*.json")))
    failed = 0
    for path in files:
        rel = path.relative_to(ROOT)
        is_task_index = path.name == "index.json" and path.parent.name == "tasks" and DEMO in path.parents
        if is_task_index or path.parent.name in ("tasks", "tasks-local") and DEMO not in path.parents:
            errs = task_errors(task_v, load(path), is_task_index, known_topics=path.parent.name != "tasks-local")
            print(f"{'FAIL' if errs else 'OK  '} {rel}")
            for e in errs:
                print(f"  {e}")
            failed += bool(errs)
            continue
        if path.name == "index.json":
            errs = index_errors(index_v, load(path))
            print(f"{'FAIL' if errs else 'OK  '} {rel}")
            for e in errs:
                print(f"  {e}")
            failed += bool(errs)
            continue
        try:
            doc = load(path)
        except (OSError, json.JSONDecodeError) as e:
            print(f"FAIL {rel}\n  {e}")
            failed += 1
            continue
        if "mappings" in path.parts:
            errs = schema_errors(map_v, doc)
        else:
            errs = schema_errors(step_v, doc)
            if not errs:  # cross checks assume a structurally valid file
                errs = consistency_errors(doc)
        print(f"{'FAIL' if errs else 'OK  '} {rel}")
        for e in errs:
            print(f"  {e}")
        failed += bool(errs)
    print(f"\n{len(files)} file(s), {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
