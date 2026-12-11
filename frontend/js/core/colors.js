// Deterministic body colours: at most MAX_COLORS distinct values, the rest "other".
import { MAX_COLORS } from "./constants.js";

/** Palette slot ids; actual colours live in CSS (--fig-c0 … --fig-c5, --fig-other). */
export const PALETTE_SIZE = MAX_COLORS;

function compareValues(a, b) {
  const na = Number(a), nb = Number(b);
  if (a !== "" && b !== "" && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Build a colour scale from all values of the colour column.
 * Order: sorted values (numbers numerically) → slot 0..MAX_COLORS-1, rest → "other".
 * @param {(string|null)[]} values
 * @returns {{slots: Map<string, number>, hasOther: boolean, hasNull: boolean, entries: {value:string|null, slot:number|"other"|"null"}[]}}
 */
export function buildColorScale(values) {
  const distinct = [...new Set(values.filter((v) => v !== null))].sort(compareValues);
  const slots = new Map();
  distinct.slice(0, MAX_COLORS).forEach((v, i) => slots.set(v, i));
  const hasOther = distinct.length > MAX_COLORS;
  const hasNull = values.some((v) => v === null);
  const entries = distinct.slice(0, MAX_COLORS).map((v, i) => ({ value: v, slot: i }));
  if (hasOther) entries.push({ value: null, slot: "other" });
  if (hasNull) entries.push({ value: null, slot: "null" });
  return { slots, hasOther, hasNull, entries };
}

/** @returns {number|"other"|"null"} */
export function colorSlot(scale, value) {
  if (value === null || value === undefined) return "null";
  return scale.slots.has(value) ? scale.slots.get(value) : "other";
}
