// Decides how a table's rows look as figures: name tag, colour column, default badge.
// Heuristics + optional per-dataset mapping file (schema/mapping.schema.json). Pure.

const TEXT_TYPES = new Set(["VARCHAR2", "NVARCHAR2", "CHAR", "NCHAR", "VARCHAR", "CLOB"]);

/**
 * Light structural check of a mapping file against the step file's schema.
 * Unknown tables/columns are reported and ignored (never fatal).
 * Full JSON Schema validation runs in tools/validate_json.py.
 * @returns {string[]} warnings (English, developer-facing; shown in console)
 */
export function checkMapping(mapping, tables) {
  const warnings = [];
  if (!mapping) return warnings;
  if (mapping.formatVersion !== "1.0") warnings.push(`mapping: unsupported formatVersion ${mapping.formatVersion}`);
  const byName = new Map(tables.map((t) => [t.name, t]));
  for (const [tableName, entry] of Object.entries(mapping.tables || {})) {
    const table = byName.get(tableName);
    if (!table) continue; // table not part of this statement: fine
    const cols = new Set(table.columns.map((c) => c.name));
    const refs = [entry.colorBy, entry.badge, ...(Array.isArray(entry.nameTag) ? entry.nameTag : [entry.nameTag])];
    for (const ref of refs) {
      if (ref && !cols.has(ref)) warnings.push(`mapping ${tableName}: unknown column ${ref} (ignored)`);
    }
  }
  return warnings;
}

/**
 * @param {object} table   table metadata from the step file
 * @param {object} [entry] mapping entry for this table
 * @returns {{displayName:string, nameTag:string[]|null, colorBy:string|null, badge:string|null, keyColumns:string[]}}
 */
export function resolveLook(table, entry = {}) {
  const cols = new Set(table.columns.map((c) => c.name));
  const valid = (c) => (c && cols.has(c) ? c : null);
  const keyColumns = table.primaryKey ? table.primaryKey.columns : [];

  // Name tag: mapping, else first non-key text column, else null (= key value fallback).
  let nameTag = null;
  if (entry.nameTag) {
    const list = (Array.isArray(entry.nameTag) ? entry.nameTag : [entry.nameTag]).filter(valid);
    if (list.length) nameTag = list;
  }
  if (!nameTag) {
    const keyish = new Set([
      ...keyColumns,
      ...table.foreignKeys.flatMap((fk) => fk.columns),
    ]);
    const text = table.columns.find((c) => TEXT_TYPES.has(c.type.toUpperCase()) && !keyish.has(c.name));
    if (text) nameTag = [text.name];
  }

  // Colour: mapping (null allowed = one neutral colour), else first FK column, else none.
  let colorBy;
  if (entry && Object.prototype.hasOwnProperty.call(entry, "colorBy")) {
    colorBy = valid(entry.colorBy);
  } else {
    colorBy = table.foreignKeys.length ? table.foreignKeys[0].columns[0] : null;
  }

  return {
    displayName: entry.displayName || table.name,
    nameTag,
    colorBy,
    badge: valid(entry.badge),
    keyColumns,
  };
}

/**
 * Name tag text for an entity: configured columns, else key value(s).
 * Composite keys are shown as "(a|b)". NULL parts are shown as "NULL".
 */
export function nameTagText(entity, look) {
  if (look.nameTag) {
    const parts = look.nameTag.map((c) => entity.values[c]).filter((v) => v !== null && v !== undefined);
    if (parts.length) return parts.join(" ");
  }
  const keys = look.keyColumns.length ? look.keyColumns : Object.keys(entity.key);
  const vals = keys.map((c) => entity.key[c] ?? entity.values[c] ?? null).map((v) => (v === null ? "NULL" : v));
  if (vals.length === 0) return entity.rowid || "?";
  return vals.length === 1 ? vals[0] : `(${vals.join("|")})`;
}

/**
 * Find column names of `table` mentioned in a condition / sort expression.
 * Matches whole words, case-insensitive, optional "alias." prefix.
 */
export function columnsMentioned(text, table) {
  if (!text) return [];
  const found = [];
  for (const c of table.columns) {
    const re = new RegExp(`(^|[^\\w$#])(\\w+\\.)?${c.name}(?![\\w$#])`, "i");
    const m = re.exec(text);
    if (m) found.push({ name: c.name, at: m.index });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.name);
}
