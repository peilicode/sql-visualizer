// Stage geometry: where props and figure instances sit at a given step. Pure, no DOM.
//
// Vertical zones (top → bottom):
//   shelf (FROM) · one zone per JOIN (houses or pairs on a rope) · sieve band (WHERE)
//   · basket zone (GROUP BY) · gate band (HAVING)
//   · result zone (SELECT / DISTINCT / ORDER BY / FETCH, sort arrow on top) · pit (removed rows)
// Every zone is sized for the most rows it holds at any step; a zone whose step is over shrinks to
// a labelled strip. From GROUP BY on, a row is a basket with its members' figures as small heads.
import { GEOMETRY as G, MAX_BASKET_HEADS } from "./constants.js";
import { entityOf, isBasket, isRightOnly, sceneAt } from "./scene.js";
import { entityColor } from "./step-model.js";
import { nameTagText } from "./mapping.js";
import { computeDmlLayout } from "./dml-layout.js";

/**
 * @param {object} model  from buildModel()
 * @param {number} index  current step
 * @param {{availableWidth?: number}} [opts] width of the visible stage area (px)
 * @returns {{
 *   width:number, height:number,
 *   props: {key:string, type:string, x:number, y:number, w:number, h:number, state:string, stepIndex:number, data?:object}[],
 *   figures: {key:string, entityId:string|null, kind:"figure"|"basket"|"head", x:number, y:number, scale:number,
 *             zone:string, hidden:boolean, merging:boolean, row:object|null, rowStep:number, pos:number,
 *             count:number, more:number}[],
 *   chips: {zone:string, x:number, y:number, count:number}[]
 * }}
 */
export function computeLayout(model, index, { availableWidth = Infinity } = {}) {
  if (model.dml) return computeDmlLayout(model, index, { availableWidth });
  if (model.doc.statement.kind === "DDL") {
    return { width: Math.min(availableWidth, G.minInnerWidth), height: 0, props: [], figures: [], chips: [] };
  }
  const steps = model.steps;
  const nSources = model.sources.length;
  const scenes = steps.map((_, k) => sceneAt(model, k));
  const groupAt = steps.findIndex((s) => s.clause === "GROUP_BY");
  const unitW = (n) => n * G.figW + (n - 1) * G.unitGap;

  // Width: as many single figures as fit (3 … maxCols), but at least one full joined row / basket.
  const cell1 = G.figW + G.gap;
  const fromCount = scenes.length ? countWithChip(scenes[0]) : 1;
  const fit = Math.floor((availableWidth - 2 * G.pad - 16) / cell1);
  const cols1 = Math.min(Math.max(1, fromCount), G.maxCols, Math.max(3, fit));
  // Joined rows are wide: use more of the available width so about 3 of them fit per line.
  const joinW = nSources > 1 ? Math.min(availableWidth - 2 * G.pad, 3 * (unitW(nSources) + G.gap) + 16) : 0;
  const innerW = Math.max(Math.min(G.minInnerWidth, availableWidth - 2 * G.pad), cols1 * cell1 + 16,
    unitW(nSources) + G.gap + 16, groupAt >= 0 ? G.basketW + G.gap + 16 : 0, joinW);
  const width = innerW + 2 * G.pad;

  /** Size of one unit (row) at step k: a basket, a single figure or a joined row of n figures. */
  const dims = (k, n) => {
    if (groupAt >= 0 && k >= groupAt) return { w: G.basketW, h: G.basketH, basket: true };
    return { w: unitW(n), h: G.figH, basket: false };
  };
  const unitsOf = (k) => (scenes[k].zone === "shelf" ? 1 : scenes[k].units[0]?.instances.length
    || steps[k].rows[0]?.entities.length || nSources);
  const colsOf = (d) => (d.w === G.figW && !d.basket ? cols1 : Math.max(1, Math.floor((innerW - 16) / (d.w + G.gap))));
  const gridH = (count, d) => Math.max(1, Math.ceil(count / colsOf(d))) * (d.h + G.gap);
  const stepDims = (k) => dims(k, unitsOf(k));

  const state = (at) => (at === index ? "active" : at < index ? "done" : "upcoming");
  const stripH = G.labelH + 8;
  const isFinished = (at) => at < index;

  const props = [];
  const zoneTop = {};      // zone -> y of the first figure row
  const houseLayouts = {}; // step -> packed houses
  let y = G.pad;

  // --- Shelf (FROM)
  const shelfH = isFinished(0) ? stripH : G.labelH + gridH(fromCount, dims(0, 1)) + 8;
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
      const houses = packHouses(model, k, scenes[k], innerW, n - 1, (m) => unitW(m) + G.gap, G.figH + G.gap);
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
      h = G.labelH + gridH(countWithChip(scenes[k]), dims(k, n)) + 8;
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

  // --- Basket zone (GROUP BY)
  if (groupAt >= 0) {
    const h = isFinished(groupAt) ? stripH : G.labelH + gridH(countWithChip(scenes[groupAt]), dims(groupAt, 1)) + 8;
    props.push({ key: "groups", type: "groupzone", x: G.pad, y, w: innerW, h, state: state(groupAt), stepIndex: groupAt });
    zoneTop.groups = y + G.labelH;
    y += h + G.zoneGap / 2;
  }

  // --- Gate (HAVING)
  const havingAt = steps.findIndex((s) => s.clause === "HAVING");
  if (havingAt >= 0) {
    props.push({ key: "gate", type: "gate", x: G.pad, y, w: innerW, h: G.gateH, state: state(havingAt), stepIndex: havingAt });
    y += G.gateH + G.zoneGap / 2;
  }

  // --- Result zone
  const selectAt = steps.findIndex((s) => s.clause === "SELECT");
  const orderAt = steps.findIndex((s) => s.clause === "ORDER_BY");
  const fetchAt = steps.findIndex((s) => s.clause === "FETCH");
  const resultSteps = steps.map((_, k) => k).filter((k) => scenes[k].zone === "result");
  const resultContentH = Math.max(G.figH + G.gap, ...resultSteps.map((k) => gridH(countWithChip(scenes[k]), stepDims(k))));
  const arrowH = orderAt >= 0 ? G.arrowH : 0;
  const resultH = G.labelH + arrowH + resultContentH + 8;
  const resultAt = selectAt >= 0 ? selectAt : Math.min(1, steps.length - 1);
  props.push({ key: "result", type: "result", x: G.pad, y, w: innerW, h: resultH, state: state(resultAt), stepIndex: resultAt });
  if (orderAt >= 0) {
    const key = steps[orderAt].detail?.sortKeys?.[0];
    const d = stepDims(orderAt);
    props.push({
      key: "arrow", type: "arrow", x: G.pad + 8, y: y + G.labelH,
      w: Math.min(innerW - 16, colsOf(d) * (d.w + G.gap)), h: arrowH,
      state: state(orderAt), stepIndex: orderAt, data: { direction: key?.direction || "ASC", label: key?.label || "" },
    });
  }
  zoneTop.result = y + G.labelH + arrowH;
  y += resultH + G.zoneGap / 2;

  // --- Pit: removed figures and baskets, packed left to right at reduced size
  const pitW = innerW - 16;
  const packPit = (sc) => {
    const pos = new Map();
    let x = 0;
    let line = 0;
    let lineH = 0;
    const items = [...sc.removed, ...(sc.hiddenRemoved > 0 ? ["#chip"] : [])];
    for (const key of items) {
      const basket = isBasket(key);
      const w = (key === "#chip" ? 110 : (basket ? G.basketW : G.figW) * G.pitScale) + 6;
      const h = (basket ? G.basketH : G.figH) * G.pitScale + 6;
      if (x > 0 && x + w > pitW) {
        x = 0;
        line += lineH;
        lineH = 0;
      }
      pos.set(key, { x, y: line });
      x += w;
      lineH = Math.max(lineH, h);
    }
    return { pos, height: line + lineH };
  };
  const pitContentH = Math.max(0, ...scenes.map((sc) => packPit(sc).height));
  const pitTop = y + G.labelH;
  if (pitContentH > 0) {
    const pitH = G.labelH + pitContentH + 8;
    props.push({ key: "pit", type: "pit", x: G.pad, y, w: innerW, h: pitH, state: "done", stepIndex: -1 });
    y += pitH;
  }
  const height = y + G.pad;

  // --- Figures of the current step
  const sc = scenes[index];
  const figures = [];
  const placedAt = new Map(); // rowId -> [{x, y, scale}] per instance position (merge targets)
  const place = (key, x, yy, extra) => {
    const f = {
      key, entityId: entityOf(key), kind: "figure", x, y: yy, scale: 1, zone: sc.zone, hidden: false,
      merging: false, count: 1, more: 0, ...extra,
    };
    figures.push(f);
    return f;
  };

  /** A basket at (x, y) with its member heads inside; `scale` 1 on stage, pitScale in the pit. */
  const placeBasket = (key, row, rowStep, x, yy, scale, zone, extra = {}) => {
    const members = model.baskets.get(key) || { heads: [], folded: [] };
    const shown = members.heads.slice(0, MAX_BASKET_HEADS);
    const b = place(key, x, yy, { kind: "basket", row, rowStep, pos: 0, scale, zone,
      more: members.heads.length - shown.length, ...extra });
    const hs = G.headScale * scale;
    const hw = G.figW * hs;
    const hh = G.figH * hs;
    const gap = 4 * scale;
    const perRow = 3;
    const left = x + (G.basketW * scale - (perRow * hw + (perRow - 1) * gap)) / 2;
    const headPos = new Map();
    members.heads.forEach((h, i) => {
      const visible = i < MAX_BASKET_HEADS;
      const hx = visible ? left + (i % perRow) * (hw + gap) : x + (G.basketW * scale - hw) / 2;
      const hy = visible ? yy + G.headsTop * scale + Math.floor(i / perRow) * (hh + gap) : yy + G.headsTop * scale;
      headPos.set(h.key, { hx, hy });
      place(h.key, hx, hy, { kind: "head", row: h.row, rowStep: h.step, pos: h.pos, scale: hs, zone,
        hidden: !visible || !!extra.hidden, merging: !!extra.merging });
    });
    for (const f of members.folded) {
      const at = headPos.get(f.onto) || { hx: x, hy: yy };
      place(f.key, at.hx, at.hy, { kind: "head", row: null, rowStep: index, pos: 0, scale: hs, zone, hidden: true });
    }
    return b;
  };

  if (houseLayouts[index]) {
    const top = zoneTop[sc.zone];
    const cellW = (m) => unitW(m) + G.gap;
    for (const house of houseLayouts[index].list) {
      house.units.forEach((u, i) => {
        const childN = u.instances.length - 1;
        const hx = G.pad + 8 + house.x + G.housePad + (i % house.cols) * cellW(childN);
        const hy = top + house.y + G.houseRoof + Math.floor(i / house.cols) * (G.figH + G.gap);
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
    const d = stepDims(index);
    const cols = colsOf(d);
    const top = zoneTop[sc.zone];
    sc.units.forEach((u, i) => {
      const ux = G.pad + 8 + (i % cols) * (d.w + G.gap);
      const uy = top + Math.floor(i / cols) * (d.h + G.gap);
      if (d.basket) {
        placeBasket(u.instances[0], u.row, index, ux, uy, 1, sc.zone);
        placedAt.set(u.row.rowId, [{ x: ux, y: uy }]);
        return;
      }
      const spots = u.instances.map((key, p) => {
        const x = ux + p * (G.figW + G.unitGap);
        place(key, x, uy, { row: u.row, rowStep: index, pos: p });
        return { x, y: uy };
      });
      placedAt.set(u.row.rowId, spots);
      if (u.instances.length > 1) {
        props.push({ key: `rope:${u.row.rowId}`, type: "rope", x: ux + G.figW / 2, y: uy + 46, w: unitW(u.instances.length) - G.figW, h: 4, state: "active", stepIndex: index });
      }
    });
  }

  // DISTINCT duplicates walk onto their first equal row and fade into it.
  const mergedCount = new Map();
  for (const m of sc.merged) {
    const target = placedAt.get(m.into);
    if (!target) continue;
    mergedCount.set(m.into, (mergedCount.get(m.into) || 0) + 1);
    m.instances.forEach((key, p) => {
      const at = target[Math.min(p, target.length - 1)];
      if (isBasket(key)) placeBasket(key, m.row, index, at.x, at.y, 1, sc.zone, { merging: true });
      else place(key, at.x, at.y, { row: m.row, rowStep: index, pos: p, merging: true });
    });
  }

  const pit = packPit(sc);
  sc.removed.forEach((key) => {
    const last = sc.lastRow.get(key);
    const at = pit.pos.get(key);
    const x = G.pad + 8 + at.x;
    const yy = pitTop + at.y;
    if (isBasket(key)) placeBasket(key, last.row, last.step, x, yy, G.pitScale, "pit");
    else place(key, x, yy, { scale: G.pitScale, zone: "pit", row: last.row, rowStep: last.step, pos: last.pos });
  });

  // "×n" marker: in how many rows of this step the entity occurs (shown once: on the original, else the first copy);
  // at DISTINCT: how many equal rows were combined.
  const occurs = new Map();
  for (const r of steps[index].rows) {
    if (r.status === "removed" || r.status === "merged") continue;
    for (const e of new Set(r.entities)) if (e) occurs.set(e, (occurs.get(e) || 0) + 1);
  }
  const marked = new Set();
  const onStage = figures.filter((f) => f.kind === "figure" && !f.hidden && !f.merging && f.zone !== "pit"
    && f.entityId && (occurs.get(f.entityId) || 0) > 1);
  for (const f of [...onStage.filter((x) => x.key.endsWith("~0")), ...onStage]) {
    if (marked.has(f.entityId)) continue;
    marked.add(f.entityId);
    f.count = occurs.get(f.entityId);
  }
  for (const [rowId, n] of mergedCount) {
    const first = figures.find((f) => !f.merging && f.row?.rowId === rowId && f.kind !== "head");
    if (first) first.count = n + 1;
  }

  // FETCH cut line: after the n-th slot in the result zone
  if (fetchAt >= 0) {
    const keep = steps[fetchAt].detail?.fetch?.rows ?? 0;
    const d = stepDims(fetchAt);
    const after = Math.min(keep, colsOf(d));
    props.push({
      key: "cut", type: "cut", x: G.pad + 8 + after * (d.w + G.gap) - G.gap / 2, y: zoneTop.result - 6, w: 2,
      h: resultContentH, state: state(fetchAt), stepIndex: fetchAt, data: { rows: keep },
    });
  }

  // "+N weitere" chips
  const chips = [];
  if (sc.hiddenActive > 0) {
    if (houseLayouts[index]) {
      const hl = houseLayouts[index];
      chips.push({ zone: sc.zone, x: G.pad + 8 + Math.min(hl.lastLineEnd, innerW - 120), y: zoneTop[sc.zone] + hl.height - (G.figH + G.gap) / 2, count: sc.hiddenActive });
    } else {
      const d = stepDims(index);
      const cols = colsOf(d);
      const slot = sc.units.length;
      chips.push({
        zone: sc.zone, x: G.pad + 8 + (slot % cols) * (d.w + G.gap),
        y: zoneTop[sc.zone] + Math.floor(slot / cols) * (d.h + G.gap) + G.figH / 3, count: sc.hiddenActive,
      });
    }
  }
  if (sc.hiddenRemoved > 0 && pitContentH > 0) {
    const at = pit.pos.get("#chip");
    chips.push({ zone: "pit", x: G.pad + 8 + at.x, y: pitTop + at.y + 8, count: sc.hiddenRemoved });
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
