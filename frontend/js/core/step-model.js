// Turns a step file (+ optional mapping) into a model the UI can render:
// figure instances and their lineage, visible rows per step, colours, and how each figure looks
// (name tag, badge) in a given row. Pure, no DOM.
import { buildColorScale, colorSlot } from "./colors.js";
import { formatValue, shorten } from "./format.js";
import { checkMapping, columnsMentioned, nameTagText, resolveLook } from "./mapping.js";
import { basketMembers, buildLineage, chooseVisible, entityOf, isHouseJoin } from "./scene.js";
import { dmlVisible, isDml } from "./dml-layout.js";

const SOURCE_CLAUSES = new Set(["FROM", "JOIN", "WHERE"]);
const DML_CLAUSES = new Set(["INSERT", "UPDATE", "DELETE", "ROLLBACK", "COMMIT"]);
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
  const sources = (doc.statement.sources?.length ? doc.statement.sources : [{ table: tables[0]?.name, alias: null }])
    .map((s) => ({ table: s.table, alias: s.alias ?? null, key: s.alias ?? s.table }));

  // Colours: one scale, defined by the first table's colour column. A parent table referenced by
  // that column (FK) gets the same colours via its key, so "class 1" and "KLASSE_ID 1" match.
  const primary = sources[0]?.table || null;
  const primaryLook = primary ? looks.get(primary) : null;
  const colorBy = primaryLook?.colorBy || null;
  const entitiesOf = (t) => Object.values(doc.entities).filter((e) => e.table === t);
  const colorColumnType = colorBy ? columnType(tableByName.get(primary), colorBy) : null;
  const fk = colorBy ? tableByName.get(primary).foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === colorBy) : null;
  const colorViaParent = fk && tableByName.has(fk.refTable) ? { table: fk.refTable, column: fk.refColumns[0] } : null;
  // Parent rows without children (e.g. an empty class) still get their own colour.
  const colorValues = colorBy ? entitiesOf(primary).map((e) => e.values[colorBy] ?? null) : [];
  if (colorViaParent) colorValues.push(...entitiesOf(colorViaParent.table).map((e) => e.values[colorViaParent.column] ?? null));
  const colorScale = colorBy ? buildColorScale(colorValues) : null;

  const lineage = buildLineage(doc);
  const houseSteps = new Set(doc.steps.map((_, k) => k).filter((k) => isHouseJoin(doc, k)));

  return {
    doc,
    steps: doc.steps,
    sources,
    tableByName,
    looks,
    warnings,
    primary,
    colorBy,
    colorColumnType,
    colorScale,
    colorViaParent,
    lineage,
    visible: chooseVisible(doc, lineage),
    houseSteps,
    baskets: basketMembers(doc, lineage),
    dml: isDml(doc) ? dmlVisible(doc) : null,
  };
}

/** Colour slot of an entity (number 0..5, "other", "null") or null = neutral. */
export function entityColor(model, entity) {
  if (!model.colorScale || !entity) return null;
  if (entity.table === model.primary) return colorSlot(model.colorScale, entity.values[model.colorBy] ?? null);
  if (model.colorViaParent && entity.table === model.colorViaParent.table) {
    return colorSlot(model.colorScale, entity.values[model.colorViaParent.column] ?? null);
  }
  return null;
}

/**
 * Name tag, badge and colour of one figure instance in `row` (seen at step `rowStep`, position `pos`).
 * @returns {{isNull:boolean, tag:string, tagFull:string, badge:string|null, badgeFull:string|null,
 *            badgeIsNull:boolean, badgeColumn:string|null, color:number|"other"|"null"|null}}
 */
export function figureLook(model, entityId, row, rowStep, pos) {
  if (!entityId) {
    return { isNull: true, tag: "NULL", tagFull: "NULL", badge: null, badgeFull: null, badgeIsNull: false, badgeColumn: null, color: "null" };
  }
  const entity = model.doc.entities[entityId];
  const table = model.tableByName.get(entity.table);
  const look = model.looks.get(entity.table);
  const step = model.steps[rowStep];
  const source = model.sources[pos];
  const single = model.sources.length === 1;

  let tagFull;
  let badgeColumn = null;
  let badgeValue = null;
  let badgeType = null;

  if (DML_CLAUSES.has(step.clause)) {
    // DML: the row's current values (after UPDATE), "old → new" for a changed column.
    const types = stepColumnTypes(model, step);
    const values = Object.fromEntries(step.columns.map((c, i) => [c.sourceColumn, row.cells[i]]));
    tagFull = nameTagText({ ...entity, values }, look);
    const change = row.changes?.[0];
    if (change) {
      const i = step.columns.findIndex((c) => c.sourceColumn === change.column);
      const from = formatValue(change.old, types[i]).text;
      const to = formatValue(change.new, types[i]);
      const text = `${from}→${to.text}`;
      return {
        isNull: false, tag: shorten(tagFull, TAG_MAX), tagFull, badge: shorten(text, BADGE_MAX + 4), badgeFull: text,
        badgeIsNull: false, badgeColumn: change.column, change: { column: change.column, old: from, new: to.text },
        color: entityColor(model, entity),
      };
    }
    badgeColumn = look.badge;
    if (badgeColumn) {
      badgeValue = values[badgeColumn] ?? null;
      badgeType = columnType(table, badgeColumn);
    }
  } else if (SOURCE_CLAUSES.has(step.clause)) {
    tagFull = nameTagText(entity, look);
    if (step.clause === "WHERE") {
      badgeColumn = columnsMentionedFor(step.detail?.condition, table, source, single)[0] || look.badge;
    } else {
      badgeColumn = look.badge;
    }
    if (badgeColumn) {
      badgeValue = entity.values[badgeColumn] ?? null;
      badgeType = columnType(table, badgeColumn);
    }
  } else {
    const types = stepColumnTypes(model, step);
    const mine = step.columns.map((c, i) => i).filter((i) => belongsTo(step.columns[i], source, single, pos === 0));
    if (mine.length) {
      tagFull = formatValue(row.cells[mine[0]] ?? null, types[mine[0]]).text;
    } else {
      tagFull = nameTagText(entity, look);
    }
    const bi = badgeIndex(model, rowStep, mine);
    if (bi !== null && bi !== mine[0] && bi < row.cells.length) {
      badgeColumn = step.columns[bi].label;
      badgeValue = row.cells[bi];
      badgeType = types[bi];
    }
  }

  const badge = badgeColumn ? formatValue(badgeValue, badgeType) : null;
  return {
    isNull: false,
    tag: shorten(tagFull, TAG_MAX),
    tagFull,
    badge: badge ? shorten(badge.text, BADGE_MAX) : null,
    badgeFull: badge ? badge.text : null,
    badgeIsNull: badge ? badge.isNull : false,
    badgeColumn,
    color: entityColor(model, entity),
  };
}

const BASKET_LINES = 3;

/**
 * Label of a basket (group row) at step `rowStep`: the group value(s) as tag, then up to 3
 * "column: value" lines (aggregates in GROUP BY / HAVING, the other SELECT columns later).
 * @returns {{isAll:boolean, isNullKey:boolean, tag:string, tagFull:string, lines:{label:string, value:string, isNull:boolean}[], members:number}}
 */
export function basketLook(model, row, rowStep) {
  const step = model.steps[rowStep];
  const types = stepColumnTypes(model, step);
  const isAll = row.rowId === "G:*";
  let keyIdx = [];
  if (!isAll) {
    const g = model.steps.find((s) => s.clause === "GROUP_BY")?.detail?.groupBy;
    const nKeys = g ? g.expressions.length : 1;
    const byGroupStep = step.clause === "GROUP_BY" || step.clause === "HAVING";
    keyIdx = byGroupStep ? [...Array(nKeys).keys()]
      : step.columns.map((c, i) => (c.sourceColumn ? i : -1)).filter((i) => i >= 0).slice(0, 1);
  }
  const fmt = (i) => formatValue(row.cells[i] ?? null, types[i]);
  const keyVals = keyIdx.map(fmt);
  const tagFull = keyVals.map((v) => v.text).join(" | ");
  const lines = step.columns.map((c, i) => i).filter((i) => !keyIdx.includes(i)).slice(0, BASKET_LINES)
    .map((i) => {
      const v = fmt(i);
      return { label: step.columns[i].label, value: shorten(v.text, BADGE_MAX + 3), isNull: v.isNull };
    });
  return {
    isAll,
    isNullKey: keyVals.length > 0 && keyVals.every((v) => v.isNull),
    tag: shorten(tagFull, TAG_MAX + 4),
    tagFull,
    lines,
    members: row.members?.length ?? 0,
  };
}

/** Does a result column come from this source? Computed columns belong to the first source. */
function belongsTo(col, source, single, isFirst) {
  if (single) return true;
  if (!col.sourceColumn) return isFirst;
  return (col.sourceAlias ?? col.sourceTable) === (source.alias ?? source.table);
}

/** Columns of the condition that refer to this source ("s.note" → only for alias s). */
function columnsMentionedFor(text, table, source, single) {
  if (!text) return [];
  if (single) return columnsMentioned(text, table);
  const alias = source.alias;
  return columnsMentioned(text, table).filter((c) => {
    if (!alias) return true;
    return new RegExp(`(^|[^\\w$#])${alias}\\.${c}(?![\\w$#])`, "i").test(text);
  });
}

/** Badge column from SELECT on: the first sort key if it belongs to this figure, else its 2nd column. */
function badgeIndex(model, rowStep, mine) {
  for (let k = rowStep; k >= 0; k--) {
    const s = model.steps[k];
    if (s.clause === "ORDER_BY" && s.detail?.sortKeys?.length) {
      const idx = matchColumn(s.columns, s.detail.sortKeys[0].label);
      if (idx !== null && mine.includes(idx)) return idx;
      break;
    }
  }
  return mine.length > 1 ? mine[1] : null;
}

/** Match a sort key / expression label ("s.name", "note") to a step column index. */
export function matchColumn(columns, label) {
  const m = /^(\w+)\.(\w+)$/.exec(label);
  const alias = m ? m[1].toUpperCase() : null;
  const bare = (m ? m[2] : label).toUpperCase();
  const idx = columns.findIndex((c) => {
    const sameName = c.label.toUpperCase() === bare || c.label.toUpperCase() === label.toUpperCase()
      || (c.sourceColumn && c.sourceColumn.toUpperCase() === bare);
    if (!sameName) return false;
    return !alias || !c.sourceAlias || c.sourceAlias.toUpperCase() === alias;
  });
  return idx >= 0 ? idx : null;
}

export function columnType(table, name) {
  const c = table?.columns.find((col) => col.name === name);
  return c ? c.type : null;
}

/** Type of each column of a step (computed columns: their `type`, else null). */
export function stepColumnTypes(model, step) {
  return step.columns.map((c) => {
    if (c.type) return c.type;
    if (!c.sourceColumn) return null;
    const table = model.tableByName.get(c.sourceTable || model.primary);
    return columnType(table, c.sourceColumn);
  });
}

export { entityOf };
