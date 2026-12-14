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

  const boxes = [];
  const indexes = [];
  let rowTop = ERD.pad;
  let rowH = 0;
  tables.forEach((t, i) => {
    if (i > 0 && i % perRow === 0) {
      rowTop += rowH + ERD.gapY;
      rowH = 0;
    }
    const x = ERD.pad + (i % perRow) * (ERD.boxW + ERD.gapX);
    const cols = t.columns.filter((c) => visible(t.name, c.name, "column"));
    const on = (o) => o && visible(t.name, o.name, "object");
    const columns = cols.map((c, j) => ({
      name: c.name,
      type: columnTypeText(c),
      y: rowTop + ERD.headerH + j * ERD.rowH,
      isNew: fresh.has(`column:${t.name}:${c.name}`) && !fresh.has(`table:${t.name}:`),
      flags: {
        pk: on(t.primaryKey) && t.primaryKey.columns.includes(c.name),
        fk: t.foreignKeys.filter((f) => on(f) && f.columns.includes(c.name)).map((f) => f.refTable),
        uk: t.uniqueKeys.some((u) => on(u) && u.columns.includes(c.name)),
        notNull: !c.nullable,
        check: (t.checks || []).filter((k) => on(k) && new RegExp(`\\b${c.name}\\b`, "i").test(k.condition)).map((k) => k.condition),
        index: (t.indexes || []).filter((ix) => on(ix) && ix.columns.includes(c.name)).map((ix) => ix.name),
        newRule: [t.primaryKey, ...t.uniqueKeys, ...t.foreignKeys, ...(t.checks || []), ...(t.indexes || [])]
          .some((o) => o && fresh.has(`${(t.indexes || []).includes(o) ? "index" : "constraint"}:${t.name}:${o.name}`)
            && ((o.columns || []).includes(c.name) || new RegExp(`\\b${c.name}\\b`, "i").test(o.condition || ""))),
        removedRule: [t.primaryKey, ...t.uniqueKeys, ...t.foreignKeys, ...(t.checks || []), ...(t.indexes || [])]
          .some((o) => o && gone.has(`${(t.indexes || []).includes(o) ? "index" : "constraint"}:${t.name}:${o.name}`)
            && ((o.columns || []).includes(c.name) || new RegExp(`\\b${c.name}\\b`, "i").test(o.condition || ""))),
      },
    }));
    const h = ERD.headerH + Math.max(1, cols.length) * ERD.rowH + 6;
    boxes.push({ table: t.name, x, y: rowTop, w: ERD.boxW, h, isNew: fresh.has(`table:${t.name}:`), isRemoved: tableGone(t.name),
      used: used.has(t.name), columns });
    let extra = 0;
    for (const ix of t.indexes || []) {
      if (!on(ix)) continue;
      const ents = Object.values(model.doc.entities).filter((e) => e.table === t.name);
      const sorted = ents.map((e) => ({ v: ix.columns.map((c) => e.values[c]).join(" | "), ref: nameTagText(e, { nameTag: null, keyColumns: Object.keys(e.key) }) }))
        .sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
      const cards = sorted.slice(0, ERD.maxCards).map((c) => ({ text: c.v, ref: c.ref }));
      const ih = 28 + Math.max(1, cards.length) * (ERD.cardH + 4) + (sorted.length > cards.length ? 22 : 0);
      indexes.push({
        key: `${t.name}:${ix.name}`, name: ix.name, table: t.name, columns: ix.columns,
        x: x + 14, y: rowTop + h + 14 + extra, w: ERD.boxW - 28, h: ih,
        isNew: fresh.has(`index:${t.name}:${ix.name}`), isRemoved: tableGone(t.name) || gone.has(`index:${t.name}:${ix.name}`),
        cards, more: sorted.length - cards.length,
      });
      extra += ih + 14;
    }
    rowH = Math.max(rowH, h + (extra ? extra + 14 : 0));
  });

  // FK lines: from the child column to the parent's key column
  const boxOf = new Map(boxes.map((b) => [b.table, b]));
  const lines = [];
  let lane = 0;
  for (const t of tables) {
    for (const f of t.foreignKeys) {
      if (!visible(t.name, f.name, "object")) continue;
      const child = boxOf.get(t.name);
      const parent = boxOf.get(f.refTable);
      if (!child || !parent) continue;
      const cy = rowY(child, f.columns[0]);
      const py = rowY(parent, f.refColumns[0]);
      let path;
      let labelX;
      if (parent.x + parent.w < child.x) {
        const x1 = child.x;
        const x2 = parent.x + parent.w;
        const mid = (x1 + x2) / 2;
        path = `M ${x1} ${cy} H ${mid} V ${py} H ${x2}`;
        labelX = mid;
      } else if (parent.x > child.x + child.w) {
        const x1 = child.x + child.w;
        const x2 = parent.x;
        const mid = (x1 + x2) / 2;
        path = `M ${x1} ${cy} H ${mid} V ${py} H ${x2}`;
        labelX = mid;
      } else {
        const out = Math.max(child.x + child.w, parent.x + parent.w) + 16 + 10 * lane++;
        path = `M ${child.x + child.w} ${cy} H ${out} V ${py} H ${parent.x + parent.w}`;
        labelX = out;
      }
      lines.push({ key: `${t.name}:${f.name}`, name: f.name, path, isNew: fresh.has(`constraint:${t.name}:${f.name}`),
        isRemoved: gone.has(`constraint:${t.name}:${f.name}`) || tableGone(t.name) || tableGone(f.refTable),
        labelX, labelY: (cy + py) / 2 });
    }
  }

  const width = Math.max(availableWidth, ...boxes.map((b) => b.x + b.w + ERD.pad + 16 + 10 * lane));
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
