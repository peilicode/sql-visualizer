// Page layout the student chose: collapsed panels, stage/table split, editor height. Pure, no DOM;
// the UI keeps it in localStorage.

export const LAYOUT_KEY = "sqlbuehne.layout.v1";
export const PANELS = ["query", "stage", "explain", "table"];
export const SPLIT = { min: 30, max: 80, initial: 80, step: 2 };        // stage width in % (rest: table)
export const EDITOR = { min: 100, max: 600, initial: null, step: 20 };  // minimum editor height in px

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function defaultLayout() {
  return { split: SPLIT.initial, editorHeight: EDITOR.initial, collapsed: Object.fromEntries(PANELS.map((p) => [p, false])) };
}

/** Layout from stored text; unknown or broken values fall back to the defaults. */
export function parseLayout(text) {
  const out = defaultLayout();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    return out;
  }
  if (!data || typeof data !== "object") return out;
  if (Number.isFinite(data.split)) out.split = clamp(Math.round(data.split), SPLIT.min, SPLIT.max);
  if (Number.isFinite(data.editorHeight)) out.editorHeight = clamp(Math.round(data.editorHeight), EDITOR.min, EDITOR.max);
  for (const p of PANELS) out.collapsed[p] = data.collapsed?.[p] === true;
  return out;
}

export const serializeLayout = (layout) => JSON.stringify(layout);

export const withSplit = (layout, split) => ({ ...layout, split: clamp(Math.round(split), SPLIT.min, SPLIT.max) });

export const withEditorHeight = (layout, h) =>
  ({ ...layout, editorHeight: h === null ? null : clamp(Math.round(h), EDITOR.min, EDITOR.max) });

export const toggled = (layout, panel) =>
  ({ ...layout, collapsed: { ...layout.collapsed, [panel]: !layout.collapsed[panel] } });

/**
 * Which grid the page uses: "split" (stage | table side by side), "rail" (the collapsed table is a narrow
 * strip on the right, so it can be opened again where it was) or "stacked" (one column: stage and
 * explanation are both collapsed to their title bars).
 */
export function gridMode(layout) {
  const c = layout.collapsed;
  if (c.stage && c.explain) return "stacked";
  return c.table ? "rail" : "split";
}
