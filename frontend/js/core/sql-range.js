// Split SQL text into segments for highlighting. Pure.

/**
 * @param {string} sql
 * @param {{start:number,end:number}|null} range
 * @param {string} kind  "step" | "error"
 * @returns {{text:string, mark:string|null}[]}
 */
export function splitByRange(sql, range, kind = "step") {
  if (!range || range.start >= range.end || range.end > sql.length) {
    return [{ text: sql, mark: null }];
  }
  return [
    { text: sql.slice(0, range.start), mark: null },
    { text: sql.slice(range.start, range.end), mark: kind },
    { text: sql.slice(range.end), mark: null },
  ].filter((s) => s.text.length > 0);
}

/** Normalise SQL for "is this the same query?" checks in demo mode. */
export function normalizeSql(sql) {
  return sql.replace(/;\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();
}
