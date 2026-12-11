// Small DOM helpers. Text is always set via textContent (never innerHTML with data).
import { CODE_PARAMS } from "../core/constants.js";

/**
 * Create an element. attrs: class, text, hidden, dataset, and any attribute (aria-*, role, …).
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {(Node|string|null|false)[]} [children]
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "hidden") node.hidden = true;
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) {
    if (c === null || c === false || c === undefined) continue;
    node.append(c);
  }
  return node;
}

/** Render translator parts; parameters listed in CODE_PARAMS become <code>. */
export function renderParts(parts) {
  const frag = document.createDocumentFragment();
  for (const p of parts) {
    if (p.text !== undefined) frag.append(p.text);
    else if (CODE_PARAMS.includes(p.param)) frag.append(el("code", { text: p.value }));
    else frag.append(p.value);
  }
  return frag;
}

/** Fill static texts: data-i18n → textContent, data-i18n-aria → aria-label (+ title on icon buttons). */
export function applyStaticI18n(root, i18n) {
  for (const node of root.querySelectorAll("[data-i18n]")) {
    node.textContent = i18n.t(node.dataset.i18n);
  }
  for (const node of root.querySelectorAll("[data-i18n-aria]")) {
    const label = i18n.t(node.dataset.i18nAria);
    node.setAttribute("aria-label", label);
    if (node.classList.contains("btn-icon")) node.title = label;
  }
}

/** Format a speed factor for de-AT (1.5 → "1,5"). */
export const decimalDe = (n) => String(n).replace(".", ",");
