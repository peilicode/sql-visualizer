// Display formatting of cell values (de-AT). Values arrive as strings, NULL as null.

/**
 * @param {string|null} value
 * @param {string} [type] Oracle type name (NUMBER, VARCHAR2, DATE, ...)
 * @returns {{text: string, isNull: boolean}}
 */
export function formatValue(value, type) {
  if (value === null || value === undefined) return { text: "NULL", isNull: true };
  const t = (type || "").toUpperCase();
  if (t === "NUMBER" || t === "FLOAT" || t === "BINARY_DOUBLE" || t === "BINARY_FLOAT") {
    return { text: value.replace(".", ","), isNull: false };
  }
  if (t === "DATE" || t.startsWith("TIMESTAMP")) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
    if (m) {
      const [, y, mo, d, h = "00", mi = "00", s = "00"] = m;
      const date = `${d}.${mo}.${y}`;
      return { text: h === "00" && mi === "00" && s === "00" ? date : `${date} ${h}:${mi}`, isNull: false };
    }
  }
  return { text: value, isNull: false };
}

/** Shorten long text for name tags and badges. */
export function shorten(text, max) {
  return text.length <= max ? text : text.slice(0, Math.max(1, max - 1)) + "…";
}
