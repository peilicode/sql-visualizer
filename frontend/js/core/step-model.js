// Turns a step file (+ optional mapping) into a model the UI can render:
// which figures are drawn (sample), where each figure is at a given step,
// and what its name tag / badge / colour are. Pure, no DOM.
import { FIGURE_LIMIT } from "./constants.js";
import { buildColorScale, colorSlot } from "./colors.js";
import { formatValue, shorten } from "./format.js";
import { checkMapping, columnsMentioned, nameTagText, resolveLook } from "./mapping.js";

const SOURCE_CLAUSES = new Set(["FROM", "JOIN", "WHERE"]);
const TAG_MAX = 12;
const BADGE_MAX = 7;

/**
 * @param {object} doc      step file (schema/step.schema.json)
 * @param {object|null} mapping  mapping file or null
 */
export function buildModel(doc, mapping = null) {
  const tables = doc.schema.tables;
  const tableByName = new Map(tables.map((t) => [t.name, t]));
  const looks = new Map(tables.map((t) => [t.name, resolveLook(t, mapping?.tables?.[t.name] || {})]));
  const warnings = checkMapping(mapping, tables);

  const primary = doc.statement.sources?.[0]?.table || tables[0]?.name || null;
  const primaryLook = primary ? looks.get(primary) : null;
  const entitiesOfPrimary = Object.values(doc.entities).filter((e) => e.table === primary);
  const colorBy = primaryLook?.colorBy || null;
  const colorScale = colorBy ? buildColorScale(entitiesOfPrimary.map((e) => e.values[colorBy] ?? null)) : null;
  const colorColumnType = colorBy ? columnType(tableByName.get(primary), colorBy) : null;

  return {
    doc,
    steps: doc.steps,
    tableByName,
    looks,
    warnings,
    primary,
    colorBy,
    colorColumnType,
    colorScale,
    sample: selectSample(doc, FIGURE_LIMIT),
  };
}

/**
 * Choose at most `limit` figures, fixed for all steps (so figures never pop in/out).
 * Rows that reach the final result are preferred, then the rest in FROM order.
 * Returned in FROM order.
 */
export function selectSample(doc, limit) {
  if (doc.steps.length === 0) return [];
  const order = unique(doc.steps[0].rows.flatMap((r) => r.entities.filter(Boolean)));
  if (order.length <= limit) return order;

  const last = doc.steps[doc.steps.length - 1];
  const entitiesByRow = new Map(last.rows.map((r) => [r.rowId, r.entities]));
  const inResult = new Set(
    (doc.result?.rows || []).flatMap((r) => (r.rowId && entitiesByRow.get(r.rowId)) || []).filter(Boolean),
  );
  const chosen = new Set([...order.filter((id) => inResult.has(id)), ...order.filter((id) => !inResult.has(id))].slice(0, limit));
  return order.filter((id) => chosen.has(id));
}

/**
 * Where is every sampled figure at step `index`, and how many rows are hidden?
 * @returns {{
 *   figures: Map<string, {zone:"shelf"|"result"|"pit", slot:number, row:object, rowStep:number}>,
 *   hiddenActive: number, hiddenRemoved: number, activeCount: number, removedCount: number,
 *   zone: "shelf"|"result"
 * }}
 */
export function figurePositions(model, index) {
  const { steps, sample } = model;
  const inSample = new Set(sample);
  const lastSeen = new Map(); // id -> {row, rowStep}
  const removed = [];         // ids in removal order
  const removedSet = new Set();
  let hiddenRemoved = 0;

  for (let k = 0; k <= index && k < steps.length; k++) {
    for (const row of steps[k].rows) {
      const ids = row.entities.filter(Boolean);
      const visible = ids.filter((id) => inSample.has(id));
      if (row.status === "removed" && visible.length === 0) hiddenRemoved++;
      for (const id of visible) {
        if (removedSet.has(id)) continue;
        lastSeen.set(id, { row, rowStep: k });
        if (row.status === "removed") {
          removedSet.add(id);
          removed.push(id);
        }
      }
    }
  }

  const step = steps[index];
  const zone = step && step.clause === "FROM" ? "shelf" : "result";
  const figures = new Map();
  let slot = 0;
  let hiddenActive = 0;
  for (const row of step ? step.rows : []) {
    if (row.status === "removed") continue;
    const ids = row.entities.filter(Boolean);
    const visible = ids.filter((id) => inSample.has(id) && !removedSet.has(id));
    if (visible.length === 0) {
      hiddenActive++;
      continue;
    }
    for (const id of visible) figures.set(id, { zone, slot: slot++, ...lastSeen.get(id) });
  }
  removed.forEach((id, i) => figures.set(id, { zone: "pit", slot: i, ...lastSeen.get(id) }));

  return { figures, hiddenActive, hiddenRemoved, activeCount: slot, removedCount: removed.length, zone };
}

/**
 * Name tag, badge and colour of one figure, based on the row it was last seen in.
 * @returns {{tag:string, tagFull:string, badge:string|null, badgeFull:string|null, badgeIsNull:boolean,
 *            badgeColumn:string|null, color:number|"other"|"null"|null, colorValue:string|null}}
 */
export function figureLook(model, id, row, rowStep) {
  const entity = model.doc.entities[id];
  const table = model.tableByName.get(entity.table);
  const look = model.looks.get(entity.table);
  const step = model.steps[rowStep];

  let tagFull;
  let badgeColumn = null;
  let badgeValue = null;
  let badgeType = null;

  if (SOURCE_CLAUSES.has(step.clause)) {
    tagFull = nameTagText(entity, look);
    badgeColumn = step.clause === "WHERE"
      ? columnsMentioned(step.detail?.condition, table)[0] || look.badge
      : look.badge;
    if (badgeColumn) {
      badgeValue = entity.values[badgeColumn] ?? null;
      badgeType = columnType(table, badgeColumn);
    }
  } else {
    const types = step.columns.map((c) => (c.sourceColumn ? columnType(table, c.sourceColumn) : null));
    const first = formatValue(row.cells[0] ?? null, types[0]);
    tagFull = first.text;
    const bi = badgeIndex(model, rowStep);
    // Column 0 is already on the name tag: no duplicate badge.
    if (bi !== null && bi > 0 && bi < row.cells.length) {
      badgeColumn = step.columns[bi].label;
      badgeValue = row.cells[bi];
      badgeType = types[bi];
    }
  }

  const badge = badgeColumn ? formatValue(badgeValue, badgeType) : null;
  const colorValue = model.colorBy ? entity.values[model.colorBy] ?? null : null;
  return {
    tag: shorten(tagFull, TAG_MAX),
    tagFull,
    badge: badge ? shorten(badge.text, BADGE_MAX) : null,
    badgeFull: badge ? badge.text : null,
    badgeIsNull: badge ? badge.isNull : false,
    badgeColumn,
    color: model.colorScale ? colorSlot(model.colorScale, colorValue) : null,
    colorValue,
  };
}

/** Which result column goes on the badge from SELECT on: the sort key, else the 2nd column. */
function badgeIndex(model, rowStep) {
  for (let k = rowStep; k >= 0; k--) {
    const s = model.steps[k];
    if (s.clause === "ORDER_BY" && s.detail?.sortKeys?.length) {
      const idx = matchColumn(s.columns, s.detail.sortKeys[0].label);
      if (idx !== null) return idx;
      break;
    }
  }
  const cols = model.steps[rowStep].columns;
  return cols.length > 1 ? 1 : null;
}

/** Match a sort key / expression label ("s.name", "note") to a step column index. */
export function matchColumn(columns, label) {
  const bare = label.replace(/^\w+\./, "").toUpperCase();
  const idx = columns.findIndex(
    (c) => c.label.toUpperCase() === bare || (c.sourceColumn && c.sourceColumn.toUpperCase() === bare),
  );
  return idx >= 0 ? idx : null;
}

export function columnType(table, name) {
  const c = table?.columns.find((col) => col.name === name);
  return c ? c.type : null;
}

/** Type of each column of a step (null for computed columns). */
export function stepColumnTypes(model, step) {
  return step.columns.map((c) => {
    if (!c.sourceColumn) return null;
    const table = model.tableByName.get(c.sourceTable || model.primary);
    return columnType(table, c.sourceColumn);
  });
}

function unique(list) {
  return [...new Set(list)];
}
