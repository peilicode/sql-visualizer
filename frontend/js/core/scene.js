// Figure instances, row lineage and visibility per step. Pure, no DOM.
//
// A figure *instance* is one drawn figure. Its key is "<entityId>~<n>": n = 0 is the original,
// n > 0 are copies (a row that occurs in several joined rows). A missing JOIN partner is a NULL
// placeholder instance "NULL~<rowId>~<position>". A group row (GROUP BY) is a basket instance
// "BASKET~<rowId>"; the figures of its member rows ride along inside it as small "heads".
//
// Lineage: a row in step k continues a row of step k-1 (same rowId, or for JOIN steps the row made
// of its first n-1 entities). Instances are inherited along the lineage, so the same figure keeps its
// DOM element across steps; when one parent row produces several joined rows, the first keeps the
// figure and the others get copies.
import { FIGURE_LIMIT, MAX_HOUSES } from "./constants.js";

export const isNullInstance = (key) => key.startsWith("NULL~");
export const isBasket = (key) => key.startsWith("BASKET~");
export const entityOf = (key) => (isNullInstance(key) || isBasket(key) ? null : key.slice(0, key.lastIndexOf("~")));
export const copyIndex = (key) => (isNullInstance(key) || isBasket(key) ? 0 : Number(key.slice(key.lastIndexOf("~") + 1)));
export const originalOf = (key) => `${entityOf(key)}~0`;

const prefixId = (entities) => entities.map((e) => e || "-").join("+");

/**
 * @returns {{rows: {row:object, parentId:string|null, parents:string[], instances:string[]}[],
 *            byId: Map<string,string[]>}[]}
 */
export function buildLineage(doc) {
  const nextCopy = new Map(); // entityId -> next copy index
  const out = [];
  let prev = new Map();
  doc.steps.forEach((step, k) => {
    const isJoin = step.clause === "JOIN";
    const claimed = new Set();
    const byId = new Map();
    const rows = step.rows.map((row) => {
      if (row.members) {
        // Group row: one basket. GROUP BY makes it from its members; later steps keep it by rowId.
        const instances = [`BASKET~${row.rowId}`];
        byId.set(row.rowId, instances);
        const isGroupStep = step.clause === "GROUP_BY";
        const parentId = !isGroupStep && prev.has(row.rowId) ? row.rowId : null;
        return { row, parentId, parents: isGroupStep ? row.members : parentId ? [parentId] : [], instances };
      }
      let parentId = null;
      if (k > 0) {
        const head = isJoin ? row.entities.slice(0, -1) : row.entities;
        const candidate = isJoin ? prefixId(head) : row.rowId;
        if (!head.every((e) => e === null) && prev.has(candidate)) parentId = candidate;
      }
      const inherited = parentId ? prev.get(parentId) : [];
      const instances = row.entities.map((eid, i) => {
        const fromParent = i < inherited.length ? inherited[i] : null;
        if (fromParent && !claimed.has(fromParent)) {
          claimed.add(fromParent);
          return fromParent;
        }
        if (eid === null) return `NULL~${row.rowId}~${i}`;
        const n = nextCopy.get(eid) ?? 0;
        nextCopy.set(eid, n + 1);
        const key = `${eid}~${n}`;
        claimed.add(key);
        return key;
      });
      byId.set(row.rowId, instances);
      return { row, parentId, parents: parentId ? [parentId] : [], instances };
    });
    out.push({ rows, byId });
    prev = byId;
  });
  return out;
}

/**
 * Members of every basket: the figures of its member rows (at the step before GROUP BY).
 * A figure whose entity is in *every* member row (e.g. the class after a JOIN) is shown once as a
 * head; its other copies are "folded" onto it.
 * @returns {Map<string, {heads: {key:string, row:object, step:number, pos:number}[], folded: {key:string, onto:string}[]}>}
 */
export function basketMembers(doc, lineage) {
  const out = new Map();
  doc.steps.forEach((step, k) => {
    if (step.clause !== "GROUP_BY" || k === 0) return;
    const before = lineage[k - 1];
    const prevRows = new Map(before.rows.map((r) => [r.row.rowId, r]));
    for (const r of lineage[k].rows) {
      const members = r.row.members.map((id) => prevRows.get(id)).filter(Boolean);
      const everywhere = members.length > 1
        ? new Set(members[0].row.entities.filter((e) => e && members.every((m) => m.row.entities.includes(e))))
        : new Set();
      const heads = [];
      const folded = [];
      const firstOf = new Map();
      for (const m of members) {
        m.instances.forEach((key, pos) => {
          const e = m.row.entities[pos];
          if (e && everywhere.has(e)) {
            if (firstOf.has(e)) {
              folded.push({ key, onto: firstOf.get(e) });
              return;
            }
            firstOf.set(e, key);
          }
          heads.push({ key, row: m.row, step: k - 1, pos });
        });
      }
      out.set(r.instances[0], { heads, folded });
    }
  });
  return out;
}

/** Per step: rowIds whose lineage reaches the final result. */
function survivors(doc, lineage) {
  const n = lineage.length;
  const sets = Array.from({ length: n }, () => new Set());
  if (n === 0) return sets;
  for (const r of lineage[n - 1].rows) if (r.row.status !== "removed" && r.row.status !== "merged") sets[n - 1].add(r.row.rowId);
  for (let k = n - 1; k > 0; k--) {
    for (const r of lineage[k].rows) {
      if (sets[k].has(r.row.rowId)) for (const p of r.parents) sets[k - 1].add(p);
    }
  }
  return sets;
}

/**
 * Choose the visible rows of each step (at most `limit`, in step order).
 * Priority: rows that reach the result, then rows whose parent was visible, then the rest.
 * @returns {Set<string>[]} visible rowIds per step
 */
export function chooseVisible(doc, lineage, limit = FIGURE_LIMIT) {
  const surv = survivors(doc, lineage);
  const visible = [];
  lineage.forEach((step, k) => {
    const rank = (r) => {
      if (surv[k].has(r.row.rowId)) return 0;
      if (k > 0 && r.parents.some((p) => visible[k - 1].has(p))) return 1;
      return 2;
    };
    const chosen = step.rows
      .map((r, i) => ({ r, i, rank: rank(r) }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .slice(0, limit);
    visible.push(new Set(chosen.map((c) => c.r.row.rowId)));
  });
  return visible;
}

/** Should JOIN step `k` be drawn as houses? Only FK joins whose new table is the parent, ≤ MAX_HOUSES parents. */
export function isHouseJoin(doc, k) {
  const step = doc.steps[k];
  const j = step?.detail?.join;
  if (!j || !j.foreignKey) return false;
  if (j.foreignKey.parentAlias !== (j.source.alias ?? j.source.table)) return false;
  const parents = new Set(step.rows.map((r) => r.entities[r.entities.length - 1]).filter(Boolean));
  return parents.size <= MAX_HOUSES;
}

/**
 * Everything the layout needs for step `k`.
 * @returns {{
 *   zone: string,                           // zone of active rows: "shelf" | "join<k>" | "result"
 *   units: {row:object, instances:string[], status:string}[],   // visible, not removed (in order)
 *   merged: {row:object, instances:string[], into:string}[],     // DISTINCT duplicates of this step
 *   removed: string[],                      // instance keys in the pit (cumulative, removal order)
 *   lastRow: Map<string,{row:object, step:number, pos:number}>, // where each visible instance was last seen
 *   hiddenActive: number, hiddenRemoved: number,
 *   houses: null | {parents: string[], hasNullHouse: boolean}
 * }}
 */
export function sceneAt(model, k) {
  const { doc, lineage, visible } = model;
  const step = doc.steps[k];
  const removed = [];
  const removedSet = new Set();
  const lastRow = new Map();
  let hiddenRemoved = 0;

  for (let s = 0; s <= k; s++) {
    for (const r of lineage[s].rows) {
      const isVisible = visible[s].has(r.row.rowId);
      if (r.row.status === "removed") {
        if (!isVisible) {
          hiddenRemoved++;
          continue;
        }
        // Rows of the joined table that drop out in a house view stay with their (fading) house.
        if (model.houseSteps.has(s) && isRightOnly(r.row)) continue;
        r.instances.forEach((key, pos) => {
          if (removedSet.has(key) || isNullInstance(key)) return; // no NULL placeholders in the pit
          removedSet.add(key);
          removed.push(key);
          lastRow.set(key, { row: r.row, step: s, pos });
        });
      }
    }
  }

  const units = [];
  const merged = [];
  let hiddenActive = 0;
  for (const r of lineage[k].rows) {
    if (r.row.status === "removed") continue;
    if (r.row.status === "merged") {
      // DISTINCT duplicate: walks onto the first equal row and fades into it (this step only).
      if (visible[k].has(r.row.rowId)) {
        merged.push({ row: r.row, instances: r.instances, into: r.row.mergedInto });
        r.instances.forEach((key, pos) => lastRow.set(key, { row: r.row, step: k, pos }));
      }
      continue;
    }
    if (!visible[k].has(r.row.rowId)) {
      hiddenActive++;
      continue;
    }
    units.push({ row: r.row, instances: r.instances, status: r.row.status });
    r.instances.forEach((key, pos) => lastRow.set(key, { row: r.row, step: k, pos }));
  }

  const zone = step.clause === "FROM" ? "shelf" : step.clause === "JOIN" ? `join${k}`
    : step.clause === "GROUP_BY" ? "groups" : "result";
  let houses = null;
  if (model.houseSteps.has(k)) {
    const parents = [];
    for (const r of lineage[k].rows) {
      if (!visible[k].has(r.row.rowId)) continue;
      const p = r.row.entities[r.row.entities.length - 1];
      if (p && !parents.includes(p)) parents.push(p);
    }
    houses = { parents, hasNullHouse: units.some((u) => u.row.entities[u.row.entities.length - 1] === null) };
  }
  return { zone, units, merged, removed, lastRow, hiddenActive, hiddenRemoved, houses };
}

/** A JOIN row that has only the new table's entity (all earlier sources NULL). */
export function isRightOnly(row) {
  return row.entities.length > 1 && row.entities.slice(0, -1).every((e) => e === null);
}

/** Rows of the joined table that dropped out without partner (shown as a line under the table). */
export function droppedRightOnly(step) {
  if (step.clause !== "JOIN") return [];
  return step.rows.filter((r) => r.status === "removed" && isRightOnly(r));
}
