// Stage geometry: where props and figures sit at a given step. Pure, no DOM.
//
// Vertical zones (top → bottom):
//   shelf (FROM)  ·  sieve band (WHERE, only if present)  ·  result zone
//   (SELECT / ORDER BY / FETCH, sort arrow above it)  ·  pit (removed figures)
import { GEOMETRY as G } from "./constants.js";
import { figurePositions } from "./step-model.js";

/**
 * @param {{availableWidth?: number}} [opts] width of the visible stage area (px)
 * @returns {{
 *   width:number, height:number,
 *   props: {type:string, x:number, y:number, w:number, h:number, state:"active"|"done"|"upcoming", stepIndex:number, data?:object}[],
 *   figures: {id:string, x:number, y:number, scale:number, zone:string, row:object, rowStep:number}[],
 *   chips: {zone:string, x:number, y:number, count:number}[]
 * }}
 */
export function computeLayout(model, index, { availableWidth = Infinity } = {}) {
  const steps = model.steps;
  const n = Math.max(1, model.sample.length);
  const cellW = G.figW + G.gap;
  const cellH = G.figH + G.gap;
  // Figures per row: as many as fit (phones: fewer), between 3 and maxCols.
  const fit = Math.floor((availableWidth - 2 * G.pad - 16) / cellW);
  const cols = Math.min(n, G.maxCols, Math.max(3, fit));
  // Size each zone for the most figures it holds at any step (+1 slot for a "+N" chip).
  const all = steps.map((_, k) => figurePositions(model, k));
  const rowsFor = (count) => Math.max(1, Math.ceil(count / cols));
  const shelfRows = rowsFor(all.length ? all[0].activeCount + (all[0].hiddenActive > 0 ? 1 : 0) : n);
  const resultRows = rowsFor(Math.max(1, ...all.slice(1).map((p) => p.activeCount + (p.hiddenActive > 0 ? 1 : 0))));
  const pitCount = Math.max(0, ...all.map((p) => p.removedCount + (p.hiddenRemoved > 0 ? 1 : 0)));
  const innerW = Math.max(Math.min(G.minInnerWidth, availableWidth - 2 * G.pad), cols * cellW + 16);
  const width = innerW + 2 * G.pad;

  const idx = (clause) => steps.findIndex((s) => s.clause === clause);
  const whereAt = idx("WHERE");
  const selectAt = idx("SELECT");
  const orderAt = idx("ORDER_BY");
  const fetchAt = idx("FETCH");
  const state = (at) => (at === index ? "active" : at < index ? "done" : "upcoming");

  let y = G.pad;
  const props = [];

  // Shelf (FROM)
  const shelfH = G.labelH + shelfRows * cellH + 8;
  props.push({ type: "shelf", x: G.pad, y, w: innerW, h: shelfH, state: state(0), stepIndex: 0 });
  const shelfTop = y + G.labelH;
  y += shelfH + G.zoneGap / 2;

  // Sieve (WHERE)
  if (whereAt >= 0) {
    props.push({ type: "sieve", x: G.pad, y, w: innerW, h: G.sieveH, state: state(whereAt), stepIndex: whereAt });
    y += G.sieveH + G.zoneGap / 2;
  }

  // Result zone (SELECT …), with sort arrow on top
  const arrowH = orderAt >= 0 ? G.arrowH : 0;
  const resultH = G.labelH + arrowH + resultRows * cellH + 8;
  const resultAt = selectAt >= 0 ? selectAt : Math.min(1, steps.length - 1);
  props.push({ type: "result", x: G.pad, y, w: innerW, h: resultH, state: state(resultAt), stepIndex: resultAt });
  if (orderAt >= 0) {
    const key = steps[orderAt].detail?.sortKeys?.[0];
    props.push({
      type: "arrow", x: G.pad + 8, y: y + G.labelH, w: Math.min(innerW - 16, cols * cellW), h: arrowH,
      state: state(orderAt), stepIndex: orderAt,
      data: { direction: key?.direction || "ASC", label: key?.label || "" },
    });
  }
  const resultTop = y + G.labelH + arrowH;
  y += resultH + G.zoneGap / 2;

  // Pit (removed rows)
  const anyRemoved = steps.some((s) => s.rows.some((r) => r.status === "removed"));
  const pitCellW = G.figW * G.pitScale + 6;
  const pitCellH = G.figH * G.pitScale + 6;
  const pitCols = Math.max(1, Math.floor((innerW - 16) / pitCellW) - 1);
  const pitRows = Math.max(1, Math.ceil(pitCount / pitCols));
  const pitTop = y + G.labelH;
  if (anyRemoved) {
    const pitH = G.labelH + pitRows * pitCellH + 8;
    props.push({ type: "pit", x: G.pad, y, w: innerW, h: pitH, state: "done", stepIndex: -1 });
    y += pitH;
  }
  const height = y + G.pad;

  // Figures
  const pos = all[index];
  const slotXY = (top, slot) => ({
    x: G.pad + 8 + (slot % cols) * cellW,
    y: top + Math.floor(slot / cols) * cellH,
  });
  const figures = [];
  for (const [id, p] of pos.figures) {
    let xy;
    let scale = 1;
    if (p.zone === "pit") {
      xy = { x: G.pad + 8 + (p.slot % pitCols) * pitCellW, y: pitTop + Math.floor(p.slot / pitCols) * pitCellH };
      scale = G.pitScale;
    } else {
      xy = slotXY(p.zone === "shelf" ? shelfTop : resultTop, p.slot);
    }
    figures.push({ id, ...xy, scale, zone: p.zone, row: p.row, rowStep: p.rowStep });
  }

  // FETCH cut line: after the n-th slot in the result zone
  if (fetchAt >= 0) {
    const keep = steps[fetchAt].detail?.fetch?.rows ?? 0;
    const after = Math.min(keep, cols);
    props.push({
      type: "cut", x: G.pad + 8 + after * cellW - G.gap / 2, y: resultTop - 6, w: 2, h: resultRows * cellH,
      state: state(fetchAt), stepIndex: fetchAt, data: { rows: keep },
    });
  }

  // "+N weitere" chips
  const chips = [];
  if (pos.hiddenActive > 0) {
    const s = slotXY(pos.zone === "shelf" ? shelfTop : resultTop, pos.activeCount);
    chips.push({ zone: pos.zone, x: s.x, y: s.y + G.figH / 3, count: pos.hiddenActive });
  }
  if (pos.hiddenRemoved > 0 && anyRemoved) {
    chips.push({
      zone: "pit",
      x: G.pad + 8 + (pos.removedCount % pitCols) * pitCellW,
      y: pitTop + Math.floor(pos.removedCount / pitCols) * pitCellH + 8,
      count: pos.hiddenRemoved,
    });
  }

  return { width, height, props, figures, chips };
}
