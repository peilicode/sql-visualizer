// Page layout the student can change: collapse panels, drag the stage | table splitter, drag the height of
// the SQL editor. Everything also works with the keyboard and is kept in localStorage.
import {
  EDITOR, LAYOUT_KEY, PANELS, SPLIT, gridMode, parseLayout, serializeLayout, toggled, withEditorHeight, withSplit,
} from "../core/layout-prefs.js";

/**
 * storage: {read(key), write(key, value)}; onChange(): called after the stage width may have changed
 * (the app re-renders the stage and the schema view).
 */
export function createLayoutView(i18n, storage, { onChange }) {
  const $ = (id) => document.getElementById(id);
  const app = document.querySelector("main.app");
  const splitter = $("split-handle");
  const handle = $("editor-handle");
  const editor = document.querySelector(".editor");
  let layout = parseLayout(storage.read(LAYOUT_KEY));
  let frame = 0;

  const save = () => storage.write(LAYOUT_KEY, serializeLayout(layout));
  const changed = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => onChange());
  };

  function apply() {
    for (const p of PANELS) {
      const panel = document.querySelector(`[data-panel="${p}"]`);
      const btn = document.querySelector(`[data-panel-toggle="${p}"]`);
      const collapsed = layout.collapsed[p];
      panel.classList.toggle("is-collapsed", collapsed);
      btn.setAttribute("aria-expanded", String(!collapsed));
      const label = i18n.t(collapsed ? "layout.expand" : "layout.collapse", { panel: i18n.t(`layout.panel.${p}`) });
      btn.setAttribute("aria-label", label);
      btn.title = label;
    }
    const mode = gridMode(layout);
    app.classList.toggle("is-stacked", mode === "stacked");
    app.classList.toggle("is-rail", mode === "rail");
    app.style.setProperty("--split", `${layout.split}%`);
    splitter.setAttribute("aria-valuenow", String(layout.split));
    splitter.setAttribute("aria-valuetext", i18n.t("layout.splitValue", { stage: layout.split, table: 100 - layout.split }));
    if (layout.editorHeight) editor.style.setProperty("--editor-min", `${layout.editorHeight}px`);
    else editor.style.removeProperty("--editor-min");
    const h = layout.editorHeight ?? Math.round(editor.getBoundingClientRect().height) ?? EDITOR.min;
    handle.setAttribute("aria-valuenow", String(h));
  }

  // --- collapse
  for (const p of PANELS) {
    document.querySelector(`[data-panel-toggle="${p}"]`).addEventListener("click", () => {
      layout = toggled(layout, p);
      save();
      apply();
      changed();
    });
  }

  // --- splitter (stage | table)
  function setSplit(v) {
    layout = withSplit(layout, v);
    apply();
    changed();
  }
  splitter.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    splitter.classList.add("is-dragging");
  });
  splitter.addEventListener("pointermove", (e) => {
    if (!splitter.hasPointerCapture(e.pointerId)) return;
    const r = app.getBoundingClientRect();
    const pad = Number.parseFloat(getComputedStyle(app).paddingLeft) || 0;
    setSplit(((e.clientX - r.left - pad) / (r.width - 2 * pad)) * 100);
  });
  const endSplit = (e) => {
    if (!splitter.hasPointerCapture(e.pointerId)) return;
    splitter.releasePointerCapture(e.pointerId);
    splitter.classList.remove("is-dragging");
    save();
  };
  splitter.addEventListener("pointerup", endSplit);
  splitter.addEventListener("pointercancel", endSplit);
  splitter.addEventListener("dblclick", () => {
    setSplit(SPLIT.initial);
    save();
  });
  splitter.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -SPLIT.step, ArrowRight: SPLIT.step }[e.key];
    let v = null;
    if (step) v = layout.split + step;
    else if (e.key === "Home") v = SPLIT.min;
    else if (e.key === "End") v = SPLIT.max;
    else if (e.key === "Enter") v = SPLIT.initial;
    if (v === null) return;
    e.preventDefault();
    setSplit(v);
    save();
  });

  // --- editor height
  let dragStart = null;
  function setEditorHeight(h) {
    layout = withEditorHeight(layout, h);
    apply();
  }
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("is-dragging");
    dragStart = { y: e.clientY, h: editor.getBoundingClientRect().height };
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragStart || !handle.hasPointerCapture(e.pointerId)) return;
    setEditorHeight(dragStart.h + (e.clientY - dragStart.y));
  });
  const endHeight = (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    handle.releasePointerCapture(e.pointerId);
    handle.classList.remove("is-dragging");
    dragStart = null;
    save();
  };
  handle.addEventListener("pointerup", endHeight);
  handle.addEventListener("pointercancel", endHeight);
  handle.addEventListener("dblclick", () => {
    setEditorHeight(null);
    save();
  });
  handle.addEventListener("keydown", (e) => {
    const step = { ArrowUp: -EDITOR.step, ArrowDown: EDITOR.step }[e.key];
    if (!step && e.key !== "Enter") return;
    e.preventDefault();
    const now = layout.editorHeight ?? editor.getBoundingClientRect().height;
    setEditorHeight(e.key === "Enter" ? null : now + step);
    save();
  });

  apply();
  return { apply };
}
