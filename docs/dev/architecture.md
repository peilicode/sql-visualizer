# Architecture

SQL-Bühne shows how Oracle executes a SQL statement. Table rows are drawn as figures that move between
props (shelf, houses, sieve, baskets, gate, arrow), one clause per step. This document describes how the
project is built. For the plan and the milestone history, see [plan.md](plan.md); for working rules, see
[CLAUDE.md](../../CLAUDE.md).

## Overview

The project has two parts, and one data format connects them:

- **Frontend**: a static web app in plain JavaScript. It only *plays* step files and never parses SQL
  itself.
- **Backend** (optional): a local Java server. It runs a student's statement on their own Oracle
  database and turns the result into a step file.

Demo mode has no backend at all. It plays step files that were generated ahead of time, so it can run
from any static web server. It is published on GitHub Pages at <https://peilicode.github.io/sql-visualizer/> by
`.github/workflows/pages.yml` on every push to `main` (the workflow uploads exactly `frontend/`). On Pages,
`/api/status` answers 404, so the app starts in demo mode.

```mermaid
flowchart LR
  subgraph Browser
    UI["frontend/js/ui<br/>(DOM views)"] --> Core["frontend/js/core<br/>(pure logic)"]
  end
  Demo["frontend/demo/**/*.json<br/>(pre-built step files)"] -->|fetch| UI
  UI -->|"/api/* + token"| BE["backend<br/>(Spring Boot, 127.0.0.1)"]
  BE -->|JDBC, READ ONLY / dry run| DB[("Oracle<br/>(student's own)")]
  Gen["tools/gen_demo.py"] --> Demo
  Rec["tools/record_tasks.sh"] -->|uses backend steppers| Demo
```

| Mode | Started with | What it needs | What the student can do |
|---|---|---|---|
| Demo | any static server, e.g. `cd frontend && python3 -m http.server` | a browser | prepared examples, tasks with recorded solutions |
| Backend | `./start.sh` / `start.cmd` | Java 21 and an Oracle database | own SELECT/DML/DDL statements, automatic task checking |

## The step file: the contract between the parts

Everything the stage shows comes from one JSON document per statement. The format is defined in
[`schema/step.schema.json`](../../schema/step.schema.json) (format version 1.3) and explained in German in
[docs/schritt-format.md](../schritt-format.md).

- **Facts only.** The file contains the schema (as Oracle's data dictionary reports it), the source rows
  (*entities*, with stable ids such as `SCHUELER#3`), and the status of each row in each step. It contains
  no layout and no finished text.
- **Text as locale keys.** Explanations are keys with parameters, e.g. `step.where {kept, removed}`. The
  frontend translates them with `frontend/js/i18n/de-AT.js`.
- **Values as text.** NULL is `null`. This keeps numbers and dates lossless.

The demo generator (Python) and the backend (Java) produce the **same format**. A backend test checks that
both produce the same facts.

## Frontend

The frontend is in `frontend/` and has **no build step**. It uses vanilla ES modules, plain CSS, and
self-hosted fonts (Nunito, JetBrains Mono), and has no runtime dependencies.

| Folder | Role |
|---|---|
| `js/core/` | **Pure, DOM-free logic**, unit-tested in the browser. Turns a step file into a model and computes geometry. |
| `js/ui/` | **DOM views**, one per screen area. They render what core computes and wire up events. |
| `js/i18n/de-AT.js` | The only place with UI text (Austrian German). |
| `css/` | `tokens.css` (design tokens), `layout.css` (page, panels, dialogs), `stage.css` (stage, figures, ERD). |
| `demo/` | Pre-built step files (`schule/`, `esl/`), mapping files (`mappings/`), recorded task solutions (`tasks/`). |

### Core modules (`js/core/`)

- `step-model.js`: builds a model from a step file plus an optional mapping. The model holds the figure
  instances, their lineage, the visible rows per step and their look.
- `scene.js`: figure instances (original plus copies for rows that occur several times), NULL placeholders,
  and visibility per step.
- `layout.js` (SELECT) and `dml-layout.js` (INSERT/UPDATE/DELETE): stage geometry, i.e. which zone and
  slot each figure has in a given step.
- `mapping.js`, `colors.js`: how a row looks. The name tag is the first non-key text column; at most 6
  deterministic colours plus "andere". These come from heuristics or a per-dataset mapping file
  ([`schema/mapping.schema.json`](../../schema/mapping.schema.json)).
- `erd.js`: schema view geometry. It places table boxes on a grid and routes FK lines through the free
  channels between them, so lines never cross a table. DDL objects appear step by step.
- `player.js`: playback as a pure reducer `(state, action) → state`. The timers live in the UI.
- `examples.js`: topics of examples and tasks (`select`, `join`, `group`, `subquery`, `dml`, `ddl`), the filter
  chips ("Alle", topics, "Fehlerbeispiele") and grouping by topic.
- `tasks.js`, `layout-prefs.js`, `zoom.js`, `format.js`, `i18n.js`, `sql-range.js`: task progress,
  stored layout, zoom arithmetic, de-AT value formatting, the translator, and SQL highlighting ranges.
- `constants.js`: tuning values, e.g. `FIGURE_LIMIT` = 15 rows per stage.

### UI views (`js/ui/`)

`app.js` is the entry point. It loads the example list (demo) or detects the backend, owns the player state
and the auto-play timer, and tells each view to render.

The views:
- `stage-view.js`: figures and props. **One DOM element per figure instance stays the same element
  across steps.** It is moved with CSS transforms, so CSS transitions animate the travel (position about
  0.9 s, opacity about 0.7 s). `prefers-reduced-motion` turns the transitions off.
- `table-view.js`: the intermediate result table.
- `explain-view.js`: the step explanation (`aria-live`).
- `controls-view.js`: step chips, play, pause and speed.
- `editor-view.js`: a SQL textarea over a highlighted mirror `<pre>`.
- `erd-view.js`: the schema view, with zoom, pan and highlighting.
- `tasks-view.js`, `connection-view.js` (login dialog), `confirm-view.js` (DDL/COMMIT confirmation),
  `layout-view.js` (collapsible panels, splitter, editor height).
- `backend.js`: the API client.
- `dom.js`: element helpers. They always set text via `textContent`, never `innerHTML` with data.

State in the browser: task progress (`sqlbuehne.progress.v1`) and the layout (`sqlbuehne.layout.v1`) are
kept in `localStorage`. Nothing else is stored.

Accessibility and devices: the app targets Chrome/Edge, Safari (macOS/iPad) and phones. It uses 44 px touch
targets and real buttons. Colour is never the only cue. All controls can be operated with the keyboard.

## Backend

The backend is in `backend/`. It is built with **Java 21**, **Spring Boot 4** (web starter, embedded
server), **JSqlParser 5** to understand statements, the **Oracle JDBC driver (ojdbc11)**, and **Gradle**
via the wrapper. Packages under `io.github.peilicode.sqlbuehne`:

| Package | Classes | Role |
|---|---|---|
| (root) | `SqlBuehneApplication`, `AppProperties` | Start, configuration (`application.properties`: port 8421, frontend folder, row limit 500, timeout 10 s, task folders) |
| `web` | `ApiController`, `TaskController`, `GuardFilter`, `SessionToken`, `WebConfig` | JSON API, request guard, per-start token, static file serving |
| `db` | `OracleSession`, `Catalog`, `Values` | The single Oracle connection, data dictionary reader (`ALL_*` views), JDBC values to step-format text |
| `step` | `Statements`, `SelectStepper`, `DmlStepper`, `DdlStepper`, `SqlScanner`, `OracleErrors`, `Unsupported`, `Msg` | Statement classification and the three steppers that produce step files |
| `task` | `TaskStore`, `TaskChecker` | Task sets from `tasks/` and `tasks-local/`, checking a student's answer |

### How a statement becomes steps

- **SELECT** (`SelectStepper`): runs a series of *partial queries* in one `READ ONLY` transaction. The
  sequence is FROM, each JOIN, WHERE as a CASE flag, the GROUP BY keys and aggregates, the HAVING flag, the
  select list, and ORDER BY. Oracle itself therefore decides every intermediate result. `SqlScanner` finds
  where each clause is written in the original text, for highlighting. Each partial query has a timeout and
  a row limit.
- **DML** (`DmlStepper`): a dry run. It snapshots the target table (ROWID plus columns), runs the
  statement, snapshots again, compares by ROWID, then rolls back. After a German confirmation it commits
  instead. If a constraint violation occurs, the statement is replayed to find the violating row.
- **DDL** (`DdlStepper`): runs for real, but only after a confirmation dialog that names the schema and
  objects. The steps show how the objects are built in the schema view.
- **Errors**: `OracleErrors` turns them into code, original text, a friendly explanation and the position.

### API

All endpoints are under `/api`, return JSON, and require the session token:

| Endpoint | Purpose |
|---|---|
| `GET /api/status` | backend present, connected or not |
| `POST /api/connect`, `POST /api/disconnect` | open or close the Oracle connection |
| `POST /api/run` | statement → step file |
| `GET /api/tasks`, `GET /api/tasks/schema?set=` | task list (without solutions), the set's tables from the student's catalog |
| `POST /api/tasks/check` | compare the student's statement with the solution on the student's data |
| `POST /api/tasks/solution` | the solution, only after the task has been checked once |

### Security model

The backend runs on the student's own computer and holds a database password, so the rules are strict:

- It binds to **127.0.0.1 only**. `GuardFilter` checks the `Host` header (against DNS rebinding) and the
  `Origin` and `Sec-Fetch-Site` headers. POST requests need a matching `Origin`. **No CORS headers** are
  ever sent.
- The frontend is served from the same origin as the API.
- A **random token per start** is passed to the browser in the URL fragment. The frontend moves it into
  memory and removes it from the address bar at once. Every API call sends it in a header and the backend
  compares it in constant time.
- **Credentials are used once to connect and then dropped.** They are never logged, written to disk or
  put into a response. Error responses contain locale keys only, never exception texts.
- SELECT accepts exactly one statement and runs it `READ ONLY` with a timeout and a row limit. DML is
  rolled back unless the student confirms. DDL needs a confirmation.

## Data, tasks and schemas

| Path | Content |
|---|---|
| `data/oracle/*_setup.sql` | Sample schemas for Oracle: `schule` (school) and `esl` (Krautkopf grocery shop with electronic shelf labels) |
| `tasks/*.json` | Practice task sets (statement, kind, solution, tables), validated against [`schema/tasks.schema.json`](../../schema/tasks.schema.json). Teachers' own sets go in the gitignored `tasks-local/` |
| `schema/*.schema.json` | JSON Schemas for step files, mapping files, task sets and the demo example index (topic, "Wozu?" line, error flag per example) |

Task checking (backend):
- **SELECT**: the student's statement and the solution both run in one READ ONLY transaction, and the
  rows are compared as a multiset (in order, if the task requires it).
- **DML**: both run as dry runs and the target table afterwards is compared.
- **DDL tasks** are never executed for checking.

In demo mode, tasks play their recorded solution animations.

## Generated files

Two kinds of files under `frontend/demo/` are generated. **Never edit them by hand:**

- `frontend/demo/schule|esl/*.json` come from `tools/gen_demo.py`. It is a Python reimplementation of the
  relevant Oracle semantics (decimal arithmetic, Oracle sort order and NULL handling) and needs no
  database. Because it is a reimplementation, the backend test `DemoCompareIT` reruns every demo SELECT
  on real Oracle and fails on any difference. `DmlDdlCompareIT` does the same for DML and DDL.
- `frontend/demo/tasks/**` comes from `tools/record_tasks.sh`. It runs each task solution through the
  real backend steppers against Oracle (Gradle task `recordTasks`).

## Testing and tooling

These tools are for developers only; **students need none of them**.

| Tool | Checks |
|---|---|
| `tools/validate_json.py` (project `.venv`, `jsonschema`) | every JSON file against its schema, plus cross-checks (task index vs. task sets) |
| `tools/run_browser_tests.sh` | `tests/browser/core.test.js` (pure core modules) and `ui.test.js` (UI smoke test) in headless Chrome; no Node needed |
| `tools/run_e2e.sh` | Playwright smoke tests in Chromium and WebKit on desktop, iPhone, iPad and Android (Node; npm cache and browsers stay in `tests/e2e/`) |
| `tools/run_backend_tests.sh` | JUnit unit tests, then the Oracle tests (`*IT`) via Testcontainers (`gvenzl/oracle-free` in Podman) or the running dev DB |
| `tools/run_live_check.sh` | starts the backend on its own port and runs `tests/e2e/live.spec.mjs` against the dev DB; checks that the log contains no password |
| `tools/dev_db.sh` | dev database: Oracle Free in Podman on 127.0.0.1:1521, password generated into the gitignored `.local/dev-db.env` |

All of these checks are run before every commit; [CLAUDE.md](../../CLAUDE.md) lists the commands.

## Key design decisions

- **Oracle is the source of truth.** The backend never simulates SQL; every intermediate result comes from
  a real query. The demo generator's simulation is checked against Oracle.
- **The step format separates facts from presentation.** The same file renders differently depending on
  the mapping and the screen size, and backend and demo stay interchangeable.
- **The core is pure and the UI is thin.** Geometry and state transitions can be tested without a DOM, and
  the views stay simple.
- **There is no build step and no frontend dependencies.** Students and teachers can open, read and host
  the frontend as-is, and the demo can be hosted on any static host.
- **The backend runs locally, not as a shared server.** Each student uses their own database and
  credentials, which keeps the security model simple: loopback only, a token per start, nothing persisted.
