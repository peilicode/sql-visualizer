// Zoom arithmetic for the schema view (ERD). Pure, no DOM.

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2.5;
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];

export const clampZoom = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number.isFinite(z) ? z : 1));

const pct = (z) => Math.round(z * 100);

/** Next step up (dir 1) or down (dir -1) from z; compared as shown (whole percent), so a click always changes the display. */
export function stepZoom(z, dir) {
  if (dir > 0) return STEPS.find((s) => pct(s) > pct(z)) ?? ZOOM_MAX;
  return [...STEPS].reverse().find((s) => pct(s) < pct(z)) ?? ZOOM_MIN;
}

/** Zoom that makes content of width contentW fit into availW (never enlarges beyond 100 %). */
export function fitZoom(contentW, availW) {
  if (!(contentW > 0) || !(availW > 0)) return 1;
  return clampZoom(Math.min(1, availW / contentW));
}

/**
 * New scroll position so that the content point under the pointer stays under the pointer.
 * scroll: current scrollLeft/Top; pointer: position inside the viewport; z0 → z1: old and new zoom.
 */
export function scrollAfterZoom(scroll, pointer, z0, z1) {
  return Math.max(0, ((scroll + pointer) / z0) * z1 - pointer);
}
