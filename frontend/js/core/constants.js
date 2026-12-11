// Central tuning knobs. Pure data, no DOM.

/** Max. figures drawn per stage; further rows are summarised in a "+N weitere" chip. */
export const FIGURE_LIMIT = 15;

/** Max. distinct body colours; further values share the neutral "andere" colour. */
export const MAX_COLORS = 6;

/** Auto-play: time per step at speed 1 (ms). */
export const STEP_DURATION_MS = 2200;

/** Selectable playback speeds. */
export const SPEEDS = [0.5, 1, 1.5, 2];

/** CSS transition durations at speed 1 (ms); scaled by speed in the UI. */
export const MOVE_MS = 900;
export const FADE_MS = 700;

/** Stage geometry (px). */
export const GEOMETRY = {
  figW: 72,          // figure cell width (figure + name tag)
  figH: 100,         // figure cell height
  gap: 10,
  pad: 20,
  maxCols: 8,        // figures per row
  minInnerWidth: 520,
  labelH: 26,        // space for a prop label above a zone
  zoneGap: 26,
  sieveH: 40,
  arrowH: 40,
  pitScale: 0.6,
};

/** Locale parameters rendered as code (monospace) in explanations. */
export const CODE_PARAMS = ["condition", "keys", "columns", "table", "token", "column"];
