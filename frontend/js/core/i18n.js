// Tiny translator: "{name}" inserts a parameter, "{count:Zeile|Zeilen}" picks
// singular/plural by the numeric parameter "count". Pure, no DOM.

const TOKEN = /\{(\w+)(?::([^|}]*)\|([^}]*))?\}/g;

/**
 * @param {Record<string,string>} dict
 */
export function createTranslator(dict) {
  /** Split a template into text and parameter parts (for safe DOM rendering). */
  function parts(key, params = {}) {
    const template = dict[key];
    if (template === undefined) {
      return [{ text: `⟦${key}⟧` }]; // visible marker for missing keys
    }
    const out = [];
    let last = 0;
    for (const m of template.matchAll(TOKEN)) {
      if (m.index > last) out.push({ text: template.slice(last, m.index) });
      const [, name, one, other] = m;
      const value = params[name];
      if (one !== undefined) {
        out.push({ text: Number(value) === 1 ? one : other });
      } else {
        out.push({ param: name, value: value === null || value === undefined ? "" : String(value) });
      }
      last = m.index + m[0].length;
    }
    if (last < template.length) out.push({ text: template.slice(last) });
    return out;
  }

  /** Plain string version. */
  function t(key, params) {
    return parts(key, params).map((p) => (p.text !== undefined ? p.text : p.value)).join("");
  }

  return { t, parts, has: (key) => key in dict };
}
