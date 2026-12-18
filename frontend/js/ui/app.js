// Entry point: loads demo examples, owns the player state and the auto-play timer,
// and tells each view to render.
import strings from "../i18n/de-AT.js";
import { createTranslator } from "../core/i18n.js";
import { buildModel } from "../core/step-model.js";
import { initialPlayer, isAtEnd, playerReducer } from "../core/player.js";
import { normalizeSql } from "../core/sql-range.js";
import { FADE_MS, MOVE_MS, STEP_DURATION_MS } from "../core/constants.js";
import { applyStaticI18n, el } from "./dom.js";
import { createStageView } from "./stage-view.js";
import { createTableView } from "./table-view.js";
import { createExplainView } from "./explain-view.js";
import { createEditorView } from "./editor-view.js";
import { createControlsView } from "./controls-view.js";
import { createErdView } from "./erd-view.js";
import { ddlStepKind } from "../core/erd.js";
import { createBackend, servedByBackend, takeToken } from "./backend.js";
import { createConnectionView } from "./connection-view.js";
import { createConfirmView } from "./confirm-view.js";
import { createTasksView } from "./tasks-view.js";
import { createLayoutView } from "./layout-view.js";
import { FILTER_ALL, FILTER_ERRORS, FILTER_KEY, availableFilters, filterExamples, groupByTopic, parseFilter } from "../core/examples.js";
import { PROGRESS_KEY, flattenTasks, parseProgress, recordAttempt, schemaOnlyDoc, serializeProgress } from "../core/tasks.js";

const DEMO_BASE = "demo/";
const i18n = createTranslator(strings);
const $ = (id) => document.getElementById(id);

const app = {
  index: null,        // demo/index.json
  examples: [],       // flat list {file, title, sql, dataset}
  model: null,
  player: initialPlayer(0),
  timer: null,
  mappings: new Map(), // dataset -> mapping|null
  loadToken: 0,
  view: "stage",      // stage | schema (chosen tab)
  file: null,         // demo file shown, or null for a statement run on Oracle
  backend: null,      // API client when started from the local backend
  connected: false,
  tasks: [],          // flat task list (demo index or backend list)
  task: null,         // chosen task entry
  progress: parseProgress(null),
  checked: new Set(), // tasks checked since this page was opened (backend unlocks the solution then)
  mode: "examples",   // examples | tasks (tabs of the Abfrage panel)
  filter: FILTER_ALL, // topic chip of the example list ("all", a topic id, or "errors")
  exampleFile: null,  // example shown in the editor, unchanged (null: own query, task, backend answer)
  schemas: new Map(), // backend: set id -> {tables, missing} from the student's schema
  schemaModel: null,  // model shown in the Schema tab instead of the current statement ("Schema ansehen")
};

const stage = createStageView($("stage"), $("legend"), i18n);
const table = createTableView($("table-wrap"), i18n);
const erd = createErdView($("erd"), i18n);
const explain = createExplainView($("explanation"), i18n);
const queryStatus = $("query-status");
const editor = createEditorView($("sql-input"), $("sql-highlight"), {
  onInput: (modified) => {
    setQueryStatus(modified && app.mode === "examples" ? i18n.t("query.modified") : "", "");
    if (modified) syncExampleSelect(null);
  },
});
const controls = createControlsView(i18n, { onAction: dispatch });
const connection = createConnectionView(i18n, { onConnect: connect, onDisconnect: disconnect });
const confirmDialog = createConfirmView($("confirm-dialog"));
const tasks = createTasksView(i18n, {
  onSelect: selectTask, onCheck: checkTask, onSolution: showSolution, onSchema: showTaskSchema, onReset: resetProgress,
  datasetName: (set) => app.index?.datasets.find((d) => d.id === set.dataset)?.short || set.title,
});

applyStaticI18n(document, i18n);
// Collapsed panels and the stage width change the space for the stage: lay it out again.
createLayoutView(i18n, { read: readStorage, write: writeStorage }, {
  onChange: () => {
    if (app.model && !stepless()) render({ instant: true });
    if (!$("view-schema").hidden) renderErd();
  },
});
document.title = i18n.t("app.title");

$("example-select").addEventListener("change", (e) => {
  syncExampleSelect(e.target.value || null);
  if (e.target.value) loadExample(e.target.value);
});
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (app.model && !stepless()) render({ instant: true });
  }, 150);
});
$("run-btn").addEventListener("click", run);
for (const [id, view] of [["tab-stage", "stage"], ["tab-schema", "schema"]]) {
  $(id).addEventListener("click", () => selectView(view));
  $(id).addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const other = view === "stage" ? "schema" : "stage";
    if (!$(`tab-${other}`).hidden) {
      selectView(other);
      $(`tab-${other}`).focus();
    }
  });
}

for (const [id, mode] of [["mode-examples", "examples"], ["mode-tasks", "tasks"]]) {
  $(id).addEventListener("click", () => selectMode(mode));
  $(id).addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const other = mode === "examples" ? "tasks" : "examples";
    selectMode(other);
    $(`mode-${other}`).focus();
  });
}

// Backend mode: the token must leave the address bar before anything else reads the fragment.
const sessionToken = takeToken(location, history);
if (sessionToken) app.backend = createBackend(sessionToken);

init();

async function init() {
  if (app.backend) startBackendMode();
  const tokenMissing = app.backend ? Promise.resolve(false) : servedByBackend();
  try {
    app.index = await fetchJson(`${DEMO_BASE}index.json`);
  } catch (err) {
    console.error(err);
    setQueryStatus(i18n.t("app.loadError"), "is-warn");
    return;
  }
  for (const ds of app.index.datasets) {
    for (const ex of ds.examples) app.examples.push({ ...ex, dataset: ds.id, short: ds.short || ds.title });
  }
  createExampleFilters();
  // Deep link: #<file>[@<step number>], e.g. #schule/01-where-order-by.json@3
  const [hashFile, hashStep] = decodeURIComponent(location.hash.slice(1)).split("@");
  app.progress = parseProgress(readStorage(PROGRESS_KEY));
  await loadTasks();
  if (/^tasks\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.json$/.test(hashFile || "")) {
    syncExampleSelect(null);
    const entry = app.tasks.find((t) => t.task.file === hashFile);
    if (entry) {
      selectMode("tasks");
      selectTask(entry.key);
    }
    await loadExample(hashFile); // a recorded task solution
    const n = Number.parseInt(hashStep, 10);
    if (n > 1 && app.model && !stepless()) {
      app.player = playerReducer(app.player, { type: "goto", index: n - 1 });
      render({ instant: true });
    }
    return;
  }
  const first = app.examples.find((e) => e.file === hashFile) || app.examples[0];
  if (first) {
    // a link to an example outside the remembered topic shows all examples
    if (!filterExamples(app.examples, app.filter).includes(first)) setFilter(FILTER_ALL, { announce: false });
    syncExampleSelect(first.file);
    await loadExample(first.file);
    const n = Number.parseInt(hashStep, 10);
    if (first.file === hashFile && n > 1 && app.model && !stepless()) {
      // Opening a link to step n shows that step directly (no replay of the movement).
      app.player = playerReducer(app.player, { type: "goto", index: n - 1 });
      render({ instant: true });
    }
  }
  if (await tokenMissing) setQueryStatus(i18n.t("backend.tokenMissing"), "is-warn");
}

// ---------------------------------------------------------------- example list (topics)

/** Topic chips above the example list; the chosen one is remembered. */
function createExampleFilters() {
  const filters = availableFilters(app.examples);
  $("example-filters").replaceChildren(...filters.map((f) => {
    const label = f === FILTER_ALL ? i18n.t("examples.filterAll")
      : f === FILTER_ERRORS ? i18n.t("examples.filterErrors") : i18n.t(`topic.${f}`);
    const btn = el("button", {
      class: `topic-chip${f === FILTER_ERRORS ? " is-errors" : ""}`, type: "button", text: label,
      dataset: { filter: f }, "aria-pressed": "false",
    });
    btn.addEventListener("click", () => setFilter(f));
    return btn;
  }));
  setFilter(parseFilter(readStorage(FILTER_KEY), filters), { announce: false, store: false });
}

function setFilter(filter, { announce = true, store = true } = {}) {
  app.filter = filter;
  if (store) writeStorage(FILTER_KEY, filter);
  for (const btn of $("example-filters").children) btn.setAttribute("aria-pressed", String(btn.dataset.filter === filter));
  const shown = filterExamples(app.examples, filter);
  const select = $("example-select");
  select.replaceChildren(el("option", { value: "" }));
  for (const group of groupByTopic(shown)) {
    select.append(el("optgroup", { label: i18n.t(`topic.${group.topic}`) }, group.items.map((ex) =>
      el("option", { value: ex.file, text: i18n.t("examples.entry", { dataset: ex.short, title: ex.title }) }))));
  }
  $("example-count").textContent = announce ? i18n.t("examples.count", { count: shown.length }) : "";
  syncExampleSelect(app.exampleFile);
}

/**
 * The example now in the editor (file) or none (null: own query, task, backend answer). Sets the list's value,
 * the text of its first entry and the "Wozu?" line. An example hidden by the topic filter stays loaded; the
 * list then says "– Beispiel wählen –".
 */
function syncExampleSelect(file) {
  app.exampleFile = file;
  const select = $("example-select");
  const listed = Boolean(file) && [...select.options].some((o) => o.value === file);
  select.options[0].textContent = i18n.t(file && !listed ? "query.chooseExample" : "query.ownQuery");
  select.value = listed ? file : "";
  const ex = file ? app.examples.find((e) => e.file === file) : null;
  $("example-purpose").hidden = !ex;
  $("example-purpose-text").textContent = ex ? ex.purpose : "";
}

async function loadExample(file) {
  const token = ++app.loadToken;
  stopTimer();
  setQueryStatus(i18n.t("app.loading"), "");
  let doc;
  let mapping;
  try {
    doc = await fetchJson(DEMO_BASE + file);
    mapping = await loadMapping(doc.dataset);
  } catch (err) {
    console.error(err);
    setQueryStatus(i18n.t("app.loadError"), "is-warn");
    return;
  }
  if (token !== app.loadToken) return; // a newer load started meanwhile
  setQueryStatus("", "");
  showDoc(doc, mapping, file);
}

/** Shows a step document: a demo file, or (file = null) the answer of the backend. */
function showDoc(doc, mapping, file) {
  app.file = file;
  app.schemaModel = null;
  if (file) history.replaceState(null, "", `#${file}`);
  else history.replaceState(null, "", location.pathname + location.search);
  app.model = buildModel(doc, mapping);
  app.model.warnings.forEach((w) => console.warn(w));
  app.player = initialPlayer(doc.steps.length);
  editor.setSql(doc.statement.sql);
  const isDdl = doc.statement.kind === "DDL";
  // DDL has no rows to move: only the schema view.
  $("tab-stage").hidden = isDdl;
  selectView(isDdl ? "schema" : app.view === "schema" ? "schema" : "stage", { remember: false });

  if (stepless() && !doc.error) {
    // Runs on Oracle, but the stage cannot animate it yet: result table (or rows affected) plus a note.
    if (doc.dml) {
      stage.showMessage(i18n.t(doc.dml.committed ? "stage.dmlCommitted" : "stage.dmlResultOnly", { rows: doc.dml.rowsAffected }));
      table.clear();
    } else {
      stage.showMessage(i18n.t("stage.resultOnly"));
      table.renderResult(doc.result);
    }
    explain.showNotices(doc.notices || []);
    controls.setup([]);
    controls.update(app.player, false);
    editor.highlight(null, "step");
    erd.render(app.model, -1);
    return;
  }
  if (stepless()) {
    stage.showError();
    table.clear();
    explain.showError(doc.error);
    controls.setup([]);
    controls.update(app.player, false);
    editor.highlight(doc.error.sqlRange, "error");
    erd.render(app.model, -1);
    return;
  }
  stage.reset(app.model);
  stage.setSpeed(app.player.speed, MOVE_MS, FADE_MS);
  controls.setup(app.model.steps, app.model.steps.map((s) => {
    const kind = s.clause === "DDL" ? ddlStepKind(app.model, s) : null;
    return kind ? i18n.t(`clause.ddl.${kind}`) : null;
  }));
  render({ instant: true });
}

async function loadMapping(dataset) {
  if (dataset === "oracle") return null; // live data: heuristics only
  if (app.mappings.has(dataset)) return app.mappings.get(dataset);
  let mapping = null;
  try {
    mapping = await fetchJson(`${DEMO_BASE}mappings/${dataset}.json`);
  } catch {
    mapping = null; // optional file
  }
  app.mappings.set(dataset, mapping);
  return mapping;
}

function dispatch(action) {
  if (!app.model || stepless()) return;
  const before = app.player;
  app.player = playerReducer(app.player, action);
  if (action.type === "speed") stage.setSpeed(app.player.speed, MOVE_MS, FADE_MS);
  if (before.index !== app.player.index || action.type !== "speed") render();
  schedule();
}

function render({ instant = false } = {}) {
  const { model, player } = app;
  const step = model.steps[player.index];
  if (app.file) history.replaceState(null, "", `#${app.file}${player.index > 0 ? `@${player.index + 1}` : ""}`);
  stage.render(model, player.index, { instant });
  table.render(model, player.index);
  // A statement that ran but failed (constraint violation) shows its ORA error with the last step.
  explain.render(step, player.index === 0 ? model.doc.notices || [] : [], isAtEnd(player) ? model.doc.error || null : null);
  // Last step of a failed DML (ROLLBACK): point at the part of the SQL the ORA error is about.
  const failedAtEnd = isAtEnd(player) && model.doc.error?.sqlRange;
  if (failedAtEnd) editor.highlight(model.doc.error.sqlRange, "error");
  else editor.highlight(step.sqlRange || null, "step");
  controls.update(player, true);
  if (!$("view-schema").hidden) renderErd();
}

/** Switch between the stage and the schema (ERD) tab. */
function selectView(view, { remember = true } = {}) {
  if (remember) app.view = view;
  const schema = view === "schema";
  $("view-stage").hidden = schema;
  $("view-schema").hidden = !schema;
  for (const [id, on] of [["tab-stage", !schema], ["tab-schema", schema]]) {
    $(id).setAttribute("aria-selected", String(on));
    $(id).tabIndex = on ? 0 : -1;
  }
  if (schema) renderErd();
  else if (!schema && app.model && !stepless() && remember) render({ instant: true });
}

/** The Schema tab: the task's tables after "Schema ansehen", otherwise the current statement. */
function renderErd() {
  if (app.schemaModel) erd.render(app.schemaModel, -1);
  else if (app.model) erd.render(app.model, stepless() ? -1 : app.player.index);
}

/** Tabs of the Abfrage panel: examples (demo files) or tasks. */
function selectMode(mode) {
  app.mode = mode;
  const isTasks = mode === "tasks";
  $("examples-area").hidden = isTasks;
  $("tasks-area").hidden = !isTasks;
  for (const [id, on] of [["mode-examples", !isTasks], ["mode-tasks", isTasks]]) {
    $(id).setAttribute("aria-selected", String(on));
    $(id).tabIndex = on ? 0 : -1;
  }
  $("task-check").hidden = !isTasks;
  $("task-check").disabled = !app.task;
  $("run-btn").classList.toggle("btn-primary", !isTasks);
  $("sql-label").textContent = i18n.t(isTasks ? "tasks.editorLabel" : "query.editorLabel");
  tasks.clearFeedback();
  setQueryStatus("", "");
}

/** Documents without steps (an error, or a result the stage cannot animate yet): nothing to play. */
function stepless() {
  return Boolean(app.model) && app.model.doc.steps.length === 0;
}

function schedule() {
  stopTimer();
  if (app.player.playing) {
    app.timer = setTimeout(() => dispatch({ type: "tick" }), STEP_DURATION_MS / app.player.speed);
  }
}

function stopTimer() {
  clearTimeout(app.timer);
  app.timer = null;
}

/** "Ausführen": with a backend connection the SQL runs on Oracle; otherwise replay / find a demo example. */
async function run() {
  if (app.backend && app.connected) {
    await runOnOracle(editor.value());
    return;
  }
  if (!editor.isModified()) {
    if (app.model && !stepless()) {
      dispatch({ type: "restart" });
      dispatch({ type: "play" });
    }
    return;
  }
  const wanted = normalizeSql(editor.value());
  const match = app.examples.find((e) => normalizeSql(e.sql) === wanted);
  if (!match) {
    setQueryStatus(i18n.t(app.backend ? "query.connectFirst" : "query.backendNeeded"), "is-warn");
    return;
  }
  if (!filterExamples(app.examples, app.filter).includes(match)) setFilter(FILTER_ALL);
  syncExampleSelect(match.file);
  await loadExample(match.file);
  setQueryStatus(i18n.t("query.matchedExample", { title: match.title }), "is-ok");
  dispatch({ type: "play" });
}

async function runOnOracle(sql) {
  const token = ++app.loadToken;
  stopTimer();
  setQueryStatus(i18n.t("backend.running"), "");
  $("run-btn").disabled = true;
  const commit = $("commit-check").checked;
  $("commit-check").checked = false; // "wirklich speichern" applies to one run only
  try {
    let res = await app.backend.run(sql, commit ? { commit: true } : {});
    if (token !== app.loadToken) return;
    if (res.confirm && !res.statement) {
      // DDL: runs for real only after the dialog (the backend binds the id to exactly this SQL text)
      if (!(await confirmDialog.ask(ddlDialog(res.confirm)))) {
        setQueryStatus(i18n.t("confirm.cancelled"), "is-warn");
        return;
      }
      setQueryStatus(i18n.t("backend.running"), "");
      res = await app.backend.run(sql, { confirm: res.confirm.id });
      if (token !== app.loadToken) return;
    }
    let { confirm, ...doc } = res;
    let status = ["", ""];
    if (confirm?.kind === "commit") {
      if (await confirmDialog.ask(commitDialog(confirm))) {
        setQueryStatus(i18n.t("backend.running"), "");
        ({ confirm, ...doc } = await app.backend.run(sql, { confirm: confirm.id }));
        if (token !== app.loadToken) return;
        status = [i18n.t("confirm.committed", { rows: doc.dml?.rowsAffected ?? 0 }), "is-ok"];
      } else {
        status = [i18n.t("confirm.notCommitted"), "is-warn"];
      }
    }
    setQueryStatus(...status);
    syncExampleSelect(null);
    showDoc(doc, null, null);
    if (!stepless()) dispatch({ type: "play" });
  } catch (err) {
    setQueryStatus(apiErrorText(err), "is-warn");
    if (err.key === "api.notConnected" || err.key === "api.connectionLost") setConnected(null);
  } finally {
    $("run-btn").disabled = false;
  }
}

/** Dialog lines before DDL: schema, object and what happens to it. */
function ddlDialog(c) {
  const lines = [
    { text: i18n.t("confirm.ddl.intro") },
    { text: i18n.t("confirm.ddl.schema", { schema: c.schema }) },
    { text: i18n.t(`confirm.ddl.${c.action}`, { name: c.name, table: c.table ?? "?", rows: c.rows ?? 0 }),
      warn: c.action.startsWith("DROP") },
  ];
  if (c.action === "DROP_TABLE" && c.children?.length) {
    lines.push({ text: i18n.t(c.cascade ? "confirm.ddl.cascade" : "confirm.ddl.children", { tables: c.children.join(", ") }),
      warn: true });
  }
  return { heading: i18n.t("confirm.ddl.title"), lines, okText: i18n.t("confirm.ddl.ok") };
}

function commitDialog(c) {
  return {
    heading: i18n.t("confirm.commit.title"),
    lines: [
      { text: i18n.t("confirm.commit.rows", { rows: c.rows, schema: c.schema, table: c.table }) },
      { text: i18n.t("confirm.commit.final"), warn: true },
    ],
    okText: i18n.t("confirm.commit.ok"),
  };
}

// ------------------------------------------------------------------ tasks

/** Task list: from the backend (repo set + teachers' local sets) or the demo index (recorded solutions). */
async function loadTasks() {
  let index = null;
  try {
    index = app.backend ? await app.backend.tasks() : await fetchJson(`${DEMO_BASE}tasks/index.json`);
  } catch (err) {
    console.warn("tasks not loaded", err);
  }
  app.tasks = flattenTasks(index);
  tasks.setTasks(app.tasks, app.progress);
  $("mode-tabs").hidden = app.tasks.length === 0;
}

function selectTask(key) {
  app.task = app.tasks.find((t) => t.key === key) || null;
  tasks.show(app.task);
  $("task-check").disabled = !app.task;
  updateSolutionButton();
  updateTaskSchema();
}

/** Table list in the task card: recorded structure (demo) or the student's own schema (backend). */
async function updateTaskSchema() {
  const entry = app.task;
  if (!entry) return;
  const names = entry.set.tables || [];
  if (!app.backend) {
    tasks.showSchema({ tables: entry.set.schema?.tables || null, names });
    return;
  }
  if (!app.connected || !names.length) {
    tasks.showSchema({ names, note: names.length ? i18n.t("tasks.schemaConnect") : null });
    return;
  }
  const s = await taskSchema(entry.set.id);
  if (app.task !== entry) return; // another task was chosen meanwhile
  if (s) tasks.showSchema({ tables: s.tables, names, missing: s.missing });
  else tasks.showSchema({ names });
}

async function taskSchema(setId) {
  if (!app.schemas.has(setId)) {
    try {
      app.schemas.set(setId, await app.backend.taskSchema(setId));
    } catch (err) {
      console.warn("task schema not loaded", err);
      return null;
    }
  }
  return app.schemas.get(setId);
}

/** "Schema ansehen": all tables of the task set in the Schema tab. */
async function showTaskSchema() {
  const entry = app.task;
  if (!entry) return;
  let tables = entry.set.schema?.tables || null;
  if (app.backend) {
    if (!app.connected) {
      tasks.showMessage(i18n.t("tasks.schemaConnect"), "is-warn");
      return;
    }
    tables = (await taskSchema(entry.set.id))?.tables || null;
  }
  if (!tables?.length) return;
  const mapping = await loadMapping(entry.set.dataset);
  app.schemaModel = buildModel(schemaOnlyDoc(tables, entry.set.dataset), mapping);
  $("tab-stage").hidden = false;
  selectView("schema");
  $("tab-schema").focus();
}

function updateSolutionButton() {
  const t = app.task?.task;
  if (!t || t.showSolution === false) tasks.setSolution(null, false);
  else if (app.backend) tasks.setSolution("show", app.checked.has(app.task.key));
  else tasks.setSolution("watch", Boolean(t.file));
}

async function checkTask() {
  const entry = app.task;
  if (!entry) return;
  if (!app.backend) {
    tasks.showMessage(i18n.t("tasks.needBackend"), "is-warn");
    return;
  }
  if (!app.connected) {
    tasks.showMessage(i18n.t("tasks.connectFirst"), "is-warn");
    return;
  }
  const token = ++app.loadToken;
  stopTimer();
  tasks.setBusy(true);
  tasks.showMessage(i18n.t("tasks.checking"));
  try {
    const res = await app.backend.checkTask(entry.set.id, entry.task.id, editor.value());
    if (token !== app.loadToken) return;
    app.checked.add(entry.key);
    app.progress = recordAttempt(app.progress, entry.key, res.correct === true);
    writeStorage(PROGRESS_KEY, serializeProgress(app.progress));
    tasks.refresh(app.progress);
    updateSolutionButton();
    if (res.doc) {
      syncExampleSelect(null);
      setQueryStatus("", "");
      showDoc(res.doc, await loadMapping(res.doc.dataset), null);
      if (!stepless()) dispatch({ type: "play" });
    }
    tasks.showResult(res, entry.task.kind !== "SELECT");
  } catch (err) {
    tasks.showMessage(apiErrorText(err), "is-warn");
    if (err.key === "api.notConnected" || err.key === "api.connectionLost") setConnected(null);
  } finally {
    tasks.setBusy(false);
  }
}

/** Demo: plays the recorded solution. Backend: runs the solution as a dry run on the student's data. */
async function showSolution() {
  const entry = app.task;
  if (!entry) return;
  if (!app.backend) {
    syncExampleSelect(null);
    await loadExample(entry.task.file);
    if (app.model && !stepless()) dispatch({ type: "play" });
    tasks.showMessage(i18n.t("tasks.solutionDemo"));
    return;
  }
  const token = ++app.loadToken;
  stopTimer();
  try {
    const res = await app.backend.taskSolution(entry.set.id, entry.task.id);
    if (token !== app.loadToken) return;
    syncExampleSelect(null);
    setQueryStatus("", "");
    showDoc(res.doc, await loadMapping(res.doc.dataset), null);
    if (!stepless()) dispatch({ type: "play" });
    tasks.showMessage(i18n.t("tasks.solutionLive"));
  } catch (err) {
    tasks.showMessage(apiErrorText(err), "is-warn");
    if (err.key === "api.notConnected" || err.key === "api.connectionLost") setConnected(null);
  }
}

async function resetProgress() {
  const yes = await confirmDialog.ask({
    heading: i18n.t("tasks.resetTitle"),
    lines: [{ text: i18n.t("tasks.resetBody"), warn: true }],
    okText: i18n.t("tasks.resetOk"),
  });
  if (!yes) return;
  app.progress = parseProgress(null);
  removeStorage(PROGRESS_KEY);
  tasks.refresh(app.progress);
}

// localStorage can be unavailable (private mode, blocked storage): progress then lasts for this page only.
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not stored */
  }
}

function removeStorage(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing stored */
  }
}

async function startBackendMode() {
  document.querySelector(".badge-demo").textContent = i18n.t("app.liveBadge");
  document.querySelector(".app-footer p").textContent = i18n.t("app.liveNote");
  connection.show();
  try {
    const st = await app.backend.status();
    setConnected(st.connection);
    if (!st.connection) connection.open(); // first thing a student needs in backend mode
  } catch (err) {
    connection.setStatus(apiErrorText(err), "is-warn");
    connection.open();
  }
}

async function connect(form) {
  connection.setBusy(true);
  connection.setStatus(i18n.t("backend.connecting"), "");
  try {
    const st = await app.backend.connect(form);
    setConnected(st.connection);
    if (st.connection) connection.close();
  } catch (err) {
    connection.setStatus(apiErrorText(err), "is-warn");
  } finally {
    connection.setBusy(false);
  }
}

async function disconnect() {
  try {
    await app.backend.disconnect();
  } catch (err) {
    connection.setStatus(apiErrorText(err), "is-warn");
    return;
  }
  setConnected(null);
}

function setConnected(info) {
  app.connected = !!info;
  app.schemas.clear();
  if (app.task) updateTaskSchema();
  connection.setState(info);
  $("commit-row").hidden = !info;
}

function apiErrorText(err) {
  const key = err?.key && i18n.has(err.key) ? err.key : "api.internal";
  return i18n.t(key, { code: err?.code || "" });
}

function setQueryStatus(text, cls) {
  queryStatus.textContent = text;
  queryStatus.className = `status ${cls}`;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}
