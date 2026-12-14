// Stage geometry for DML (INSERT / UPDATE / DELETE as a dry run). Pure, no DOM.
//
// Zones: shelf = the target table · sieve (WHERE) · action zone ("betroffen") · pit ("gelöscht").
// WHERE moves the affected rows into the action zone; rows that are not affected keep their slot on
// the shelf (the gaps show who left). The action step changes, inserts or deletes; a violating row is
// stopped at a guard. ROLLBACK brings every row back to its slot with its old values. COMMIT (only
// after "wirklich speichern") keeps the changes: changed rows go back to their slot with the new values,
// new rows get the next free slots on the shelf, deleted rows stay in the pit.
import { FIGURE_LIMIT, GEOMETRY as G } from "./constants.js";

export const DML_KINDS = new Set(["INSERT", "UPDATE", "DELETE"]);
export const isDml = (doc) => DML_KINDS.has(doc.statement.kind);

/** Rows the statement works on: WHERE survivors, all rows without WHERE; for INSERT the new row. */
function affectedIds(doc) {
  const where = doc.steps.find((s) => s.clause === "WHERE");
  const action = doc.steps.find((s) => DML_KINDS.has(s.clause));
  if (doc.statement.kind === "INSERT") {
    return new Set((action?.rows || []).filter((r) => r.status !== "kept").map((r) => r.rowId));
  }
  const src = where || doc.steps[0];
  return new Set(src.rows.filter((r) => r.status !== "removed").map((r) => r.rowId));
}

/** Stable set of rows drawn in every step: affected rows first, then table order, at most FIGURE_LIMIT. */
export function dmlVisible(doc) {
  const affected = affectedIds(doc);
  const all = [];
  for (const s of doc.steps) for (const r of s.rows) if (!all.includes(r.rowId)) all.push(r.rowId);
  const ordered = [...all.filter((id) => affected.has(id)), ...all.filter((id) => !affected.has(id))];
  return { affected, visible: new Set(ordered.slice(0, FIGURE_LIMIT)), total: all.length, order: all };
}

/** Zone of each row at step k: "shelf" | "action" | "pit" | null (not on stage). */
function zoneOf(doc, k, row, affected) {
  const clause = doc.steps[k].clause;
  if (clause === "FROM" || clause === "ROLLBACK") return "shelf";
  if (clause === "COMMIT") return row.status === "deleted" ? "pit" : "shelf";
  if (clause === "WHERE") return row.status === "removed" ? "shelf" : "action";
  if (row.status === "deleted") return "pit";
  if (["inserted", "updated", "violation"].includes(row.status)) return "action";
  return affected.has(row.rowId) ? "action" : "shelf";
}

export function computeDmlLayout(model, index, { availableWidth = Infinity } = {}) {
  const doc = model.doc;
  const steps = model.steps;
  const { affected, visible } = model.dml;
  const cell = G.figW + G.gap;
  const tableRows = steps[0].rows.filter((r) => visible.has(r.rowId));
  const fit = Math.floor((availableWidth - 2 * G.pad - 16) / cell);
  const cols = Math.min(Math.max(1, tableRows.length + 1), G.maxCols, Math.max(3, fit));
  const innerW = Math.max(Math.min(G.minInnerWidth, availableWidth - 2 * G.pad), cols * cell + 16);
  const width = innerW + 2 * G.pad;
  const hidden = steps[0].rows.length - tableRows.length;
  const gridH = (n) => Math.max(1, Math.ceil(n / cols)) * (G.figH + G.gap);
  const state = (at) => (at === index ? "active" : at < index ? "done" : "upcoming");

  // Counts per zone over all steps (zones keep their size)
  const zoneCount = { shelf: 0, action: 0, pit: 0 };
  steps.forEach((s, k) => {
    const c = { shelf: 0, action: 0, pit: 0 };
    for (const r of s.rows) if (visible.has(r.rowId)) c[zoneOf(doc, k, r, affected)] += 1;
    for (const z of Object.keys(c)) zoneCount[z] = Math.max(zoneCount[z], c[z]);
  });
  // Shelf slots: table order; new rows get slots only after a COMMIT, behind the old rows
  const slot = new Map(tableRows.map((r, i) => [r.rowId, i]));
  const commit = steps.find((s) => s.clause === "COMMIT");
  const newRows = commit ? commit.rows.filter((r) => visible.has(r.rowId) && !slot.has(r.rowId)) : [];
  newRows.forEach((r, j) => slot.set(r.rowId, tableRows.length + j));

  const props = [];
  let y = G.pad;
  const shelfH = G.labelH + gridH(tableRows.length + newRows.length + (hidden > 0 ? 1 : 0)) + 8;
  props.push({ key: "shelf", type: "shelf", x: G.pad, y, w: innerW, h: shelfH, state: state(0), stepIndex: 0 });
  const shelfTop = y + G.labelH;
  y += shelfH + G.zoneGap / 2;

  const whereAt = steps.findIndex((s) => s.clause === "WHERE");
  if (whereAt >= 0) {
    props.push({ key: "sieve", type: "sieve", x: G.pad, y, w: innerW, h: G.sieveH, state: state(whereAt), stepIndex: whereAt });
    y += G.sieveH + G.zoneGap / 2;
  }

  const actionAt = steps.findIndex((s) => DML_KINDS.has(s.clause));
  const actionH = G.labelH + gridH(Math.max(1, zoneCount.action) + 1) + 8; // +1 slot for the guard
  props.push({ key: "action", type: "action", x: G.pad, y, w: innerW, h: actionH, state: state(actionAt), stepIndex: actionAt });
  const actionTop = y + G.labelH;
  y += actionH + G.zoneGap / 2;

  let pitTop = null;
  const pitCell = G.figW * G.pitScale + 6;
  const pitCols = Math.max(1, Math.floor((innerW - 16) / pitCell));
  if (zoneCount.pit > 0) {
    const pitH = G.labelH + Math.ceil(zoneCount.pit / pitCols) * (G.figH * G.pitScale + 6) + 8;
    props.push({ key: "pit", type: "pit", x: G.pad, y, w: innerW, h: pitH, state: "done", stepIndex: -1, data: { deleted: true } });
    pitTop = y + G.labelH;
    y += pitH;
  }
  const height = y + G.pad;

  // Figures of this step
  const step = steps[index];
  const figures = [];
  const at = { action: 0, pit: 0 };
  const lineage = model.lineage[index];
  for (const lr of lineage.rows) {
    const r = lr.row;
    if (!visible.has(r.rowId)) continue;
    const zone = zoneOf(doc, index, r, affected);
    const key = lr.instances[0];
    let x;
    let yy;
    let scale = 1;
    if (zone === "shelf") {
      const i = slot.get(r.rowId) ?? 0;
      x = G.pad + 8 + (i % cols) * cell;
      yy = shelfTop + Math.floor(i / cols) * (G.figH + G.gap);
    } else if (zone === "action") {
      const i = at.action++;
      x = G.pad + 8 + (i % cols) * cell;
      yy = actionTop + Math.floor(i / cols) * (G.figH + G.gap);
    } else {
      const i = at.pit++;
      scale = G.pitScale;
      x = G.pad + 8 + (i % pitCols) * pitCell;
      yy = pitTop + Math.floor(i / pitCols) * (G.figH * G.pitScale + 6);
    }
    figures.push({
      key, entityId: r.entities[0], kind: "figure", x, y: yy, scale, zone, hidden: false, merging: false,
      count: 1, more: 0, row: r, rowStep: index, pos: 0, status: r.status,
    });
    if (r.status === "violation") {
      const i = at.action++; // guard takes the next slot, right of the offender (reserved in actionH)
      props.push({
        key: "guard", type: "guard", x: G.pad + 8 + (i % cols) * cell, y: actionTop + Math.floor(i / cols) * (G.figH + G.gap),
        w: G.figW, h: G.figH, state: "active", stepIndex: index,
        data: { constraint: r.violation.constraint, kind: r.violation.kind },
      });
    }
  }
  const chips = [];
  if (hidden > 0) {
    const i = tableRows.length + newRows.length;
    chips.push({ zone: "shelf", x: G.pad + 8 + (i % cols) * cell, y: shelfTop + Math.floor(i / cols) * (G.figH + G.gap) + G.figH / 3, count: hidden });
  }
  return { width, height, props, figures, chips };
}
