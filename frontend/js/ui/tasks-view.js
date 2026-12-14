// Tasks panel: choose a task, read it, show the hint, check ("Prüfen"), show the solution, progress.
// The app decides what the buttons do (demo vs. backend); this view only renders.
import { el, renderParts } from "./dom.js";
import { countSolved, isSolved } from "../core/tasks.js";

export function createTasksView(i18n, { onSelect, onCheck, onSolution, onReset }) {
  const $ = (id) => document.getElementById(id);
  const panel = $("tasks-panel");
  const select = $("task-select");
  const card = $("task-card");
  const meta = $("task-meta");
  const text = $("task-text");
  const hint = $("task-hint");
  const btnHint = $("task-hint-btn");
  const btnCheck = $("task-check");
  const btnSolution = $("task-solution");
  const feedback = $("task-feedback");
  const progressText = $("task-progress");
  let list = [];

  select.addEventListener("change", () => onSelect(select.value || null));
  btnCheck.addEventListener("click", () => onCheck());
  btnSolution.addEventListener("click", () => onSolution());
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
    const groups = new Map();
    for (const e of entries) {
      if (!groups.has(e.set.id)) {
        groups.set(e.set.id, el("optgroup", { label: e.set.title }));
        select.append(groups.get(e.set.id));
      }
      groups.get(e.set.id).append(el("option", { value: e.key }));
    }
    select.value = entries.some((e) => e.key === keep) ? keep : "";
    panel.hidden = entries.length === 0;
    refresh(progress);
  }

  /** Re-label the options (tick for solved tasks; the word "gelöst" for screen readers) and the counter. */
  function refresh(progress) {
    for (const opt of select.querySelectorAll("option[value]:not([value=''])")) {
      const e = list.find((x) => x.key === opt.value);
      const solved = isSolved(progress, e.key);
      opt.textContent = `${solved ? "✓ " : ""}${e.task.title}${solved ? ` (${i18n.t("tasks.solved")})` : ""}`;
    }
    const c = countSolved(progress, list);
    progressText.textContent = i18n.t("tasks.progress", c);
  }

  /** Show one task (entry) or none. */
  function show(entry) {
    select.value = entry ? entry.key : "";
    card.hidden = !entry;
    clearFeedback();
    if (!entry) return;
    const { task } = entry;
    const what = task.kind === "SELECT"
      ? i18n.t(task.check?.ordered ? "tasks.orderCounts" : "tasks.orderFree")
      : i18n.t("tasks.dmlChecked", { table: task.check?.table ?? "" });
    meta.textContent = `${task.topic ? `${task.topic} · ` : ""}${what}`;
    text.textContent = task.text;
    hint.textContent = task.hint || "";
    hint.hidden = true;
    btnHint.hidden = !task.hint;
    btnHint.setAttribute("aria-expanded", "false");
    btnHint.textContent = i18n.t("tasks.showHint");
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

  return { setTasks, refresh, show, setSolution, setBusy, showMessage, showResult, clearFeedback };
}
