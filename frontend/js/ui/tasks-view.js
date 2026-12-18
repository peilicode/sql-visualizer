// Task mode of the Abfrage panel: choose a task, read it with its tables, hint, check ("Prüfen"),
// solution, progress. The app decides what the buttons do (demo vs. backend); this view only renders.
import { el, renderParts } from "./dom.js";
import { countSolved, isSolved, schemaSummary } from "../core/tasks.js";
import { TOPICS, groupByTopic } from "../core/examples.js";

const OPEN_TABLES_MAX = 4; // more tables: the list starts collapsed

/** datasetName(set): short name in front of each task, e.g. "Schule". */
export function createTasksView(i18n, { onSelect, onCheck, onSolution, onSchema, onReset, datasetName = (set) => set.title }) {
  const $ = (id) => document.getElementById(id);
  const select = $("task-select");
  const card = $("task-card");
  const meta = $("task-meta");
  const text = $("task-text");
  const schema = $("task-schema");
  const hint = $("task-hint");
  const btnHint = $("task-hint-btn");
  const btnCheck = $("task-check");
  const btnSchema = $("task-schema-btn");
  const btnSolution = $("task-solution");
  const feedback = $("task-feedback");
  const progressText = $("task-progress");
  let list = [];

  select.addEventListener("change", () => onSelect(select.value || null));
  btnCheck.addEventListener("click", () => onCheck());
  btnSolution.addEventListener("click", () => onSolution());
  btnSchema.addEventListener("click", () => onSchema());
  $("task-reset").addEventListener("click", () => onReset());
  btnHint.addEventListener("click", () => {
    hint.hidden = !hint.hidden;
    btnHint.setAttribute("aria-expanded", String(!hint.hidden));
    btnHint.textContent = i18n.t(hint.hidden ? "tasks.showHint" : "tasks.hideHint");
  });

  /** entries: flat list from flattenTasks(). */
  function setTasks(entries, progress) {
    list = entries;
    const keep = select.value;
    select.replaceChildren(el("option", { value: "", text: i18n.t("tasks.none") }));
    // grouped by topic (same topics as the examples); free text from a teacher's own set goes to "Sonstige"
    for (const group of groupByTopic(entries, (e) => e.task.topic)) {
      select.append(el("optgroup", { label: i18n.t(`topic.${group.topic}`) },
        group.items.map((e) => el("option", { value: e.key }))));
    }
    select.value = entries.some((e) => e.key === keep) ? keep : "";
    refresh(progress);
  }

  /** Re-label the options (tick for solved tasks; the word "gelöst" for screen readers) and the counter. */
  function refresh(progress) {
    for (const opt of select.querySelectorAll("option[value]:not([value=''])")) {
      const e = list.find((x) => x.key === opt.value);
      const solved = isSolved(progress, e.key);
      const title = i18n.t("examples.entry", { dataset: datasetName(e.set), title: e.task.title });
      opt.textContent = `${solved ? "✓ " : ""}${title}${solved ? ` (${i18n.t("tasks.solved")})` : ""}`;
    }
    progressText.textContent = i18n.t("tasks.progress", countSolved(progress, list));
  }

  /** Show one task (entry) or none. */
  function show(entry) {
    select.value = entry ? entry.key : "";
    card.hidden = !entry;
    btnCheck.disabled = !entry;
    clearFeedback();
    if (!entry) return;
    const { task } = entry;
    const what = task.kind === "SELECT"
      ? i18n.t(task.check?.ordered ? "tasks.orderCounts" : "tasks.orderFree")
      : i18n.t("tasks.dmlChecked", { table: task.check?.table ?? "" });
    const topic = TOPICS.includes(task.topic) ? i18n.t(`topic.${task.topic}`) : task.topic;
    meta.textContent = `${topic ? `${topic} · ` : ""}${what}`;
    text.textContent = task.text;
    hint.textContent = task.hint || "";
    hint.hidden = true;
    btnHint.hidden = !task.hint;
    btnHint.setAttribute("aria-expanded", "false");
    btnHint.textContent = i18n.t("tasks.showHint");
    btnSchema.hidden = !(entry.set.tables || []).length;
  }

  /**
   * Tables of the task set. tables: structure (schema.tables format) or null if only the names are known;
   * names: table names of the set; missing: names not found in the student's schema; note: extra text.
   */
  function showSchema({ tables = null, names = [], missing = [], note = null }) {
    if (!names.length) {
      schema.replaceChildren();
      return;
    }
    const items = tables
      ? schemaSummary(tables).map((t) => el("li", {}, [
        el("code", { text: t.name }), " ",
        t.columns.map((c) => {
          const flags = [c.pk ? i18n.t("tasks.schemaPk") : null, c.ref ? `→ ${c.ref}` : null].filter(Boolean);
          return `${c.name}${flags.length ? ` (${flags.join(", ")})` : ""}`;
        }).join(", "),
      ]))
      : names.map((n) => el("li", {}, [el("code", { text: n })]));
    const details = el("details", { open: names.length <= OPEN_TABLES_MAX }, [
      el("summary", { text: i18n.t("tasks.schemaTables", { count: names.length }) }),
      el("ul", { class: "task-tables" }, items),
      missing.length ? el("p", { class: "task-missing", text: i18n.t("tasks.schemaMissing", { tables: missing.join(", ") }) }) : null,
      note ? el("p", { class: "hint-small", text: note }) : null,
    ]);
    schema.replaceChildren(details);
  }

  /** mode: "watch" (demo, recorded), "show" (backend), or null (hidden); enabled: false until the first check. */
  function setSolution(mode, enabled) {
    btnSolution.hidden = !mode;
    btnSolution.disabled = !enabled;
    if (mode) btnSolution.textContent = i18n.t(mode === "watch" ? "tasks.solutionWatch" : "tasks.solutionShow");
    btnSolution.title = mode && !enabled ? i18n.t("tasks.solutionAfterCheck") : "";
  }

  function setBusy(busy) {
    btnCheck.disabled = busy;
    select.disabled = busy;
  }

  function clearFeedback() {
    feedback.replaceChildren();
    feedback.className = "task-feedback";
  }

  function showMessage(textValue, cls = "") {
    feedback.replaceChildren(el("p", { text: textValue }));
    feedback.className = `task-feedback ${cls}`;
  }

  /** Result of /api/tasks/check: {correct, messages:[{key, params}], examples?}. */
  function showResult(res, dml) {
    const items = (res.messages || []).map((m) => el("li", {}, [renderParts(i18n.parts(m.key, m.params || {}))]));
    const children = [el("ul", { class: "task-messages" }, items)];
    const ex = res.examples;
    if (ex) {
      if (ex.missing) children.push(exampleTable(ex.columns, ex.missing, i18n.t(dml ? "tasks.examples.expected" : "tasks.examples.missing")));
      if (ex.extra) children.push(exampleTable(ex.columns, ex.extra, i18n.t(dml ? "tasks.examples.yours" : "tasks.examples.extra")));
    }
    feedback.replaceChildren(...children);
    feedback.className = `task-feedback ${res.correct ? "is-ok" : "is-warn"}`;
  }

  function exampleTable(columns, rows, caption) {
    return el("div", { class: "table-wrap task-examples" }, [
      el("table", { class: "result" }, [
        el("caption", { text: caption }),
        el("thead", {}, [el("tr", {}, columns.map((c) => el("th", { scope: "col", text: c })))]),
        el("tbody", {}, rows.map((r) => el("tr", {}, r.map((v) =>
          el("td", {}, [v === null ? el("span", { class: "null", text: i18n.t("value.null") }) : v]))))),
      ]),
    ]);
  }

  return { setTasks, refresh, show, showSchema, setSolution, setBusy, showMessage, showResult, clearFeedback };
}
