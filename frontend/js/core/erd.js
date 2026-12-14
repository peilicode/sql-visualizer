// Schema view (ERD): table boxes with column flags, FK lines, index card boxes. Pure, no DOM.
//
// For DDL examples the objects appear step by step: an object listed in a step's detail.ddl.adds is
// hidden before that step; everything else (pre-existing tables) is always shown. An object listed in
// detail.ddl.removes (DROP …) is shown as "being removed" in that step and hidden afterwards.
import { nameTagText } from "./mapping.js";

export const ERD = {
  boxW: 236,
  headerH: 34,
  rowH: 24,
  gapX: 70,
  gapY: 40,
  pad: 20,
  lane: 9,        // distance between two lines running side by side in a channel
  laneInset: 14,  // free space between a box and the first line in a channel
  lineColors: 8,  // FK lines cycle through this many colours (CSS .erd-c0 … .erd-c7)
  cardW: 112,
  cardH: 22,
  maxCards: 8,
};

/**
 * @returns {(table:string, name?:string|{name:string}|null, kind?:string) => boolean} visible at step k
 */
export function ddlVisibility(model, k) {
  const addedAt = new Map(); // "kind:table:name" -> step
  const removedAt = new Map();
  const keyOf = (a) => (a.kind === "table" ? `table:${a.table}` : `${a.kind === "column" ? "column" : "object"}:${a.table}:${a.name}`);
  model.steps.forEach((s, i) => {
    for (const a of s.detail?.ddl?.adds || []) if (!addedAt.has(keyOf(a))) addedAt.set(keyOf(a), i);
    for (const a of s.detail?.ddl?.removes || []) if (!removedAt.has(keyOf(a))) removedAt.set(keyOf(a), i);
  });
  return (table, name = null, kind = null) => {
    const n = name && typeof name === "object" ? name.name : name;
    const key = kind === "table" || n === null ? `table:${table}`
      : kind === "column" ? `column:${table}:${n}` : `object:${table}:${n}`;
    const at = addedAt.get(key);
    const gone = removedAt.get(key) ?? (kind === "table" || n === null ? undefined : removedAt.get(`table:${table}`));
    return (at === undefined || at <= k) && (gone === undefined || gone >= k);
  };
}

/** Objects removed exactly at step k ("table:T:", "constraint:T:N", "index:T:N"). */
export function removedAt(model, k) {
  const out = new Set();
  for (const a of model.steps[k]?.detail?.ddl?.removes || []) out.add(`${a.kind}:${a.table}:${a.name ?? ""}`);
  return out;
}

/**
 * Kind of the main object a DDL step adds, for the step chip:
 * "table" | "column" | "pk" | "uk" | "fk" | "check" | "index" (null if not a DDL step).
 */
export function ddlStepKind(model, step) {
  const removes = step.detail?.ddl?.removes || [];
  if (removes.length) {
    const r = removes.find((x) => x.kind === "table") || removes[0];
    return r.kind === "table" ? "dropTable" : r.kind === "index" ? "dropIndex" : "dropConstraint";
  }
  const adds = step.detail?.ddl?.adds || [];
  const a = adds.find((x) => x.kind === "table") || adds[0];
  if (!a) return null;
  if (a.kind !== "constraint") return a.kind;
  const t = model.doc.schema.tables.find((x) => x.name === a.table);
  if (!t) return "check";
  if (t.primaryKey?.name === a.name) return "pk";
  if (t.uniqueKeys.some((u) => u.name === a.name)) return "uk";
  if (t.foreignKeys.some((f) => f.name === a.name)) return "fk";
  return "check";
}

/** Objects that appear exactly at step k (to animate them in). */
function addedAt(model, k) {
  const out = new Set();
  for (const a of model.steps[k]?.detail?.ddl?.adds || []) out.add(`${a.kind}:${a.table}:${a.name ?? ""}`);
  return out;
}

/** Parents before children, otherwise schema order. */
function orderTables(tables) {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const done = [];
  const visit = (t, seen = new Set()) => {
    if (done.includes(t) || seen.has(t.name)) return;
    seen.add(t.name);
    for (const f of t.foreignKeys) if (byName.has(f.refTable) && f.refTable !== t.name) visit(byName.get(f.refTable), seen);
    done.push(t);
  };
  tables.forEach((t) => visit(t));
  return done;
}

/**
 * @returns {{width:number, height:number,
 *   boxes:{table:string, x:number, y:number, w:number, h:number, isNew:boolean, used:boolean,
 *          columns:{name:string, type:string, y:number, isNew:boolean, flags:object}[]}[],
 *   lines:{key:string, name:string, path:string, isNew:boolean, labelX:number, labelY:number}[],
 *   indexes:{key:string, name:string, table:string, columns:string[], x:number, y:number, w:number, h:number,
 *            isNew:boolean, cards:{text:string, ref:string}[], more:number}[]}}
 */
export function computeErd(model, index, { availableWidth = 900 } = {}) {
  const visible = ddlVisibility(model, index);
  const fresh = addedAt(model, index);
  const gone = removedAt(model, index);
  const tableGone = (t) => gone.has(`table:${t}:`);
  const used = new Set((model.doc.statement.sources || []).map((s) => s.table));
  const tables = orderTables(model.doc.schema.tables).filter((t) => visible(t.name, null, "table"));
  const perRow = Math.max(1, Math.min(3, Math.floor((availableWidth - 2 * ERD.pad + ERD.gapX) / (ERD.boxW + ERD.gapX))));

  // 1) size every table box (and its index card boxes) and give it a grid cell
  const cells = tables.map((t, i) => {
    const cols = t.columns.filter((c) => visible(t.name, c.name, "column"));
    const on = (o) => o && visible(t.name, o.name, "object");
    const h = ERD.headerH + Math.max(1, cols.length) * ERD.rowH + 6;
    const ixs = [];
    let extra = 0;
    for (const ix of t.indexes || []) {
      if (!on(ix)) continue;
      const ents = Object.values(model.doc.entities).filter((e) => e.table === t.name);
      const sorted = ents.map((e) => ({ v: ix.columns.map((c) => e.values[c]).join(" | "), ref: nameTagText(e, { nameTag: null, keyColumns: Object.keys(e.key) }) }))
        .sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
      const cards = sorted.slice(0, ERD.maxCards).map((c) => ({ text: c.v, ref: c.ref }));
      const ih = 28 + Math.max(1, cards.length) * (ERD.cardH + 4) + (sorted.length > cards.length ? 22 : 0);
      ixs.push({ ix, dy: h + 14 + extra, h: ih, cards, more: sorted.length - cards.length });
      extra += ih + 14;
    }
    return { t, cols, on, h, ixs, total: h + (extra ? extra + 14 : 0), col: i % perRow, row: Math.floor(i / perRow) };
  });
  const cellOf = new Map(cells.map((c) => [c.t.name, c]));
  const nRows = cells.length ? cells[cells.length - 1].row + 1 : 0;

  // 2) route every FK line through the free channels between the boxes, never across a box:
  //    vertical gaps between columns (gap k is left of column k; gap perRow is the right margin) and
  //    horizontal bands between rows (band j is above row j). Each line gets its own lane in a channel.
  const gapLanes = new Array(perRow + 1).fill(0);
  const bandLanes = new Array(nRows + 1).fill(0);
  const routes = [];
  for (const c of cells) {
    for (const f of c.t.foreignKeys) {
      if (!visible(c.t.name, f.name, "object")) continue;
      const p = cellOf.get(f.refTable);
      if (!p) continue;
      // the child leaves on the side that faces the parent and the parent is entered on the side that faces the child
      const exitRight = p.col >= c.col;
      const enterLeft = c.col < p.col;
      const g1 = exitRight ? c.col + 1 : c.col;
      const g2 = enterLeft ? p.col : p.col + 1;
      const r = { c, p, f, exitRight, enterLeft, g1, g2, lane1: gapLanes[g1]++ };
      if (g1 !== g2) {
        r.lane2 = gapLanes[g2]++;
        r.band = c.row === p.row ? c.row : Math.max(c.row, p.row);
        r.bandLane = bandLanes[r.band]++;
      }
      routes.push(r);
    }
  }
  const channel = (n, min) => Math.max(min, 2 * ERD.laneInset + (n - 1) * ERD.lane);
  const gapW = gapLanes.map((n, k) => (k === 0 ? 0 : k === perRow ? (n ? channel(n, 0) : 0) : channel(n, ERD.gapX)));
  const bandH = bandLanes.map((n, j) => (j === 0 ? (n ? channel(n, 0) : 0) : channel(n, ERD.gapY)));
  const colX = [];
  for (let k = 0; k < perRow; k++) colX.push(k === 0 ? ERD.pad : colX[k - 1] + ERD.boxW + gapW[k]);
  const rowH = new Array(nRows).fill(0);
  for (const c of cells) rowH[c.row] = Math.max(rowH[c.row], c.total);
  const rowTop = [];
  for (let j = 0; j < nRows; j++) rowTop.push(j === 0 ? ERD.pad + bandH[0] : rowTop[j - 1] + rowH[j - 1] + bandH[j]);
  // lane positions: centred in their channel
  const gapLeft = (k) => (k === perRow ? colX[perRow - 1] + ERD.boxW : colX[k] - gapW[k]);
  const laneX = (k, lane) => {
    const n = gapLanes[k];
    const w = k === perRow ? gapW[k] + ERD.laneInset : gapW[k];
    return gapLeft(k) + (w - (n - 1) * ERD.lane) / 2 + lane * ERD.lane;
  };
  const bandTop = (j) => (j === 0 ? ERD.pad : rowTop[j - 1] + rowH[j - 1]);
  const laneY = (j, lane) => bandTop(j) + (bandH[j] - (bandLanes[j] - 1) * ERD.lane) / 2 + lane * ERD.lane;

  // 3) boxes with absolute positions
  const boxes = [];
  const indexes = [];
  for (const c of cells) {
    const { t, cols, on } = c;
    const x = colX[c.col];
    const y = rowTop[c.row];
    const columns = cols.map((col, j) => ({
      name: col.name,
      type: columnTypeText(col),
      y: y + ERD.headerH + j * ERD.rowH,
      isNew: fresh.has(`column:${t.name}:${col.name}`) && !fresh.has(`table:${t.name}:`),
      flags: {
        pk: on(t.primaryKey) && t.primaryKey.columns.includes(col.name),
        fk: t.foreignKeys.filter((f) => on(f) && f.columns.includes(col.name)).map((f) => f.refTable),
        uk: t.uniqueKeys.some((u) => on(u) && u.columns.includes(col.name)),
        notNull: !col.nullable,
        check: (t.checks || []).filter((k) => on(k) && new RegExp(`\\b${col.name}\\b`, "i").test(k.condition)).map((k) => k.condition),
        index: (t.indexes || []).filter((ix) => on(ix) && ix.columns.includes(col.name)).map((ix) => ix.name),
        newRule: [t.primaryKey, ...t.uniqueKeys, ...t.foreignKeys, ...(t.checks || []), ...(t.indexes || [])]
          .some((o) => o && fresh.has(`${(t.indexes || []).includes(o) ? "index" : "constraint"}:${t.name}:${o.name}`)
            && ((o.columns || []).includes(col.name) || new RegExp(`\\b${col.name}\\b`, "i").test(o.condition || ""))),
        removedRule: [t.primaryKey, ...t.uniqueKeys, ...t.foreignKeys, ...(t.checks || []), ...(t.indexes || [])]
          .some((o) => o && gone.has(`${(t.indexes || []).includes(o) ? "index" : "constraint"}:${t.name}:${o.name}`)
            && ((o.columns || []).includes(col.name) || new RegExp(`\\b${col.name}\\b`, "i").test(o.condition || ""))),
      },
    }));
    boxes.push({ table: t.name, x, y, w: ERD.boxW, h: c.h, isNew: fresh.has(`table:${t.name}:`), isRemoved: tableGone(t.name),
      used: used.has(t.name), columns });
    for (const { ix, dy, h, cards, more } of c.ixs) {
      indexes.push({
        key: `${t.name}:${ix.name}`, name: ix.name, table: t.name, columns: ix.columns,
        x: x + 14, y: y + dy, w: ERD.boxW - 28, h,
        isNew: fresh.has(`index:${t.name}:${ix.name}`), isRemoved: tableGone(t.name) || gone.has(`index:${t.name}:${ix.name}`),
        cards, more,
      });
    }
  }

  // 4) FK lines: from the child's FK column (dot) to the parent's key column (arrow head), one colour each
  const boxOf = new Map(boxes.map((b) => [b.table, b]));
  const lines = routes.map((r, i) => {
    const child = boxOf.get(r.c.t.name);
    const parent = boxOf.get(r.p.t.name);
    const cy = rowY(child, r.f.columns[0]);
    const py = rowY(parent, r.f.refColumns[0]);
    const sx = r.exitRight ? child.x + child.w : child.x;
    const ex = r.enterLeft ? parent.x : parent.x + parent.w;
    const x1 = laneX(r.g1, r.lane1);
    let path;
    let labelX = x1;
    let labelY = (cy + py) / 2;
    if (r.g1 === r.g2) {
      path = `M ${sx} ${cy} H ${x1} V ${py} H ${ex}`;
    } else {
      const by = laneY(r.band, r.bandLane);
      const x2 = laneX(r.g2, r.lane2);
      path = `M ${sx} ${cy} H ${x1} V ${by} H ${x2} V ${py} H ${ex}`;
      labelX = (x1 + x2) / 2;
      labelY = by;
    }
    return {
      key: `${r.c.t.name}:${r.f.name}`, name: r.f.name, path, isNew: fresh.has(`constraint:${r.c.t.name}:${r.f.name}`),
      isRemoved: gone.has(`constraint:${r.c.t.name}:${r.f.name}`) || tableGone(r.c.t.name) || tableGone(r.f.refTable),
      labelX, labelY, child: r.c.t.name, parent: r.f.refTable, color: i % ERD.lineColors,
      start: { x: sx, y: cy, dir: r.exitRight ? 1 : -1 }, end: { x: ex, y: py, dir: r.enterLeft ? 1 : -1 },
    };
  });

  const width = Math.max(availableWidth, ...boxes.map((b) => b.x + b.w + gapW[perRow] + ERD.pad));
  const height = Math.max(120, ...boxes.map((b) => b.y + b.h + ERD.pad), ...indexes.map((ix) => ix.y + ix.h + ERD.pad));
  return { width, height, boxes, lines, indexes };
}

function rowY(box, column) {
  const c = box.columns.find((col) => col.name === column);
  return (c ? c.y : box.y + ERD.headerH) + ERD.rowH / 2;
}

export function columnTypeText(c) {
  if (c.length) return `${c.type}(${c.length})`;
  if (c.precision != null) return `${c.type}(${c.precision}${c.scale ? `,${c.scale}` : ""})`;
  return c.type;
}
