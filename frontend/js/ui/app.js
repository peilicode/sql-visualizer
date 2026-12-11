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
import { createPredictionView } from "./prediction-view.js";
import { createErdView } from "./erd-view.js";
import { ddlStepKind } from "../core/erd.js";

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
};

const stage = createStageView($("stage"), $("legend"), i18n);
const table = createTableView($("table-wrap"), i18n);
const erd = createErdView($("erd"), i18n);
const explain = createExplainView($("explanation"), i18n);
const prediction = createPredictionView(i18n);
const queryStatus = $("query-status");
const editor = createEditorView($("sql-input"), $("sql-highlight"), {
  onInput: (modified) => setQueryStatus(modified ? i18n.t("query.modified") : "", ""),
});
const controls = createControlsView(i18n, { onAction: dispatch });

applyStaticI18n(document, i18n);
document.title = i18n.t("app.title");

$("example-select").addEventListener("change", (e) => loadExample(e.target.value));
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

init();

async function init() {
  try {
    app.index = await fetchJson(`${DEMO_BASE}index.json`);
  } catch (err) {
    console.error(err);
    setQueryStatus(i18n.t("app.loadError"), "is-warn");
    return;
  }
  const select = $("example-select");
  for (const ds of app.index.datasets) {
    const group = el("optgroup", { label: ds.title });
    for (const ex of ds.examples) {
      app.examples.push({ ...ex, dataset: ds.id });
      group.append(el("option", { value: ex.file, text: ex.title }));
    }
    select.append(group);
  }
  // Deep link: #<file>[@<step number>], e.g. #schule/01-where-order-by.json@3
  const [hashFile, hashStep] = decodeURIComponent(location.hash.slice(1)).split("@");
  const first = app.examples.find((e) => e.file === hashFile) || app.examples[0];
  if (first) {
    select.value = first.file;
    await loadExample(first.file);
    const n = Number.parseInt(hashStep, 10);
    if (first.file === hashFile && n > 1 && app.model && !stepless()) {
      // Opening a link to step n shows that step directly (no replay of the movement).
      app.player = playerReducer(app.player, { type: "goto", index: n - 1 });
      render({ instant: true });
    }
  }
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

  history.replaceState(null, "", `#${file}`);
  setQueryStatus("", "");
  app.model = buildModel(doc, mapping);
  app.model.warnings.forEach((w) => console.warn(w));
  app.player = initialPlayer(doc.steps.length);
  editor.setSql(doc.statement.sql);
  prediction.reset();
  const isDdl = doc.statement.kind === "DDL";
  prediction.setMode(isDdl ? "none" : doc.dml ? "dml" : "rows");
  // DDL has no rows to move: only the schema view.
  $("tab-stage").hidden = isDdl;
  selectView(isDdl ? "schema" : app.view === "schema" ? "schema" : "stage", { remember: false });

  if (stepless()) {
    stage.showError();
    table.clear();
    explain.showError(doc.error);
    controls.setup([]);
    controls.update(app.player, false);
    editor.highlight(doc.error.sqlRange, "error");
    prediction.setEnabled(false);
    erd.render(app.model, -1);
    return;
  }
  prediction.setEnabled(!isDdl);
  stage.reset(app.model);
  stage.setSpeed(app.player.speed, MOVE_MS, FADE_MS);
  controls.setup(app.model.steps, app.model.steps.map((s) => {
    const kind = s.clause === "DDL" ? ddlStepKind(app.model, s) : null;
    return kind ? i18n.t(`clause.ddl.${kind}`) : null;
  }));
  render({ instant: true });
}

async function loadMapping(dataset) {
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
  const file = $("example-select").value;
  history.replaceState(null, "", `#${file}${player.index > 0 ? `@${player.index + 1}` : ""}`);
  stage.render(model, player.index, { instant });
  table.render(model, player.index);
  // A statement that ran but failed (constraint violation) shows its ORA error with the last step.
  explain.render(step, player.index === 0 ? model.doc.notices || [] : [], isAtEnd(player) ? model.doc.error || null : null);
  editor.highlight(step.sqlRange || null, "step");
  controls.update(player, true);
  if (!$("view-schema").hidden) erd.render(model, player.index);
  const actual = model.doc.dml ? model.doc.dml.rowsAffected : model.doc.result ? model.doc.result.rowCount : null;
  prediction.update(isAtEnd(player), actual);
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
  if (schema && app.model) erd.render(app.model, stepless() ? -1 : app.player.index);
  else if (!schema && app.model && !stepless() && remember) render({ instant: true });
}

/** Error documents without steps (parse/semantic errors): nothing to play. */
function stepless() {
  return Boolean(app.model?.doc.error) && app.model.doc.steps.length === 0;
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

/** "Ausführen": replay the loaded example, or find a demo example with the same SQL. */
async function run() {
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
    setQueryStatus(i18n.t("query.backendNeeded"), "is-warn");
    return;
  }
  $("example-select").value = match.file;
  await loadExample(match.file);
  setQueryStatus(i18n.t("query.matchedExample", { title: match.title }), "is-ok");
  dispatch({ type: "play" });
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
