// Stage geometry: where props and figure instances sit at a given step. Pure, no DOM.
//
// Vertical zones (top → bottom):
//   shelf (FROM) · one zone per JOIN (houses or pairs on a rope) · sieve band (WHERE)
//   · result zone (SELECT / ORDER BY / FETCH, sort arrow on top) · pit (removed figures)
// Every zone is sized for the most rows it holds at any step, so the stage never jumps.
import { GEOMETRY as G } from "./constants.js";
import { entityOf, isRightOnly, sceneAt } from "./scene.js";
import { entityColor } from "./step-model.js";
import { nameTagText } from "./mapping.js";

/**
 * @param {object} model  from buildModel()
 * @param {number} index  current step
 * @param {{availableWidth?: number}} [opts] width of the visible stage area (px)
 * @returns {{
 *   width:number, height:number,
 *   props: {key:string, type:string, x:number, y:number, w:number, h:number, state:string, stepIndex:number, data?:object}[],
 *   figures: {key:string, entityId:string|null, x:number, y:number, scale:number, zone:string, hidden:boolean,
 *             row:object|null, rowStep:number, pos:number, count:number}[],
 *   chips: {zone:string, x:number, y:number, count:number}[]
 * }}
 */
export function computeLayout(model, index, { availableWidth = Infinity } = {}) {
  const steps = model.steps;
  const nSources = model.sources.length;
  const scenes = steps.map((_, k) => sceneAt(model, k));
  const cellH = G.figH + G.gap;
  const unitW = (n) => n * G.figW + (n - 1) * G.unitGap;
  const cellW = (n) => unitW(n) + G.gap;

  // Width: as many single figures as fit (3 … maxCols), but at least one full joined row.
  const fromCount = scenes.length ? countWithChip(scenes[0]) : 1;
  const fit = Math.floor((availableWidth - 2 * G.pad - 16) / cellW(1));
  const cols1 = Math.min(Math.max(1, fromCount), G.maxCols, Math.max(3, fit));
  // Joined rows are wide: use more of the available width so about 3 of them fit per line.
  const joinW = nSources > 1 ? Math.min(availableWidth - 2 * G.pad, 3 * cellW(nSources) + 16) : 0;
  const innerW = Math.max(Math.min(G.minInnerWidth, availableWidth - 2 * G.pad), cols1 * cellW(1) + 16, cellW(nSources) + 16, joinW);
  const width = innerW + 2 * G.pad;
  const colsFor = (n) => (n === 1 ? cols1 : Math.max(1, Math.floor((innerW - 16) / cellW(n))));
  const rowsFor = (count, n) => Math.max(1, Math.ceil(count / colsFor(n)));
  const state = (at) => (at === index ? "active" : at < index ? "done" : "upcoming");
  // A zone whose step is over shrinks to a labelled strip, so the stage stays short (phones, 3 tables).
  const stripH = G.labelH + 8;
  const isFinished = (at) => at < index;

  const props = [];
  const zoneTop = {};      // zone -> y of the first figure row
  const houseLayouts = {}; // step -> packed houses
  let y = G.pad;

  // --- Shelf (FROM)
  const shelfH = isFinished(0) ? stripH : G.labelH + rowsFor(fromCount, 1) * cellH + 8;
  props.push({ key: "shelf", type: "shelf", x: G.pad, y, w: innerW, h: shelfH, state: state(0), stepIndex: 0 });
  zoneTop.shelf = y + G.labelH;
  y += shelfH + G.zoneGap / 2;

  // --- JOIN zones (one per JOIN step)
  steps.forEach((step, k) => {
    if (step.clause !== "JOIN") return;
    const n = step.rows[0]?.entities.length || 2;
    const zone = `join${k}`;
    const zoneAt = props.length; // the zone background goes before its houses (paint order)
    let h;
    if (isFinished(k)) {
      h = stripH;
    } else if (model.houseSteps.has(k)) {
      const houses = packHouses(model, k, scenes[k], innerW, n - 1, cellW, cellH);
      houseLayouts[k] = houses;
      h = G.labelH + houses.height + 8;
      for (const house of houses.list) {
        props.push({
          key: `house:${k}:${house.id}`, type: "house",
          x: G.pad + 8 + house.x, y: y + G.labelH + house.y, w: house.w, h: house.h,
          state: house.gone && index >= k ? "gone" : state(k), stepIndex: k,
          data: { label: house.label, color: house.color, isNull: house.isNull },
        });
      }
    } else {
      h = G.labelH + rowsFor(countWithChip(scenes[k]), n) * cellH + 8;
    }
    props.splice(zoneAt, 0, { key: zone, type: "joinzone", x: G.pad, y, w: innerW, h, state: state(k), stepIndex: k });
    zoneTop[zone] = y + G.labelH;
    y += h + G.zoneGap / 2;
  });

  // --- Sieve (WHERE)
  const whereAt = steps.findIndex((s) => s.clause === "WHERE");
  if (whereAt >= 0) {
    props.push({ key: "sieve", type: "sieve", x: G.pad, y, w: innerW, h: G.sieveH, state: state(whereAt), stepIndex: whereAt });
    y += G.sieveH + G.zoneGap / 2;
  }

  // --- Result zone
  const selectAt = steps.findIndex((s) => s.clause === "SELECT");
  const orderAt = steps.findIndex((s) => s.clause === "ORDER_BY");
  const fetchAt = steps.findIndex((s) => s.clause === "FETCH");
  const resultSteps = steps.map((_, k) => k).filter((k) => scenes[k].zone === "result");
  const resultCount = Math.max(1, ...resultSteps.map((k) => countWithChip(scenes[k])));
  const arrowH = orderAt >= 0 ? G.arrowH : 0;
  const resultRows = rowsFor(resultCount, nSources);
  const resultH = G.labelH + arrowH + resultRows * cellH + 8;
  const resultAt = selectAt >= 0 ? selectAt : Math.min(1, steps.length - 1);
  props.push({ key: "result", type: "result", x: G.pad, y, w: innerW, h: resultH, state: state(resultAt), stepIndex: resultAt });
  if (orderAt >= 0) {
    const key = steps[orderAt].detail?.sortKeys?.[0];
    props.push({
      key: "arrow", type: "arrow", x: G.pad + 8, y: y + G.labelH,
      w: Math.min(innerW - 16, colsFor(nSources) * cellW(nSources)), h: arrowH,
      state: state(orderAt), stepIndex: orderAt, data: { direction: key?.direction || "ASC", label: key?.label || "" },
    });
  }
  zoneTop.result = y + G.labelH + arrowH;
  y += resultH + G.zoneGap / 2;

  // --- Pit
  const pitCount = Math.max(0, ...scenes.map((sc) => sc.removed.length + (sc.hiddenRemoved > 0 ? 1 : 0)));
  const pitCellW = G.figW * G.pitScale + 6;
  const pitCellH = G.figH * G.pitScale + 6;
  const pitCols = Math.max(1, Math.floor((innerW - 16) / pitCellW) - 1);
  const pitTop = y + G.labelH;
  if (pitCount > 0) {
    const pitH = G.labelH + Math.max(1, Math.ceil(pitCount / pitCols)) * pitCellH + 8;
    props.push({ key: "pit", type: "pit", x: G.pad, y, w: innerW, h: pitH, state: "done", stepIndex: -1 });
    y += pitH;
  }
  const height = y + G.pad;

  // --- Figures of the current step
  const sc = scenes[index];
  const figures = [];
  const place = (key, x, yy, extra) => figures.push({
    key, entityId: entityOf(key), x, y: yy, scale: 1, zone: sc.zone, hidden: false, count: 1, ...extra,
  });

  if (houseLayouts[index]) {
    const top = zoneTop[sc.zone];
    for (const house of houseLayouts[index].list) {
      house.units.forEach((u, i) => {
        const childN = u.instances.length - 1;
        const hx = G.pad + 8 + house.x + G.housePad + (i % house.cols) * cellW(childN);
        const hy = top + house.y + G.houseRoof + Math.floor(i / house.cols) * cellH;
        u.instances.forEach((key, p) => {
          if (p === childN) {
            // The parent row is the house itself; its figure waits (hidden) under the roof.
            place(key, G.pad + 8 + house.x + house.w / 2 - G.figW / 2, top + house.y,
              { hidden: true, row: u.row, rowStep: index, pos: p });
          } else {
            place(key, hx + p * (G.figW + G.unitGap), hy, { row: u.row, rowStep: index, pos: p });
          }
        });
      });
    }
  } else {
    const n = sc.zone === "shelf" ? 1 : sc.units[0]?.instances.length || nSources;
    const cols = colsFor(n);
    const top = zoneTop[sc.zone];
    sc.units.forEach((u, i) => {
      const ux = G.pad + 8 + (i % cols) * cellW(n);
      const uy = top + Math.floor(i / cols) * cellH;
      u.instances.forEach((key, p) => place(key, ux + p * (G.figW + G.unitGap), uy, { row: u.row, rowStep: index, pos: p }));
      if (u.instances.length > 1) {
        props.push({ key: `rope:${u.row.rowId}`, type: "rope", x: ux + G.figW / 2, y: uy + 46, w: unitW(n) - G.figW, h: 4, state: "active", stepIndex: index });
      }
    });
  }

  sc.removed.forEach((key, i) => {
    const last = sc.lastRow.get(key);
    figures.push({
      key, entityId: entityOf(key), x: G.pad + 8 + (i % pitCols) * pitCellW, y: pitTop + Math.floor(i / pitCols) * pitCellH,
      scale: G.pitScale, zone: "pit", hidden: false, count: 1, row: last.row, rowStep: last.step, pos: last.pos,
    });
  });

  // "×n" marker: in how many rows of this step the entity occurs (shown once: on the original, else the first copy)
  const occurs = new Map();
  for (const r of steps[index].rows) {
    if (r.status === "removed") continue;
    for (const e of new Set(r.entities)) if (e) occurs.set(e, (occurs.get(e) || 0) + 1);
  }
  const marked = new Set();
  const onStage = figures.filter((f) => !f.hidden && f.zone !== "pit" && f.entityId && (occurs.get(f.entityId) || 0) > 1);
  for (const f of [...onStage.filter((x) => x.key.endsWith("~0")), ...onStage]) {
    if (marked.has(f.entityId)) continue;
    marked.add(f.entityId);
    f.count = occurs.get(f.entityId);
  }

  // FETCH cut line: after the n-th slot in the result zone
  if (fetchAt >= 0) {
    const keep = steps[fetchAt].detail?.fetch?.rows ?? 0;
    const after = Math.min(keep, colsFor(nSources));
    props.push({
      key: "cut", type: "cut", x: G.pad + 8 + after * cellW(nSources) - G.gap / 2, y: zoneTop.result - 6, w: 2, h: resultRows * cellH,
      state: state(fetchAt), stepIndex: fetchAt, data: { rows: keep },
    });
  }

  // "+N weitere" chips
  const chips = [];
  if (sc.hiddenActive > 0) {
    if (houseLayouts[index]) {
      const hl = houseLayouts[index];
      chips.push({ zone: sc.zone, x: G.pad + 8 + Math.min(hl.lastLineEnd, innerW - 120), y: zoneTop[sc.zone] + hl.height - cellH / 2, count: sc.hiddenActive });
    } else {
      const n = sc.zone === "shelf" ? 1 : sc.units[0]?.instances.length || nSources;
      const cols = colsFor(n);
      const slot = sc.units.length;
      chips.push({
        zone: sc.zone, x: G.pad + 8 + (slot % cols) * cellW(n),
        y: zoneTop[sc.zone] + Math.floor(slot / cols) * cellH + G.figH / 3, count: sc.hiddenActive,
      });
    }
  }
  if (sc.hiddenRemoved > 0 && pitCount > 0) {
    const i = sc.removed.length;
    chips.push({ zone: "pit", x: G.pad + 8 + (i % pitCols) * pitCellW, y: pitTop + Math.floor(i / pitCols) * pitCellH + 8, count: sc.hiddenRemoved });
  }

  return { width, height, props, figures, chips };
}

function countWithChip(sc) {
  return sc.units.length + (sc.hiddenActive > 0 ? 1 : 0);
}

/**
 * Houses for a FK join step: one per parent row (+ a dashed NULL house for rows without partner),
 * packed left to right, wrapping at the zone width. A house holds the joined rows' earlier figures.
 */
function packHouses(model, k, scene, innerW, childN, cellW, cellH) {
  const lineage = model.lineage[k];
  const visible = model.visible[k];
  const groups = new Map(); // parent entity id | "null" -> units
  for (const p of scene.houses.parents) groups.set(p, []);
  for (const u of scene.units) {
    const id = u.row.entities[u.row.entities.length - 1] || "null";
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(u); // right-only rows (RIGHT/FULL): the house holds a NULL placeholder
  }
  const gone = new Set();
  for (const r of lineage.rows) {
    if (r.row.status === "removed" && isRightOnly(r.row) && visible.has(r.row.rowId)) {
      const p = r.row.entities[r.row.entities.length - 1];
      if ((groups.get(p) || []).length === 0) gone.add(p);
    }
  }
  if (groups.has("null")) { // NULL house last
    const units = groups.get("null");
    groups.delete("null");
    groups.set("null", units);
  }

  const gap = 12;
  const childCell = cellW(childN);
  const maxCols = Math.max(1, Math.floor((innerW - 16 - 2 * G.housePad + G.gap) / childCell));
  const list = [];
  let x = 0;
  let yy = 0;
  let lineH = 0;
  for (const [id, units] of groups) {
    const cols = Math.min(maxCols, Math.max(1, units.length));
    const rows = Math.max(1, Math.ceil(units.length / cols));
    const w = 2 * G.housePad + cols * childCell - G.gap;
    const h = G.houseRoof + rows * cellH + G.housePad;
    if (x > 0 && x + w > innerW - 16) {
      x = 0;
      yy += lineH + gap;
      lineH = 0;
    }
    const entity = id === "null" ? null : model.doc.entities[id];
    list.push({
      id, x, y: yy, w, h, cols, units, gone: gone.has(id), isNull: id === "null",
      label: entity ? nameTagText(entity, model.looks.get(entity.table)) : null,
      color: entity ? entityColor(model, entity) : "null",
    });
    x += w + gap;
    lineH = Math.max(lineH, h);
  }
  return { list, height: yy + lineH, lastLineEnd: x };
}
