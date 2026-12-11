// Minimal test harness + tests for frontend/js/core (pure modules).
import { createTranslator } from "../../frontend/js/core/i18n.js";
import { formatValue, shorten } from "../../frontend/js/core/format.js";
import { splitByRange, normalizeSql } from "../../frontend/js/core/sql-range.js";
import { buildColorScale, colorSlot } from "../../frontend/js/core/colors.js";
import { resolveLook, nameTagText, columnsMentioned, checkMapping } from "../../frontend/js/core/mapping.js";
import { buildModel, selectSample, figurePositions, figureLook } from "../../frontend/js/core/step-model.js";
import { computeLayout } from "../../frontend/js/core/layout.js";
import { initialPlayer, playerReducer } from "../../frontend/js/core/player.js";
import { FIGURE_LIMIT, GEOMETRY } from "../../frontend/js/core/constants.js";
import strings from "../../frontend/js/i18n/de-AT.js";

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, msg: e && e.message ? e.message : String(e) }); }
}
function eq(actual, expected, msg = "") {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg} expected ${b}, got ${a}`);
}
function ok(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
const fetchJson = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
const DEMO = "../../frontend/demo/";

// ---------------------------------------------------------------- i18n
await test("i18n: params and plural", () => {
  const i = createTranslator({ a: "{n} {n:Zeile|Zeilen} in {t}" });
  eq(i.t("a", { n: 1, t: "X" }), "1 Zeile in X");
  eq(i.t("a", { n: 0, t: "X" }), "0 Zeilen in X");
  eq(i.t("missing"), "⟦missing⟧");
});
await test("i18n: every key used by demo files exists in de-AT", async () => {
  const index = await fetchJson(DEMO + "index.json");
  const i = createTranslator(strings);
  const missing = new Set();
  for (const ds of index.datasets) for (const ex of ds.examples) {
    const doc = await fetchJson(DEMO + ex.file);
    const msgs = [...(doc.notices || [])];
    for (const s of doc.steps) {
      msgs.push(s.explanation, ...(s.hints || []));
      for (const r of s.rows) if (r.note) msgs.push(r.note);
      if (!i.has(`clause.${s.clause}`)) missing.add(`clause.${s.clause}`);
    }
    if (doc.error?.friendly) msgs.push(doc.error.friendly);
    for (const m of msgs) if (!i.has(m.key)) missing.add(m.key);
  }
  eq([...missing], []);
});

// ---------------------------------------------------------------- format
await test("format: numbers, dates, NULL", () => {
  eq(formatValue("0.69", "NUMBER"), { text: "0,69", isNull: false });
  eq(formatValue("2026-09-01T00:00:00", "DATE").text, "01.09.2026");
  eq(formatValue("2026-11-18T06:00:00", "DATE").text, "18.11.2026 06:00");
  eq(formatValue(null, "VARCHAR2"), { text: "NULL", isNull: true });
  eq(shorten("Mineralwasser 6x1,5 l", 8), "Mineral…");
});

// ---------------------------------------------------------------- sql-range
await test("sql-range: split and normalise", () => {
  eq(splitByRange("SELECT a FROM t", { start: 9, end: 15 }).map((s) => s.mark), [null, "step"]);
  eq(splitByRange("abc", null), [{ text: "abc", mark: null }]);
  eq(normalizeSql("SELECT  a\nFROM t;"), "select a from t");
});

// ---------------------------------------------------------------- colours
await test("colors: max 6 slots, rest other, NULL separate, numeric order", () => {
  const s = buildColorScale(["10", "2", "3", "4", "5", "6", "7", "8", null, "2"]);
  eq(colorSlot(s, "2"), 0);
  eq(colorSlot(s, "10"), "other");   // 10 sorts last numerically
  eq(colorSlot(s, null), "null");
  ok(s.hasOther && s.hasNull, "flags");
  eq(s.entries.length, 8);
});

// ---------------------------------------------------------------- mapping
const T = (cols, pk, fks = []) => ({
  name: "T", columns: cols.map(([name, type]) => ({ name, type, nullable: true })),
  primaryKey: pk ? { name: "PK", columns: pk } : null, uniqueKeys: [], foreignKeys: fks,
});
await test("mapping: name tag = first non-key text column", () => {
  const t = T([["ID", "NUMBER"], ["CODE_ID", "VARCHAR2"], ["NAME", "VARCHAR2"]], ["ID"],
    [{ columns: ["CODE_ID"], refTable: "X", refColumns: ["ID"] }]);
  const look = resolveLook(t);
  eq(look.nameTag, ["NAME"]);
  eq(look.colorBy, "CODE_ID");
});
await test("mapping: fallback to key, composite key shown as (a|b)", () => {
  const t = T([["A", "NUMBER"], ["B", "NUMBER"]], ["A", "B"]);
  const look = resolveLook(t);
  eq(look.nameTag, null);
  eq(nameTagText({ key: { A: "1", B: "3" }, values: { A: "1", B: "3" } }, look), "(1|3)");
});
await test("mapping: override and unknown columns ignored with warning", () => {
  const t = T([["ID", "NUMBER"], ["NAME", "VARCHAR2"]], ["ID"]);
  const look = resolveLook(t, { nameTag: "NOPE", colorBy: null, badge: "ID" });
  eq(look.nameTag, ["NAME"]);
  eq(look.colorBy, null);
  eq(look.badge, "ID");
  eq(checkMapping({ formatVersion: "1.0", tables: { T: { nameTag: "NOPE" } } }, [t]).length, 1);
});
await test("mapping: columnsMentioned with alias", () => {
  const t = T([["NOTE", "NUMBER"], ["NAME", "VARCHAR2"]], null);
  eq(columnsMentioned("s.note <= 3", t), ["NOTE"]);
  eq(columnsMentioned("notenschnitt > 1", t), []);
});

// ---------------------------------------------------------------- player
await test("player: steps, bounds, play to end", () => {
  let s = initialPlayer(4);
  s = playerReducer(s, { type: "prev" }); eq(s.index, 0);
  s = playerReducer(s, { type: "goto", index: 99 }); eq(s.index, 3);
  s = playerReducer(s, { type: "play" }); eq([s.index, s.playing], [0, true]); // restart at end
  for (let i = 0; i < 5; i++) s = playerReducer(s, { type: "tick" });
  eq([s.index, s.playing], [3, false]);
  s = playerReducer(s, { type: "speed", speed: 3 }); eq(s.speed, 1);
  s = playerReducer(s, { type: "speed", speed: 2 }); eq(s.speed, 2);
});

// ---------------------------------------------------------------- model + layout on all demo files
const index = await fetchJson(DEMO + "index.json");
const mappings = { esl: await fetchJson(DEMO + "mappings/esl.json") };

await test("model: sample prefers result rows (Aktionspreise, 21 rows)", async () => {
  const doc = await fetchJson(DEMO + "esl/03-aktionspreise.json");
  const sample = selectSample(doc, FIGURE_LIMIT);
  eq(sample.length, 15);
  for (const id of ["PREIS#16", "PREIS#17", "PREIS#18", "PREIS#19", "PREIS#20", "PREIS#21"]) ok(sample.includes(id), id);
});
await test("model: WHERE sends removed rows to the pit, NULL row too", async () => {
  const doc = await fetchJson(DEMO + "schule/01-where-order-by.json");
  const m = buildModel(doc, null);
  const p = figurePositions(m, 1);
  eq(p.figures.get("SCHUELER#8").zone, "pit");   // Ivo, NOTE NULL
  eq(p.figures.get("SCHUELER#2").zone, "pit");   // Ben, 4
  eq(p.figures.get("SCHUELER#1").zone, "result");
  eq(p.removedCount, 3);
  const look = figureLook(m, "SCHUELER#1", p.figures.get("SCHUELER#1").row, 1);
  eq([look.tag, look.badge, look.badgeColumn], ["Lena", "1", "NOTE"]);
});
await test("model: ORDER BY order matches result", async () => {
  const doc = await fetchJson(DEMO + "schule/01-where-order-by.json");
  const m = buildModel(doc, null);
  const p = figurePositions(m, 3);
  const order = [...p.figures].filter(([, f]) => f.zone === "result").sort((a, b) => a[1].slot - b[1].slot)
    .map(([id]) => doc.entities[id].values.NAME);
  eq(order, ["Anna", "Clara", "Fatima", "Hannah", "Lena"]);
});
await test("model: mapping overrides tag (PREIS_ID) and colour (ESL.STATUS)", async () => {
  const preis = buildModel(await fetchJson(DEMO + "esl/03-aktionspreise.json"), mappings.esl);
  const f = figurePositions(preis, 0).figures.get("PREIS#16");
  eq(figureLook(preis, "PREIS#16", f.row, 0).tag, "16");
  const esl = buildModel(await fetchJson(DEMO + "esl/01-batterie-schwach.json"), mappings.esl);
  eq(esl.colorBy, "STATUS");
});

for (const ds of index.datasets) for (const ex of ds.examples) {
  await test(`layout: ${ex.file} – all steps, no overlap, inside stage`, async () => {
    const doc = await fetchJson(DEMO + ex.file);
    const m = buildModel(doc, mappings[doc.dataset] || null);
    if (doc.error) { eq(doc.steps.length, 0); return; }
    ok(m.sample.length <= FIGURE_LIMIT, "figure limit");
    for (const width of [340, 820, 1200]) {
      for (let k = 0; k < doc.steps.length; k++) {
        const L = computeLayout(m, k, { availableWidth: width });
        eq(L.figures.length, m.sample.length, `step ${k}: every sampled figure placed`);
        const spots = new Set();
        for (const f of L.figures) {
          const key = `${Math.round(f.x)}:${Math.round(f.y)}`;
          ok(!spots.has(key), `step ${k} width ${width}: two figures at ${key}`);
          spots.add(key);
          ok(f.x >= 0 && f.x + GEOMETRY.figW * f.scale <= L.width + 1, `step ${k}: x out of stage`);
          ok(f.y >= 0 && f.y + GEOMETRY.figH * f.scale <= L.height + 1, `step ${k} width ${width}: y out of stage (${f.y})`);
        }
        // hidden + shown = rows of this step (kept ones)
        const kept = doc.steps[k].rows.filter((r) => r.status !== "removed").length;
        const shownActive = L.figures.filter((f) => f.zone !== "pit").length;
        const chip = L.chips.find((c) => c.zone !== "pit");
        eq(shownActive + (chip ? chip.count : 0), kept, `step ${k}: shown + chip = kept rows`);
      }
    }
  });
}

// ---------------------------------------------------------------- report
const failed = results.filter((r) => !r.ok);
const out = document.getElementById("out");
for (const r of results) {
  const line = document.createElement("div");
  line.className = r.ok ? "pass" : "fail";
  line.textContent = `${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : " — " + r.msg}`;
  out.append(line);
}
out.append(`\n${results.length} tests, ${failed.length} failed\n`);
document.title = failed.length ? `core tests: FAIL (${failed.length})` : `core tests: PASS (${results.length})`;
document.body.dataset.result = failed.length ? "fail" : "pass";
