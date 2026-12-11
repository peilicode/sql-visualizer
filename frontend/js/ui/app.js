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
};

const stage = createStageView($("stage"), $("legend"), i18n);
const table = createTableView($("table-wrap"), i18n);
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
    if (app.model && !app.model.doc.error) render({ instant: true });
  }, 150);
});
$("run-btn").addEventListener("click", run);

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
    if (first.file === hashFile && n > 1 && app.model && !app.model.doc.error) {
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

  if (doc.error) {
    stage.showError();
    table.clear();
    explain.showError(doc.error);
    controls.setup([]);
    controls.update(app.player, false);
    editor.highlight(doc.error.sqlRange, "error");
    prediction.setEnabled(false);
    return;
  }
  prediction.setEnabled(true);
  stage.reset(app.model);
  stage.setSpeed(app.player.speed, MOVE_MS, FADE_MS);
  controls.setup(app.model.steps);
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
  if (!app.model || app.model.doc.error) return;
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
  explain.render(step, player.index === 0 ? model.doc.notices || [] : []);
  editor.highlight(step.sqlRange, "step");
  controls.update(player, true);
  prediction.update(isAtEnd(player), model.doc.result ? model.doc.result.rowCount : null);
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
    if (app.model && !app.model.doc.error) {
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
