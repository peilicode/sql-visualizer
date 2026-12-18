# SQL-Bühne – development plan

Status: confirmed 2026-11-25. The decisions are summarised in [../../CLAUDE.md](../../CLAUDE.md).

## 1. Architecture

```
Browser (vanilla JS, ES modules, no build step)
 ├─ core/   pure, DOM-free logic: step model, layout, figure mapping, colours, player state
 └─ ui/     DOM rendering: stage, figures, props, table, controls, prediction
        │  loads "step JSON" from
        ├─ demo mode:     static files in frontend/demo/   (GitHub Pages / any static server)
        └─ backend mode:  POST /api/run on 127.0.0.1       (milestone 5 and later)

Java 21 / Spring Boot / Gradle (milestone 5 and later; serves the same frontend, same origin)
 └─ parse (JSqlParser) → partial queries on Oracle → read Oracle's catalog → step JSON
```

Key split: the step JSON contains **facts only**. How a figure looks (name tag, body colour, badge) is
decided in the frontend (`core/mapping.js`), so demo mode and backend mode behave the same. Later,
the demo JSON can be recorded from the real backend.

## 2. Repo layout

```
frontend/            static site root (deployed to Pages as-is)
  index.html
  css/               tokens, layout, stage, figure, props
  fonts/             Nunito + JetBrains Mono (OFL), self-hosted
  js/core/           step-model, layout, mapping, colors, player, sql-range, constants
  js/ui/             app, stage-view, figure-view, props-view, table-view, controls-view, prediction-view, editor-view
  js/i18n/de-AT.js   all UI text
  demo/              index.json, schule/*.json, esl/*.json, mappings/*.json
schema/              step.schema.json, mapping.schema.json (JSON Schema 2020-12)
data/oracle/         schule_setup.sql, esl_setup.sql
tools/               validate_json.py
docs/                German docs for students/teachers; docs/dev/ = English developer notes
backend/             milestone 5 and later
```

Editor: a plain `<textarea>`. During playback, a highlighted read-only copy of the query marks the current clause. No code editor library.

## 3. Step JSON

The format is defined in [../../schema/step.schema.json](../../schema/step.schema.json), with an example in
`frontend/demo/schule/`. Principles:

- Explanations are locale keys plus parameters, never finished text.
- Values are strings; SQL NULL is JSON `null`. Types come from the column metadata.
- Entity IDs are `TABLE#keyvalue`; a composite key gives `TABLE#v1|v2`; without a PK the backend uses ROWID.
- A row has a list of entities: one in milestone 1, several in JOIN rows, and `null` for a missing partner.
- Each row has a status per step.

## 4. Safety plan

| Area | Measure | From |
|---|---|---|
| Network | Bind to 127.0.0.1, same origin, check `Origin`, per-session token, no CORS | M5 |
| Credentials | Memory only; never logged, persisted or put in errors/JSON; "Trennen" clears them | M5 |
| SELECT | One statement (parsed), READ ONLY transaction, timeout, row limit | M5 |
| DML | Dry run with rollback by default; the UI warns that triggers/sequences are not undone | M6 |
| DDL | German confirmation dialog with target schema and object names; warns about the implicit COMMIT | M6 |
| Repo | `.gitignore` from the start; before the first push: licence check + scan for secrets and personal/internal data | M1 |
| Privacy | No login, no tracking, no external CDNs | M1 |

## 5. Milestones

**M1: stage, player, SELECT / WHERE / ORDER BY (demo data)**: done 2026-12-11, see "M1 result" below
1. git init, `.gitignore`, structure, `step.schema.json`, `mapping.schema.json`, one example → **owner approval**
2. `schule_setup.sql`; `esl_setup.sql` (renamed Krautkopf shop copy)
3. Demo step JSON: about 4 school queries, about 3 shop queries, 1 error example; validated
4. Core modules: step model, player state machine, layout, mapping/colours, SQL range
5. UI: figure SVG; props (shelf, sieve, arrow, FETCH cut line); computed columns; result table; explanation (aria-live); prediction mode; example picker; editor; error view; reduced motion; responsive layout
6. German docs: `docs/schritt-format.md`, `docs/zuordnungsdatei.md`, `docs/demo-starten.md`, README

Tests: Python JSON validation; manual check in Safari and Chrome (including responsive views). No automated JS tests yet.

**M2: JOINs.** Decisions (2026-12-11): FK joins (1:n) are drawn as houses (parent rows) that child
figures walk into, with a dashed NULL house / NULL placeholder figure for missing partners; every other
join (cross product, n:m, non-FK, self join) is drawn as pairs connected by a thread. A row that appears
in several result rows is shown as the original figure plus copies (with a "×n" marker). Up to 3 tables per
query (one JOIN step each); more tables give the result plus a note. Demo queries: all 4 ANSI joins on
schueler/klasse, Oracle (+) and comma join (cross product), a 3-table shop join, and JOIN + WHERE + ORDER BY.
Step format 1.1 adds join facts (approved 2026-12-11). FIGURE_LIMIT counts **rows** (a pair/triple
is one row). Rows of the joined table that drop out without a partner stay in the JSON but are not shown
as table rows; a line under the table names them ("Nicht im Ergebnis: …"). Houses are used only when the
joined table is the parent of the FK and has at most 6 distinct rows in the step; otherwise pairs.
Original scope note: INNER/LEFT/RIGHT/FULL, `(+)`, comma join (cross product + sieve), houses, threads and pairs, NULL placeholders, per-stage limit. At the end: Node (ask first) + Playwright smoke tests (Chromium and WebKit, mobile viewport).

**M3: GROUP BY, HAVING, aggregates, DISTINCT.** Baskets with COUNT/Ø, the gate, a WHERE-vs-HAVING comparison, merging duplicates.
Decisions (2026-12-11): one basket per group (dashed NULL basket; one basket for all rows when there
are aggregates without GROUP BY). Member figures stay visible in the basket as small heads, at most 6
(MAX_BASKET_HEADS), then "+n"; the basket shows its aggregates as labels. The basket itself is the group
row from then on: it passes the HAVING gate (rejected baskets go to the pit) and moves into the result
zone and through ORDER BY. WHERE vs HAVING: a pair of demo queries plus an Oracle tip (no side-by-side
mode for now). DISTINCT: duplicates walk onto the first equal row and merge into it ("×n"); the table
marks them as duplicates. Step format 1.2 (approved): GROUP_BY rows have `members` (rowIds of the
previous step), empty `entities`, status `grouped`; `detail.groupBy` lists expressions and aggregates;
aggregates are computed in the GROUP BY step; DISTINCT uses status `merged` + `mergedInto`.
Demo queries: school core set (COUNT per class, AVG/MIN/MAX, COUNT(*) vs COUNT(col), aggregate without
GROUP BY, HAVING, WHERE-vs-HAVING pair, DISTINCT, GROUP BY + ORDER BY), JOIN + GROUP BY (LEFT JOIN from
klasse, COUNT(s.id) = 0 for 3DHIF), shop set (ESL per status with Ø battery, prices per type MIN/MAX,
HAVING on a branch count), error example ORA-00979 (message text unverified, re-record in M5).

**M4: DDL, ERD, constraints, DML (demo data).** "Tabellen bauen", PK/FK/UK/CHECK, an animated violation with recorded ORA- texts, INSERT/UPDATE/DELETE.
Decisions (2026-12-11): DML reuses the stage. The target table is the shelf; WHERE moves the affected
rows into an action zone (unaffected rows stay on the shelf); INSERT spawns a new figure ("neu"),
UPDATE shows "alt → neu" on the badge and in the table, DELETE sends rows to a "gelöscht" pit; a last
ROLLBACK step restores everything (demo = dry run). A constraint violation: the offending figure bounces
off a guard showing the constraint, then the whole statement is undone (statement-level rollback).
ORA texts: documented wording now (marked unverified in the generator), re-recorded against Oracle
Free in M5 (no Podman install in M4). DDL: a "Schema" view (tab next to the stage) with an ERD (table
boxes, column icons for PK/FK/UK/CHECK/NOT NULL, FK lines); DDL demos build it step by step; also
available for SELECT/DML examples. CREATE INDEX: a sorted card box next to the table (indexed values,
each pointing to its row; no performance claims). Step format 1.3 (approved): DML statuses
`inserted`/`updated` (+ `changes` old/new)/`deleted`/`violation` (+ `violation` constraint/kind),
`isNew` on inserted entities, clause `ROLLBACK` with `detail.transaction` (ROLLBACK or
STATEMENT_ROLLBACK), top-level `dml.rowsAffected`; DDL steps with `detail.ddl` (action + `adds`), the
ERD hides objects until their step. Demo sets: DML basics, violations (ORA-00001 PK and UK, 02291,
02292, 02290 with statement rollback, 01400), DDL build (fach, pruefung with FKs, ADD CHECK, CREATE
INDEX, ORA-00955), shop DML.

**M5: Java backend for SELECT.** Spring Boot, connection form, safety measures, JSqlParser, partial queries, row identity (PK, then ROWID), catalog reading, friendly errors, notes for unsupported SQL; unit tests + Testcontainers with Oracle Free (Podman).

Decisions (2026-12-11): JDK 21 from Homebrew `openjdk@21` (keg-only; project scripts set JAVA_HOME,
no shell profile changes). Dev DB: `gvenzl/oracle-free:23-slim-faststart` (native arm64, verified via
the manifest) in the Podman VM (raised to 4 GiB), port bound to 127.0.0.1 only, dev password in a
gitignored local file. Scope: every SELECT feature of M1–M3 via partial queries on Oracle; anything
unsupported returns the plain result plus a note; DML/DDL stay in M6. Students run `./start.sh` /
`start.cmd` (Gradle wrapper, `bootRun`), so they need JDK 21. Token: random per start, passed as URL
fragment `#token=…` (never reaches the server or logs), moved into memory by the frontend and sent as a
header. Tables: unqualified names resolve to the user's own schema (USER_*), `schema.table` works for
granted tables (ALL_*); no synonyms yet. Limits: 500 rows per partial query, 10 s timeout per query.
Verification: an integration test runs every demo SELECT on Oracle Free through the backend and
compares facts (rows, statuses, values, ORA codes) with the demo JSON; the demo files stay generated by
Python. Versions checked on Maven Central / gradle.org on 2026-12-11: Spring Boot 4.2.0, JSqlParser
5.4, ojdbc11 23.26.4.0.0, Testcontainers 2.0.5, Gradle 9.9.4.

**M6: Backend for DML/DDL.**

Decisions (2026-12-14): DML runs for real inside the transaction: snapshot the target table (ROWID +
columns), run the statement, snapshot again, diff by ROWID, then ROLLBACK. On a constraint error the
statement is replayed row by row (`WHERE ROWID = …`, savepoints) to find the first failing row. Triggers
fire (the UI warns). Animated: INSERT … VALUES, INSERT … SELECT, UPDATE, DELETE; MERGE and multi-table
INSERT are result only. "Wirklich speichern": checkbox next to "Ausführen" (off, resets after each run)
plus a German confirmation dialog with table and row count; the last step is then COMMIT. Big tables:
only affected rows (max 500, else result only) plus a sample up to the figure limit. DDL: CREATE TABLE,
ALTER TABLE ADD column/constraint, CREATE INDEX, DROP TABLE, DROP INDEX, ALTER TABLE DROP CONSTRAINT;
everything else is refused with a note. Confirmation is server-side two-phase: the backend parses the DDL
and returns schema + object names + a one-time confirm id bound to the exact SQL text; only the second
call executes. Live ERD: the target table plus its direct FK neighbours. Tests: a throwaway Oracle user
per run (Testcontainers or dev DB) runs every DML/DDL demo through the backend and compares with the demo
JSON, then the user is dropped.

**M7: Tasks with auto-check.** Decisions (2026-12-14): checking needs the backend; demo mode lists the
tasks and plays each solution's recorded animation ("Lösung ansehen"), "Prüfen" asks to connect. The backend
runs the student's statement and the solution on the student's own data and compares: SELECT in one READ ONLY
transaction (rows as a multiset, order only if the task requires it, column count must match, names only if
required); DML as two dry runs (the target table after the student's statement vs. after the solution, both
rolled back). Feedback: German diagnosis (column count, rows too many/too few, up to 3 missing/extra example
rows, wrong order, for DML the rows that differ) plus an optional per-task hint; never the full solution. In
backend mode "Lösung zeigen" unlocks after the first check (task files may set `showSolution: false`). Task
files: an original practice set in the repo (school + Krautkopf, German, solutions included) plus a gitignored
`tasks-local/` folder for teachers' own tasks, loaded by the backend only. The demo animations of the practice
solutions are recorded by the backend against Oracle (new script, second generator next to `gen_demo.py`).
Progress (tried/solved) lives in localStorage only, with a reset button.

**M8: Example grouping.** Decisions (2026-12-15): every example has one topic (`select`, `join`, `group`,
`subquery`, `dml`, `ddl`; German labels in de-AT.js), an `error` flag and a German "Wozu?" sentence, set in
`tools/gen_demo.py` (`META`) and written to `frontend/demo/index.json` (new `schema/demo-index.schema.json`).
Error examples stay under their statement's topic and are collected by a "Fehlerbeispiele" chip. Picker: topic
chips (real buttons, remembered in localStorage) filter a dropdown grouped by topic, entries "Schule · …";
the "Wozu?" line under it. No other tags, no search. Tasks use the same topic ids (task list grouped by
topic); teachers' own sets may keep free text ("Sonstige"). File names unchanged (deep links keep working).

**M9: Sub-selects** (proposed, not started). Verify on Oracle which subqueries the backend steppers handle
today (WHERE `IN (SELECT …)`, `EXISTS`, scalar, correlated; FROM is refused with a note), decide how the
stage shows them, extend the demo generator, add 3–4 animated examples under the topic `subquery`.

**Later:** the figure limit as a setting, a shared hosted instance, other database systems.

## 6. Design guesses (no mockup screenshots received yet)

Figure proportions and face, the look of each prop, where the controls sit, chip and prediction styling, breakpoints, icons.
Will be adjusted once screenshots are in `docs/dev/mockup/`.

## M1 result (2026-12-11)

Built:
- Demo app in `frontend/`: stage with figures and props (shelf, sieve, result zone with sort arrow,
  FETCH cut line, "aussortiert" pit), player (play/pause/step/restart/chips/speed), SQL highlight,
  intermediate table, explanation with Oracle hints, prediction mode, error view, colour legend,
  "+N weitere" chip, deep links (`#file@step`), responsive layout (figures per row adapt to width).
- 8 demo queries + 1 error example (school + Krautkopf shop), generated by `tools/gen_demo.py`
  from `data/oracle/*.sql`; mapping file `frontend/demo/mappings/esl.json`.
- Checks: `tools/validate_json.py` (schemas + cross references + index), `tools/run_browser_tests.sh`
  (23 core unit tests, 9 UI smoke tests in headless Chrome).

Decisions taken during M1 (owner may revisit):
- Programming ligatures are switched off in the mono font (students must see `<=` as typed).
- Deep links open a step without replaying the movement.
- The figure sample prefers rows that reach the final result, then FROM order.
- Text shades `--teal-text #0B6A73`, `--red-text #A8361F` (≥ 5.2:1 on all backgrounds).

Known gaps / not verified:
- CSS movement animation is only verified by code and static screenshots (headless Chrome freezes
  transitions); needs a manual check in real Chrome/Edge/Safari and on a phone.
- Safari/iOS not tested at all (no WebKit automation without Node; comes with Playwright in M2).
- On phones the (empty) FROM shelf keeps its height after FROM, so the stage is tall: revisit in M2.
- The ORA-00923 message text comes from documentation knowledge; re-record against Oracle Free in M5.
- Screen reader behaviour not tested (labels and aria-live are in place).

## M2 result (2026-12-11)

Built:
- Step format 1.1 (join detail, `sourceAlias`, status `unmatched`, one entity per joined source).
- Generator: generic query builder for up to 3 sources; demo queries schule/06–12 (INNER, LEFT, RIGHT,
  FULL, `(+)`, comma cross product, JOIN + WHERE + ORDER BY) and esl/05 (3 tables).
- Core: `scene.js` (figure instances, lineage, visible rows per step), instance-aware `step-model.js`,
  `layout.js` with join zones (houses or pairs/triples on a rope), ×n marker, NULL placeholders.
- UI: lazily created instance elements; copies spawn at the original and walk to their place;
  NULL house, gone house (parent without children), rope props; table hides dropped right-only rows
  and names them in a line below; `unmatched` status text.
- Colour scale also covers parent keys (a class without students gets its own colour).
- Checks: 19 JSON files valid; 36 core tests, 12 UI smoke tests (headless Chrome).

Decisions taken during M2 (owner may revisit):
- ×n = how often the row occurs in the current step (not only how often it is drawn).
- In the house view the parent figure waits hidden under the roof; it appears next to its partners
  from the following step on.
- Stages with joins use more of the available width (about 3 joined rows per line).

Known gaps / not verified:
- Copy spawn and walk animation verified by code only (headless Chrome freezes transitions).

After the M2 review (owner decisions 2026-12-11):
- Finished zones shrink to a labelled strip (stage gets shorter step by step; props animate top/height).
- Node 26.15.0 via Homebrew; Playwright 1.66.0 in `tests/e2e/` (own package.json, npm cache and
  browsers inside that folder, gitignored). 6 smoke tests × 5 projects (Chromium, WebKit desktop,
  iPhone 15, iPad, Pixel 7): all examples step through without errors, figures really animate,
  copies walk out of the original, houses/NULL house, reduced motion, no page overflow, 44 px controls.
- Not verified: Node 26 LTS status; real Safari/iOS devices (WebKit engine only); screen readers.

## M3 result (2026-12-11)

Built:
- Step format 1.2: group rows (`members`, status `grouped`, `detail.groupBy`), DISTINCT (`merged`,
  `mergedInto`), optional `type` for computed columns (additive; needed for "2,5" instead of "2.5").
- Generator: GROUP BY with COUNT/SUM/AVG/MIN/MAX (Oracle NULL rules), aggregates without GROUP BY,
  HAVING, DISTINCT; 10 school queries (schule/13–22), 3 shop queries (esl/06–08), error ORA-00979 (schule/23).
- Validator: members cover the previous step exactly once, mergedInto points to a kept row.
- Core: baskets as instances (`BASKET~<rowId>`), member heads with folding of entities shared by all
  members (the class after a JOIN shows once), merges; layout with basket zone, HAVING gate, pit packing
  for figures and baskets.
- UI: basket element (group value, up to 3 "column: value" lines, "+n"), heads at half size, gate,
  merge walk-and-fade, "Zeilen im Korb" column and "Duplikat" status in the table.
- Checks: 33 JSON files; 56 core + 16 UI tests; 8 Playwright tests × 5 projects.

Decisions taken during M3 (owner may revisit):
- Groups are shown sorted by their key when there is no ORDER BY (plus the hint that GROUP BY does not sort).
- A basket's tag is the group value; from SELECT on, the first plain column; other columns become lines.

Known gaps / not verified:
- ORA-00979 text is the classic wording; newer Oracle releases word it differently (re-record in M5).
- AVG over repeating decimals is generated with 38 significant digits; Oracle's exact digit count is not
  verified (the demo SELECT rounds it).
- On phones only one basket fits per line, so grouped stages are tall.

## M4 result (2026-12-11)

Built:
- Step format 1.3 (as approved): DML statuses with `changes` / `violation`, `isNew` entities, ROLLBACK
  step with `detail.transaction`, `dml.rowsAffected`, DDL steps with `detail.ddl`, `table.indexes`.
- Generator: INSERT/UPDATE/DELETE with WHERE, constraint checks in the order NOT NULL, CHECK, PK, UK,
  FK, FK child; numeric UPDATE rounded to the column scale; CREATE TABLE (one step per column block and
  per constraint), ALTER TABLE ADD CHECK, CREATE INDEX, ORA-00955. Demo files: schule/24–37, esl/09–10.
- Validator: new-row ids, violation/changes consistency, ROLLBACK needs `transaction`, DDL adds must
  exist in the schema, DML needs `dml`.
- Core: `dml-layout.js` (shelf with stable slots, sieve, action zone with a reserved guard slot,
  "gelöscht" pit; affected rows are drawn first when the table has more than 15 rows);
  `erd.js` (visibility per step, table grid with parents first, FK elbow lines, index card boxes).
- UI: tabs "Bühne" / "Schema" (DDL shows only "Schema"), ERD view, structure table for DDL, "neu" flag,
  old → new in the table, guard with bounce, ORA error shown with the last step of a failed DML,
  prediction asks "Wie viele Zeilen sind betroffen?" for DML and is off for DDL, DDL step chips named
  after the object (CREATE TABLE, PRIMARY KEY, FOREIGN KEY, …).
- Checks: 49 JSON files; 78 core + 21 UI tests; 10 Playwright tests × 5 projects.

Decisions taken during M4 (owner may revisit):
- The stage heading is now visually hidden (the tabs say "Bühne" / "Schema"); screen readers still get it.
- UPDATE processes rows in table order; Oracle does not define an order, so which row "hits" a CHECK
  first is a demo choice. The result (whole statement undone) is the same.

Known gaps / not verified:
- All new ORA texts (00001, 02291, 02292, 02290, 01400, 00955) use the documented classic wording;
  re-record against Oracle Free in M5. The demo owner name is `DEMO`.
- The ERD is a simple grid (no crossing minimisation); with many tables lines can cross. Phones show one
  table per row and scroll sideways for the FK lanes.
- Index cards show at most 8 values, then "+n".

## M5 result (2026-12-13)

Built:
- `backend/` (Java 21, Spring Boot 4.2.0, Gradle 9.9.4 wrapper with checksum, JSqlParser 5.4, ojdbc11
  23.26.4.0.0). Serves `frontend/` same-origin on 127.0.0.1:8421. `GuardFilter`: Host must be
  127.0.0.1/localhost on our port (DNS rebinding), `/api` needs the per-start token header, Origin (if sent,
  required for POST) must be our own, `Sec-Fetch-Site` must be same-origin; no CORS headers; error responses
  carry locale keys only (no exception text).
- `OracleSession`: one connection, credentials used once and dropped (password char[] wiped, never stored).
  API: `GET /api/status`, `POST /api/connect|disconnect|run`.
- `SelectStepper`: gate (one statement, starts with SELECT/WITH), `SET TRANSACTION READ ONLY`, run the
  statement itself (result or ORA error), then partial queries per clause: entities via `ROWID, t.*`
  (PK ids like the demo, ROWID ids without PK), one query per JOIN (rowid tuples; ANSI, comma, `(+)`
  split out of WHERE), WHERE/HAVING as `CASE WHEN c THEN 1 WHEN NOT c THEN 0 END` (Oracle's own
  three-valued logic), GROUP BY keys + aggregates, the select list, ORDER BY with helper columns under unique
  aliases. A final check compares the step result with Oracle's result; any mismatch or unsupported construct
  falls back to "result only" plus a notice. Error position via `DBMS_SQL.PARSE` + `LAST_ERROR_POSITION`
  (only after the gate, because PARSE executes DDL).
- `SqlScanner`: clause ranges from the original text (strings, comments, q-quotes, parentheses skipped),
  so partial queries use exactly what the student wrote.
- Frontend backend mode: token from `#token=` into memory and removed from the address bar; connection
  form (password field cleared after each attempt); "Ausführen" runs on Oracle; result-only view; API errors
  as German texts; hint when the page is reloaded without token. Demo mode unchanged.
- `start.sh` / `start.cmd` (Windows script not tested: no Windows machine here).
- Dev tooling: `tools/dev_db.sh` (gvenzl/oracle-free, password in gitignored `.local/`),
  `tools/run_backend_tests.sh` (unit tests + `DemoCompareIT` via Testcontainers/Podman, or the dev DB when it
  runs: two Oracle instances do not fit into the 4 GiB VM), `tools/run_live_check.sh` (Playwright against the
  running backend, also checks that the password is not in the backend log).
- Checks: 12 backend unit tests; `DemoCompareIT`: all 31 demo SELECT files reproduced on Oracle Free 23.26.4
  with 0 differences (rows, statuses, cells, ranges, explanations, error codes/positions); 3 live browser tests.

Corrections found by the comparison (demo data fixed in `gen_demo.py`):
- AVG has 40 significant digits in Oracle (20 base-100 digits), not 38: `oracle_number()`.
- esl/06 sorted by a count with ties: added `status` as tie-breaker (Oracle's tie order is not defined).
- Group key label for `k.klasse` is `KLASSE` (Oracle's label), not `K.KLASSE`.
- ORA texts recorded over JDBC from Oracle 23.26: ORA-00001 now names table and columns and adds an
  ORA-03301 line; ORA-00979 reads `"S"."NAME": must appear in the GROUP BY clause or be used in an aggregate
  function`. The "Help: https://docs.oracle.com/…" line is dropped in demo and backend alike.

Known gaps / not verified:
- Windows start script untested; the browser auto-open on Linux depends on `xdg-open`.
- Live data has no mapping file: figures use heuristics only (no body colours for the school tables).
- A SELECT may call a function with an autonomous transaction; READ ONLY cannot prevent that.
- ORA-03301's separator for multi-column keys is not verified (no example uses one).
- Synonyms, views, set operations, WITH, analytic functions, ROWNUM/CONNECT BY, OFFSET: result only.

## M6 result (2026-12-14)

Built:
- `Statements.classify`: one statement, routed to SELECT / DML / DDL; everything else (PL/SQL, TRUNCATE,
  GRANT, COMMIT, …) is refused with a German reason.
- `DmlStepper`: snapshot (ROWID + columns), WHERE as CASE flag (same three-valued logic as SELECT), run the
  statement, snapshot again, diff by ROWID, consistency check (else result only), ROLLBACK. Constraint errors
  (ORA-00001/02291/02292/02290/01400/01407): replay row by row (`WHERE ROWID = …`, savepoints) to find the
  first failing row; rows before it are shown as changed, rows after it as "not reached"; the offender's new
  values come from `SELECT CAST(expr AS column type)`. Error position: the value (INSERT) or SET expression
  (UPDATE) of the first column of the broken rule. Tables over 500 rows: affected rows + a sample (INSERT
  … VALUES finds the new ROWID via generated keys). MERGE, INSERT ALL, RETURNING, LOG ERRORS, views and
  synonyms as target: result only (rows affected) + notice. Triggers on the table: notice.
- COMMIT: `POST /api/run` with `commit: true` returns the dry run plus a one-time confirm id (bound to the
  SHA-256 of the SQL text, 2 minutes); the second call with the id runs again and commits only if the same
  number of rows is affected (otherwise rollback + `api.commitChanged`). Last step `COMMIT`.
- `DdlStepper`: head parsed from tokens (CREATE TABLE [IF NOT EXISTS], CREATE [UNIQUE|BITMAP] INDEX, ALTER
  TABLE ADD … / DROP CONSTRAINT, DROP TABLE [CASCADE CONSTRAINTS] [PURGE], DROP INDEX). First call returns only
  the dialog facts (schema, object, for DROP TABLE rows and child tables); the second call with the id
  executes. Steps from the catalog after the statement: table + columns, then one step per constraint in text
  order; each constraint is matched to its clause by name, else by kind + columns / CHECK text. DROP steps use
  the new `detail.ddl.removes` (ERD: "wird gelöscht", hidden afterwards). Schema view: target table + direct
  FK neighbours. DDL errors with friendly texts (00955, 00942, 01418, 02443, 02264, 02260, 02449, 02299,
  02293, 02298, 01031).
- Step format stays 1.3, with optional additions: statement kind `MERGE`, clause `COMMIT`, DDL actions
  `DROP_TABLE` / `DROP_INDEX`, `detail.ddl.removes`, `dml.committed`. Validator: COMMIT needs a transaction,
  removes must exist, DML "result only" needs a notice.
- Frontend: checkbox "Wirklich speichern (COMMIT)" with the dry-run/trigger warning (backend mode only, reset
  after each run), native `<dialog>` for both confirmations (focus on "Abbrechen", Escape cancels), COMMIT
  layout (new rows get shelf slots, deleted rows stay in the pit), removed objects in the ERD and the structure
  table, the ORA error position is highlighted at the last step of a failed DML (demo too).
- Demo changes: the FK error in schule/29 points at the value `9` (was `9)`), the UNIQUE step in schule/33
  at `CONSTRAINT uk_fach_name UNIQUE` (was with `NOT NULL`); `step.rollback.demo` and `error.nameUsed` are
  worded for demo and live alike.
- Checks: `DmlDdlCompareIT` runs all 16 DML/DDL demo files in a throwaway Oracle user: 0 differences.
  `DmlDdlCasesIT` (11 cases: dry run leaves data unchanged, INSERT … SELECT, alias/subquery, MERGE result only,
  ORA-00904 position, commit only with the confirmed row count, big table sample, ADD column, CREATE/DROP INDEX,
  DROP CONSTRAINT, ORA-02449, DROP TABLE, dialog facts, refused DDL). Every step document the backend produced
  in these tests (65) passes `validate_json.py`. 5 live browser tests (dry run, violation highlight, commit
  cancelled/confirmed, DDL cancelled/confirmed, DROP shown as removed).

Known gaps / not verified:
- Row order: the replay uses table (ROWID) order; Oracle's own order for a failing set-based UPDATE is not
  defined, so "which row hits the rule first" can differ from what Oracle did internally (the result is the
  same). A statement that fails only as a whole (no single row fails alone) is shown as result only + error.
- INSERT … SELECT with a violation: no offender figure (notice); `SET (a, b) = (SELECT …)` with a violation:
  result only.
- Values of columns left out of a failing INSERT come from the column DEFAULT; defaults with NEXTVAL are shown
  as NULL (not evaluated, to avoid using up a sequence value).
- Dialog facts for DROP TABLE count rows with `COUNT(*)` (10 s timeout on very big tables).
- `getGeneratedKeys` returning the ROWID was verified with ojdbc11 23.26.4 only.
- DDL on another user's schema works if the user has the privileges; the dialog shows that schema.

## M7 result (2026-12-14)

Built:
- Task files: `tasks/schule.json` (14) and `tasks/esl.json` (12), original practice set; teachers' own sets in
  the gitignored `tasks-local/` (backend only). Schema `schema/tasks.schema.json` (task set or demo index);
  the validator checks kinds, `check` fields, solution kind, and that every recorded demo file exists, animates
  cleanly and has the same SQL as the task file.
- Backend: `TaskStore` (reads `sqlbuehne.task-dirs`, skips broken sets, and rejects a set whose solution is not
  exactly one statement of the task's kind, so a task file can never smuggle DDL into a check);
  `TaskChecker` (student statement must be the task's kind, DDL never runs; SELECT: both queries in one READ ONLY
  transaction, column count, optional names, multiset diff with up to 3 examples, then order; DML: student and
  solution as dry runs, the target table afterwards compared as a multiset, "unchanged" detected; the solution
  failing on the student's data gives `task.solutionFailed`); endpoints `GET /api/tasks` (no solutions),
  `POST /api/tasks/check`, `POST /api/tasks/solution` (only after a check of that task since the backend
  started, and only if `showSolution`). The check answer includes the step document of the student's statement.
- ORA-01466 fix (affects M5/M6 too): for about 1 s after DDL on a table (measured on Oracle Free 23 in Podman:
  ~1.0 s, 6 of 6 tries), a READ ONLY transaction cannot read it. `SelectStepper` and the checker retry up to
  12 × 250 ms. Regression test `selectRightAfterCreateTableWaitsForOracle`.
- Recorder: `tools/record_tasks.sh` → Gradle `recordTasks` (test class tagged `record`, kept out of `test`
  and `oracleTest`) runs every solution in a throwaway user and writes `frontend/demo/tasks/<set>/<id>.json`
  plus `index.json` (no solution SQL). The compare ITs pick these files up (parent folder `schule`/`esl`).
- Frontend: "Aufgaben" panel (task select with ✓ + "gelöst", topic and what is checked, hint toggle,
  "Prüfen", "Lösung zeigen"/"Lösung ansehen", feedback with example tables in an `aria-live` region,
  "x von y gelöst", reset with the confirm dialog). `core/tasks.js` (pure progress helpers; localStorage key
  `sqlbuehne.progress.v1`, robust against broken or blocked storage). Deep links to recorded solutions
  (`#tasks/schule/s03.json@2`).

Known gaps / not verified:
- Values are compared as text from `Values.read` (same formatting for both sides), so `1` and `1.0` are equal
  but a different date format in an expression (`TO_CHAR`) counts as different.
- The comparison runs on the student's data: if they changed their tables, the solution's result on those data
  is the reference. A task whose result is empty on their data accepts any statement with an empty result.
- Attempts that unlock the solution are kept in backend memory; after a backend restart the student has to
  check once more.
- DML checks run the student's statement twice (stepper + compare) and the solution once: triggers fire and
  sequences advance each time (same warning as for dry runs).
- `showSolution: false` only hides the button; the task file is on the student's machine.

M7 follow-up after the owner's first test (2026-12-14):
- The Abfrage panel has tabs "Beispiele | Aufgaben". Task mode: task card (text, tables, hint, "Schema
  ansehen", solution) directly above the editor ("Deine Lösung (SQL)"), "Prüfen" next to "Ausführen",
  feedback below. The example list starts with "– eigene Abfrage –" (selected as soon as the student types).
- Task sets list their `tables` (all tables of the data set, so the list does not give the joins away).
  Demo: the recorder stores their structure in `frontend/demo/tasks/index.json`; backend:
  `GET /api/tasks/schema?set=` reads them from the student's catalog and lists missing tables.
  "Schema ansehen" shows them in the Schema tab (ERD) until the next statement is shown.
- Layout after the owner's second test: header with a "Login" button (backend mode) that opens the
  connection form as a dialog (opens by itself when not connected, closes after a successful login; the
  button then shows "Verbunden: user @ host/service" and reopens the dialog to disconnect or switch).
  Query panel across the full width (editor left, Beispiele/Aufgaben right); below it the stage (80 %) with
  the explanation, next to the result table (20 %; splitter 30–80 %); one column on narrow screens.
- Static files are served with `Cache-Control: no-cache` (a stale cached module mixed with new HTML broke the
  first test). `[hidden]` always wins over display rules. `run_live_check.sh` uses port 8431 and stops only
  its own backend.
- Prediction ("Deine Vorhersage") removed on the owner's decision (2026-12-14): it did not fit the page;
  teachers can ask for the row count in class.
- Layout controls (2026-12-14): every panel has a collapse toggle; the splitter and the editor height handle
  work by drag and keyboard; all kept in localStorage (`sqlbuehne.layout.v1`). A collapsed result table
  stays on the right as a vertical strip ("rail"); only when stage and explanation are both collapsed does
  the page fall back to one column. ERD zoom: buttons, Ctrl+wheel/pinch, drag to pan, fit by default.
  Compact query panel: Beispiele/Aufgaben tabs in the title bar, Prüfen/Ausführen next to the field label.
- ERD lines (2026-12-14): routed through the free channels between boxes (vertical gaps between columns,
  horizontal bands between rows, one lane per line), so no line crosses a table. Dot at the FK column,
  arrow head at the referenced key, 8 cycling colours; the FK column names its table ("→ PRODUKT").
  Hover (or tap) a table to show only its relationships; hover a line to show only that one.

## M8 result (2026-12-18)

- 47 examples with topic, "Wozu?" sentence and error flag: SELECT-Grundlagen 10, JOIN 8, GROUP BY und
  Aggregate 13, Daten ändern (DML) 11, Tabellen bauen (DDL) 5; 9 error examples. `schule/22` (JOIN + GROUP BY)
  counts as GROUP BY, `schule/20` (DISTINCT) as SELECT-Grundlagen. The "Unterabfragen" chip appears once
  examples have that topic (M9).
- Pure `core/examples.js` (filters, grouping, unknown topics → "Sonstige"); the picker in `ui/app.js`
  (`setFilter`, `syncExampleSelect`): an example hidden by the filter stays loaded and the list then says
  "– Beispiel wählen –"; a deep link to an example outside the remembered filter switches to "Alle".
- Tasks: `tasks/*.json` topics mapped (FROM/WHERE/ORDER BY/FETCH/DISTINCT → select, JOIN/LEFT JOIN → join,
  GROUP BY/HAVING → group, INSERT/UPDATE/DELETE → dml); the validator requires known ids for `tasks/` and
  the demo task index, not for `tasks-local/`. The backend passes the topic through unchanged.
- Phone: the Abfrage title no longer hyphenates; below 520 px the Beispiele/Aufgaben tabs get their own row.
