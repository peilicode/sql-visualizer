# SQL-Bühne – project guide for Claude

A teaching tool for Oracle SQL (for students in their third year of databases). Students enter a query and watch
rows, drawn as small figures, travel through props (shelf, houses, sieve, baskets, gate, arrow), one SQL clause per step.
The full plan is in [docs/dev/plan.md](docs/dev/plan.md).

## How to work with the owner

- **No assumptions.** If a decision belongs to the owner, ask: numbered questions with options, why each one matters, and your recommendation.
- Work milestone by milestone. After each one, report what works, what is tested and what is not, then **ask before starting the next**.
- **Ask before:** git commits and pushes, installing global tools, changing anything outside this folder.
- If you cannot verify Oracle behaviour, a library API or a version, say so. Don't guess.
- We talk in English.

## Git

- Remote: `origin` = https://github.com/peilicode/sql-visualizer.git, branch `main`.
- **Never add Claude (or any AI) as co-author.** No `Co-Authored-By` trailers for Claude.
- **Commit messages are clean and never mention AI, Claude or assistants.** Use a short imperative subject line (e.g. "Add step JSON schema and validator") and an optional body explaining why.
- This overrides any default attribution lines.

## Language conventions

- **UI text: Austrian German (de-AT), only** in `frontend/js/i18n/de-AT.js`. No German strings anywhere else in the code.
- Code identifiers and comments: English.
- README and `docs/` for students/teachers: German. `docs/dev/` (developer notes, plan): English.

## Decisions (agreed 2026-11-25)

| Topic | Decision |
|---|---|
| Distribution | GitHub repo `peilicode/sql-visualizer`, **public, MIT licence** (2026-12-15; fonts stay OFL). Students clone it and run it **locally** against their own Oracle. |
| Demo mode | Permanent feature. Needs no Java and no DB; prepared queries only. Hosted on GitHub Pages: https://peilicode.github.io/sql-visualizer/ — `.github/workflows/pages.yml` publishes `frontend/` on every push to `main` (2026-12-15). |
| Frontend | Vanilla JS ES modules, **no build step**, CSS transitions (position ~0.9 s, opacity ~0.7 s). The same figure stays the same DOM element across steps. |
| Core logic | Pure, DOM-free modules in `frontend/js/core/` (testable later). DOM code goes in `frontend/js/ui/`. |
| Backend (M5+) | Java 21 LTS, Spring Boot, Gradle (wrapper). Oracle only for now. |
| Dev DB | Oracle Free in Podman on the owner's arm64 Mac (arm64 support not yet verified). |
| DB connection | Connection form in the UI; the backend keeps credentials in memory only. |
| Sample data | School theme (`klasse`, `schueler`, …) + a grocery-shop schema derived from the owner's ESL lesson schema, with the brand renamed to the fictional **"Krautkopf"** shop in the fictional town Krautdorf. The repo is public: no real school, town or person names. Goal: any schema, read from Oracle's catalog. |
| SQL scope v1 | SELECT/WHERE/ORDER BY, all JOINs incl. `(+)` and comma joins, GROUP BY/HAVING/aggregates, DISTINCT, FETCH FIRST, aliases, expressions (CASE, NVL, functions), DML, DDL (keys, constraints, indexes). |
| DML | Dry run, rolled back by default; optional "wirklich speichern". The UI warns that triggers/sequences are not undone. |
| DDL | Runs for real after a German confirmation dialog that shows the target schema and object names (Oracle commits DDL implicitly). |
| Tasks / auto-check | M7 (2026-12-14): backend checks SELECT and DML tasks against the solution on the student's own data; demo lists tasks and plays recorded solutions; practice set in `tasks/`, teachers' own in gitignored `tasks-local/`; progress in localStorage only. Details in plan.md. |
| Example topics | M8 (2026-12-15): one topic per example and task (`select`, `join`, `group`, `subquery`, `dml`, `ddl`), error examples flagged and filterable, a German "Wozu?" line per example; set in `tools/gen_demo.py` (`META`). Sub-selects follow in M9. |
| Devices | Chrome/Edge, Safari (macOS/iPad), phones. |
| Tooling | `tools/validate_json.py` (project-local `.venv`), core/UI tests in headless Chrome (`tools/run_browser_tests.sh`), Playwright smoke tests in Chromium + WebKit, desktop and phone (`tools/run_e2e.sh`; Node via Homebrew, approved 2026-12-11; npm cache and browsers stay in `tests/e2e/`); backend: JDK 21 via Homebrew `openjdk@21` (keg-only, not on PATH), Gradle wrapper, Podman VM 4 GiB with `gvenzl/oracle-free`, Testcontainers for backend tests. **Students never need dev tooling.** |

## Figures and mapping

- At most **15 rows per stage** (`FIGURE_LIMIT` in `frontend/js/core/constants.js`; a joined pair/triple counts as one row), with a "+N weitere" chip. The result table shows all rows up to the row limit.
- JOINs: FK joins with ≤ 6 parent rows are drawn as houses, all other joins as pairs/triples on a rope. A row that occurs several times is shown as the original figure plus copies ("×n").
- GROUP BY: one basket per group (dashed NULL basket); members stay visible as small heads (max 6, then "+n"); the basket is the row from then on (HAVING gate, result, ORDER BY). DISTINCT: duplicates walk onto the first equal row and merge ("×n").
- Finished zones shrink to a labelled strip.
- DML: the shelf is the target table; affected rows go to an action zone, deleted rows to a "gelöscht" pit, a final ROLLBACK step restores the table. A violating row bounces off a guard, then the statement is rolled back.
- DDL: the "Schema" tab (ERD) builds objects step by step; CREATE INDEX is a sorted card box.
- The step JSON contains **facts only**: schema, entities, rows and the status of each row per step. How a figure looks is decided in `core/mapping.js`, from heuristics plus an optional mapping file per schema (validated against `schema/mapping.schema.json`).
- Name tag = the first non-key text column; if there is none, the key value. Composite keys are shown as `(a|b)`.
- Body colour comes from deterministic colours, **at most 6**, plus a neutral "andere". Colour is never the only cue (always add a label).
- NULL and missing JOIN partners get a visible NULL placeholder.

## Safety rules (mandatory)

- The backend serves the frontend (same origin), binds to **127.0.0.1 only**, checks the `Origin` header, requires a random per-session token, and sends no CORS headers.
- Passwords are never logged, never written to disk, and never included in error messages or JSON.
- SELECT: exactly one statement, `READ ONLY` transaction, timeout, row limit.
- No credentials, personal data or school-internal material in the repo (it will become public). **Never** copy anything from `../Claude outputs/` (tests, solutions).
- The repo is public and every push to `main` also updates the online demo. Before every push: scan for secrets, personal data and internal data.
- Commit author for this repo: `peilicode` with the GitHub noreply email (set in the local git config only).

## Design tokens

Page `#F6F3EC`, stage `#FBF9F4`, card white / border `#E3DDD0`, text `#1B2430`, secondary `#5B6573`,
teal `#0E7C86`, amber `#F4B740`, red `#C2412D`, teal tint `#D9EEF0`, amber tint `#FCEBC6`.
Teal and red are below 4.5:1 as text on the page background and the tints, so use darker `--teal-text` / `--red-text` shades for text.
Fonts: Nunito (UI), JetBrains Mono (SQL), self-hosted (no Google CDN).
Accessibility: 44 px touch targets, real buttons, `aria-live` explanations, `prefers-reduced-motion`.

## Dev commands

- Demo locally: `cd frontend && python3 -m http.server 8000`, then open http://localhost:8000
- Regenerate demo step files from `data/oracle/*.sql`: `python3 tools/gen_demo.py` (never hand-edit `frontend/demo/schule|esl/*.json`)
- Record the demo solution animations of `tasks/*.json` with Oracle: `tools/record_tasks.sh` (writes `frontend/demo/tasks/`; never hand-edit those files; rerun after changing a task or the steppers)
- Validate JSON: `.venv/bin/python tools/validate_json.py` (setup: `python3 -m venv .venv && .venv/bin/pip install jsonschema`)
- Browser tests (core unit tests + UI smoke test, headless Chrome, no Node): `tools/run_browser_tests.sh`
- Phone/tablet preview: serve the repo root, open `/tests/browser/viewport.html#<example>@<step>`
- Deep link to a step: `index.html#schule/01-where-order-by.json@2`
- Playwright smoke tests (Chromium, WebKit/Safari, iPhone, iPad, Android): `tools/run_e2e.sh` (first time: `tools/run_e2e.sh --install`)
- Backend (needs JDK 21; Homebrew `openjdk@21`, scripts set JAVA_HOME): `./start.sh` (opens the browser with the token link)
- Dev database (Oracle Free in Podman, 127.0.0.1:1521/FREEPDB1, password in gitignored `.local/dev-db.env`): `tools/dev_db.sh start|stop|status|load`
- Backend tests (unit + every demo SELECT/DML/DDL file compared with real Oracle, DML/DDL in a throwaway user; backend step docs validated): `tools/run_backend_tests.sh`
- Live browser check (backend + dev DB): `tools/run_live_check.sh`
- Run all checks (generate, record tasks, validate, browser tests, e2e, backend tests, live check) before every commit.
