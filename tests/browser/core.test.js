// Minimal test harness + tests for frontend/js/core (pure modules).
import { createTranslator } from "../../frontend/js/core/i18n.js";
import { formatValue, shorten } from "../../frontend/js/core/format.js";
import { splitByRange, normalizeSql } from "../../frontend/js/core/sql-range.js";
import { buildColorScale, colorSlot } from "../../frontend/js/core/colors.js";
import { resolveLook, nameTagText, columnsMentioned, checkMapping } from "../../frontend/js/core/mapping.js";
import { buildModel, figureLook, basketLook } from "../../frontend/js/core/step-model.js";
import { sceneAt, droppedRightOnly } from "../../frontend/js/core/scene.js";
import { computeLayout } from "../../frontend/js/core/layout.js";
import { computeErd, ddlVisibility, ddlStepKind } from "../../frontend/js/core/erd.js";
import { initialPlayer, playerReducer } from "../../frontend/js/core/player.js";
import { FIGURE_LIMIT, GEOMETRY } from "../../frontend/js/core/constants.js";
import strings from "../../frontend/js/i18n/de-AT.js";
import { clampZoom, stepZoom, fitZoom, scrollAfterZoom } from "../../frontend/js/core/zoom.js";
import { parseLayout, serializeLayout, toggled, withSplit, withEditorHeight, gridMode, defaultLayout } from "../../frontend/js/core/layout-prefs.js";
import { TOPICS, availableFilters, filterExamples, groupByTopic, parseFilter, topicOf } from "../../frontend/js/core/examples.js";
import { PROGRESS_KEY, flattenTasks, parseProgress, recordAttempt, serializeProgress, isSolved, attempts, countSolved, taskKey, schemaSummary, schemaOnlyDoc } from "../../frontend/js/core/tasks.js";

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

// ---------------------------------------------------------------- tasks
await test("tasks: progress parse, attempts, solved stays solved, broken storage", () => {
  eq(parseProgress(null), { version: 1, tasks: {} });
  eq(parseProgress("{nope"), { version: 1, tasks: {} });
  eq(parseProgress('{"tasks":{"x":{"solved":true},"a/b":{"solved":"yes","attempts":-3},"c/d":{"solved":true,"attempts":2}}}').tasks,
    { "a/b": { solved: false, attempts: 0 }, "c/d": { solved: true, attempts: 2 } });
  let p = parseProgress(null);
  p = recordAttempt(p, "schule/s01", false);
  p = recordAttempt(p, "schule/s01", true);
  p = recordAttempt(p, "schule/s01", false);
  ok(isSolved(p, "schule/s01") && attempts(p, "schule/s01") === 3, "solved after 3 attempts");
  eq(parseProgress(serializeProgress(p)), p);
  eq(PROGRESS_KEY, "sqlbuehne.progress.v1");
  eq(taskKey("esl", "e01"), "esl/e01");
});
await test("tasks: schema summary marks PK and single-column FK; schema-only doc builds a model", async () => {
  const index = await fetchJson(DEMO + "tasks/index.json");
  const schule = index.sets.find((s) => s.id === "schule");
  const sum = schemaSummary(schule.schema.tables);
  eq(sum.map((t) => t.name), ["KLASSE", "SCHUELER"]);
  eq(sum[1].columns.find((c) => c.name === "KLASSE_ID"), { name: "KLASSE_ID", pk: false, ref: "KLASSE" });
  eq(sum[1].columns.find((c) => c.name === "ID").pk, true);
  const model = buildModel(schemaOnlyDoc(schule.schema.tables, "schule"), null);
  eq(computeErd(model, -1).boxes.length, 2);
  const esl = index.sets.find((s) => s.id === "esl");
  eq(computeErd(buildModel(schemaOnlyDoc(esl.schema.tables, "esl"), null), -1, { availableWidth: 900 }).boxes.length, 11);
});
await test("examples: topic filters, grouping in topic order, unknown topics as Sonstige", async () => {
  const ex = [
    { file: "a", topic: "dml" }, { file: "b", topic: "select", error: true }, { file: "c", topic: "select" },
    { file: "d", topic: "dml", error: true },
  ];
  eq(availableFilters(ex), ["all", "select", "dml", "errors"]);
  eq(availableFilters([{ topic: "join" }]), ["all", "join"]);
  eq(filterExamples(ex, "all").length, 4);
  eq(filterExamples(ex, "errors").map((e) => e.file), ["b", "d"]);
  eq(filterExamples(ex, "select").map((e) => e.file), ["b", "c"]);
  eq(groupByTopic(ex).map((g) => [g.topic, g.items.map((e) => e.file)]), [["select", ["b", "c"]], ["dml", ["a", "d"]]]);
  eq(groupByTopic([{ t: "WHERE" }, { t: "join" }], (x) => x.t).map((g) => g.topic), ["join", "other"]);
  eq([topicOf("ddl"), topicOf("LEFT JOIN"), topicOf(undefined)], ["ddl", "other", "other"]);
  eq([parseFilter("dml", ["all", "dml"]), parseFilter("ddl", ["all", "dml"]), parseFilter(null, ["all"])], ["dml", "all", "all"]);
  // the demo index: every topic is known, every example has a Wozu line, all 9 error examples are flagged
  const index = await (await fetch("../../frontend/demo/index.json")).json();
  const all = index.datasets.flatMap((d) => d.examples);
  ok(all.every((e) => TOPICS.includes(e.topic) && e.purpose), "topic and purpose for every example");
  eq(all.filter((e) => e.error).map((e) => e.file.slice(0, 9)),
    ["schule/05", "schule/23", "schule/27", "schule/28", "schule/29", "schule/30", "schule/31", "schule/32", "schule/37"]);
  ok(TOPICS.every((t) => strings[`topic.${t}`]) && strings["topic.other"], "a German label for every topic");
});
await test("erd: FK lines never cross a table box, start at the FK column and end at the key column", async () => {
  const index = await (await fetch("../../frontend/demo/tasks/index.json")).json();
  const esl = index.sets.find((s) => s.id === "esl");
  const model = buildModel(schemaOnlyDoc(esl.schema.tables, "esl"), null);
  for (const w of [300, 600, 900, 1400]) {
    const erd = computeErd(model, -1, { availableWidth: w });
    eq(erd.lines.length, esl.schema.tables.reduce((n, t) => n + t.foreignKeys.length, 0));
    for (const l of erd.lines) {
      const pts = [];
      let x = 0, y = 0;
      for (const [, cmd, v] of l.path.matchAll(/([MHV])\s*([-\d.]+)(?:\s+([-\d.]+))?/g)) {
        if (cmd === "M") { [x, y] = l.path.slice(1).trim().split(/\s+/).map(Number); }
        else if (cmd === "H") x = Number(v);
        else y = Number(v);
        pts.push([x, y]);
      }
      eq(pts[0], [l.start.x, l.start.y]);
      eq(pts[pts.length - 1], [l.end.x, l.end.y]);
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        for (const box of erd.boxes) {
          const inside = Math.max(a[0], b[0]) > box.x + 0.5 && Math.min(a[0], b[0]) < box.x + box.w - 0.5
            && Math.max(a[1], b[1]) > box.y + 0.5 && Math.min(a[1], b[1]) < box.y + box.h - 0.5;
          ok(!inside, `width ${w}: ${l.key} crosses ${box.table}`);
        }
      }
    }
    const child = erd.boxes.find((b) => b.table === "ESL");
    const fw = erd.lines.find((l) => l.child === "ESL" && l.parent === "FIRMWARE");
    eq(fw.start.y, child.columns.find((c) => c.name === "FIRMWARE_ID").y + 12);
  }
});
await test("tasks: demo index lists every task with a recorded, animatable solution", async () => {
  const index = await fetchJson(DEMO + "tasks/index.json");
  const list = flattenTasks(index);
  ok(list.length >= 20, `tasks: ${list.length}`);
  eq(countSolved(recordAttempt(parseProgress(null), list[0].key, true), list), { solved: 1, total: list.length });
  const i = createTranslator(strings);
  const problems = [];
  for (const { key, set, task } of list) {
    ok(!("solution" in task), `${key}: solution SQL in the demo index`);
    const doc = await fetchJson(DEMO + task.file);
    const mapping = await fetchJson(`${DEMO}mappings/${set.dataset}.json`).catch(() => null);
    const model = buildModel(doc, mapping);
    if (model.warnings.length) problems.push(`${key}: ${model.warnings.join("; ")}`);
    for (const s of doc.steps) for (const m of [s.explanation, ...(s.hints || [])]) if (!i.has(m.key)) problems.push(`${key}: ${m.key}`);
  }
  eq(problems, []);
});

// ---------------------------------------------------------------- zoom + layout
await test("zoom: clamp, steps, fit only shrinks, pointer stays in place", () => {
  eq([clampZoom(9), clampZoom(0.01), clampZoom(NaN)], [2.5, 0.25, 1]);
  eq([stepZoom(1, 1), stepZoom(1, -1), stepZoom(2.5, 1), stepZoom(0.25, -1)], [1.1, 0.9, 2.5, 0.25]);
  eq([stepZoom(0.997, 1), stepZoom(1.004, -1)], [1.1, 0.9]); // fit gives 99.7 %, shown as 100 %
  eq([fitZoom(2000, 1000), fitZoom(500, 1000), fitZoom(0, 1000)], [0.5, 1, 1]);
  // content point under the pointer: (100 + 50) / 1 = 150 → at zoom 2 it is at 300, pointer still at 50
  eq(scrollAfterZoom(100, 50, 1, 2), 250);
});
await test("layout prefs: defaults, clamping, broken storage, rail for a collapsed table, stacked without stage column", () => {
  eq(parseLayout(null), defaultLayout());
  eq(parseLayout("{oops"), defaultLayout());
  const l = parseLayout('{"split":95,"editorHeight":20,"collapsed":{"table":true,"x":true,"stage":"yes"}}');
  eq([l.split, l.editorHeight, l.collapsed.table, l.collapsed.stage, "x" in l.collapsed], [80, 100, true, false, false]);
  eq(parseLayout(serializeLayout(l)), l);
  eq(withSplit(defaultLayout(), 12.4).split, 30);
  eq(withEditorHeight(defaultLayout(), null).editorHeight, null);
  eq(gridMode(defaultLayout()), "split");
  eq(gridMode(toggled(defaultLayout(), "table")), "rail");
  eq(gridMode(toggled(defaultLayout(), "stage")), "split");
  eq(gridMode(toggled(toggled(defaultLayout(), "stage"), "explain")), "stacked");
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

const unitOf = (sc, entityId) => sc.units.find((u) => u.row.entities.includes(entityId));
const figOf = (L, key) => L.figures.find((f) => f.key === key);

await test("model: visible rows prefer result rows (Aktionspreise, 21 rows)", async () => {
  const doc = await fetchJson(DEMO + "esl/03-aktionspreise.json");
  const m = buildModel(doc, mappings.esl);
  eq(m.visible[0].size, 15);
  for (const id of ["PREIS#16", "PREIS#17", "PREIS#18", "PREIS#19", "PREIS#20", "PREIS#21"]) ok(m.visible[0].has(id), id);
});
await test("model: WHERE sends removed rows to the pit, NULL row too", async () => {
  const doc = await fetchJson(DEMO + "schule/01-where-order-by.json");
  const m = buildModel(doc, null);
  const L = computeLayout(m, 1);
  eq(figOf(L, "SCHUELER#8~0").zone, "pit");   // Ivo, NOTE NULL
  eq(figOf(L, "SCHUELER#2~0").zone, "pit");   // Ben, 4
  eq(figOf(L, "SCHUELER#1~0").zone, "result");
  eq(sceneAt(m, 1).removed.length, 3);
  const f = figOf(L, "SCHUELER#1~0");
  const look = figureLook(m, f.entityId, f.row, f.rowStep, f.pos);
  eq([look.tag, look.badge, look.badgeColumn], ["Lena", "1", "NOTE"]);
});
await test("model: ORDER BY order matches result", async () => {
  const doc = await fetchJson(DEMO + "schule/01-where-order-by.json");
  const m = buildModel(doc, null);
  const order = sceneAt(m, 3).units.map((u) => doc.entities[u.row.entities[0]].values.NAME);
  eq(order, ["Anna", "Clara", "Fatima", "Hannah", "Lena"]);
});
await test("model: mapping overrides tag (PREIS_ID) and colour (ESL.STATUS)", async () => {
  const preis = buildModel(await fetchJson(DEMO + "esl/03-aktionspreise.json"), mappings.esl);
  const f = figOf(computeLayout(preis, 0), "PREIS#16~0");
  eq(figureLook(preis, f.entityId, f.row, f.rowStep, f.pos).tag, "16");
  const esl = buildModel(await fetchJson(DEMO + "esl/01-batterie-schwach.json"), mappings.esl);
  eq(esl.colorBy, "STATUS");
});

// ---------------------------------------------------------------- JOIN
await test("join: INNER is drawn as houses, 3DHIF house is gone, figure keeps its instance", async () => {
  const doc = await fetchJson(DEMO + "schule/06-inner-join.json");
  const m = buildModel(doc, null);
  ok(m.houseSteps.has(1), "JOIN step drawn as houses");
  const L = computeLayout(m, 1, { availableWidth: 1200 });
  const houses = L.props.filter((p) => p.type === "house");
  eq(houses.length, 4);
  eq(houses.find((h) => h.key.endsWith("KLASSE#4")).state, "gone");
  const lena = figOf(L, "SCHUELER#1~0");
  ok(lena && !lena.hidden, "Lena visible in a house");
  ok(figOf(L, "KLASSE#1~0").hidden, "parent figure hidden under the roof");
  const last = sceneAt(m, doc.steps.length - 1);
  ok(unitOf(last, "SCHUELER#1").instances.includes("SCHUELER#1~0"), "same instance in the result");
  eq(droppedRightOnly(doc.steps[1]).length, 1);
});
await test("join: LEFT gives Hannah a NULL partner and a NULL house", async () => {
  const doc = await fetchJson(DEMO + "schule/07-left-join.json");
  const m = buildModel(doc, null);
  const sc = sceneAt(m, 1);
  const hannah = unitOf(sc, "SCHUELER#7");
  eq(hannah.status, "unmatched");
  ok(hannah.instances[1].startsWith("NULL~"), "NULL placeholder");
  ok(sc.houses.hasNullHouse, "NULL house");
  ok(!sc.removed.some((k) => k.startsWith("NULL~")), "no NULL placeholders in the pit");
});
await test("join: RIGHT gives 3DHIF a NULL student", async () => {
  const doc = await fetchJson(DEMO + "schule/08-right-join.json");
  const m = buildModel(doc, null);
  const u = unitOf(sceneAt(m, 1), "KLASSE#4");
  ok(u.instances[0].startsWith("NULL~"), "NULL placeholder left");
});
await test("join: cross product uses copies with ×n, at most 15 rows on stage", async () => {
  const doc = await fetchJson(DEMO + "schule/11-kreuzprodukt.json");
  const m = buildModel(doc, null);
  ok(!m.houseSteps.has(1), "pairs, not houses");
  const sc = sceneAt(m, 1);
  eq(sc.units.length, FIGURE_LIMIT);
  eq(sc.units.length + sc.hiddenActive, 32);
  const L = computeLayout(m, 1, { availableWidth: 1200 });
  ok(L.figures.some((f) => f.key.endsWith("~1")), "copies exist");
  ok(L.figures.some((f) => f.count > 1), "×n marker");
  ok(L.props.some((p) => p.type === "rope"), "pairs on a rope");
});
await test("join: three tables keep entity order and lineage", async () => {
  const doc = await fetchJson(DEMO + "esl/05-drei-tabellen.json");
  const m = buildModel(doc, mappings.esl);
  const k = doc.steps.length - 1;
  for (const u of sceneAt(m, k).units) eq(u.instances.length, 3);
});

// ---------------------------------------------------------------- GROUP BY / HAVING / DISTINCT
await test("group: baskets per class incl. NULL basket, heads are the students", async () => {
  const doc = await fetchJson(DEMO + "schule/13-count-pro-klasse.json");
  const m = buildModel(doc, null);
  const sc = sceneAt(m, 1);
  eq(sc.zone, "groups");
  eq(sc.units.map((u) => u.instances[0]), ["BASKET~G:1", "BASKET~G:2", "BASKET~G:3", "BASKET~G:NULL"]);
  const heads = m.baskets.get("BASKET~G:1").heads.map((h) => h.key);
  eq(heads, ["SCHUELER#1~0", "SCHUELER#2~0", "SCHUELER#8~0"]);
  const L = computeLayout(m, 1, { availableWidth: 1200 });
  const lena = figOf(L, "SCHUELER#1~0");
  eq([lena.kind, lena.hidden], ["head", false]);
  const look = basketLook(m, sc.units[0].row, 1);
  eq([look.tag, look.lines[0].label, look.lines[0].value, look.members], ["1", "COUNT(*)", "3", 3]);
  ok(basketLook(m, sc.units[3].row, 1).isNullKey, "NULL basket");
  eq(basketLook(m, sc.units[0].row, 3).tag, "1"); // after SELECT: first column = klasse_id
});
await test("group: AVG shows with a decimal comma (column type NUMBER)", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/14-avg-min-max.json"), null);
  const look = basketLook(m, sceneAt(m, 1).units[0].row, 1);
  eq(look.lines[0], { label: "AVG(note)", value: "2,5", isNull: false });
});
await test("group: aggregate without GROUP BY gives one basket with all rows", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/16-ohne-group-by.json"), null);
  const sc = sceneAt(m, 1);
  eq(sc.units.length, 1);
  ok(basketLook(m, sc.units[0].row, 1).isAll, "all rows");
  const L = computeLayout(m, 1, { availableWidth: 1200 });
  eq(L.figures.find((f) => f.kind === "basket").more, 2); // 8 members, 6 heads shown
});
await test("having: rejected basket goes to the pit with its heads", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/17-having.json"), null);
  const L = computeLayout(m, 2, { availableWidth: 1200 });
  const b = figOf(L, "BASKET~G:NULL");
  eq([b.zone, b.scale], ["pit", GEOMETRY.pitScale]);
  eq(figOf(L, "SCHUELER#7~0").zone, "pit"); // Hannah rides along
  eq(figOf(L, "BASKET~G:1").zone, "result");
});
await test("join + group: the class is one head, other copies are folded", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/22-join-group.json"), null);
  const b = m.baskets.get("BASKET~G:3AHIF");
  eq(b.heads.length, 4); // 3AHIF once + Lena, Ben, Ivo
  eq(b.folded.length, 2);
  const empty = m.baskets.get("BASKET~G:3DHIF");
  ok(empty.heads.some((h) => h.key.startsWith("NULL~")), "3DHIF basket holds the NULL partner");
});
await test("distinct: duplicates merge into the first equal row with ×n", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/20-distinct.json"), null);
  const sc = sceneAt(m, 2);
  eq(sc.units.length, 4);
  eq(sc.merged.length, 4);
  const L = computeLayout(m, 2, { availableWidth: 1200 });
  const lena = figOf(L, "SCHUELER#1~0");
  const ben = figOf(L, "SCHUELER#2~0");
  eq([ben.merging, ben.x, ben.y], [true, lena.x, lena.y]);
  eq(lena.count, 3); // Lena, Ben, Ivo all have klasse_id 1
  const next = computeLayout(m, 3, { availableWidth: 1200 });
  ok(!figOf(next, "SCHUELER#2~0"), "merged figure gone after DISTINCT");
});

// ---------------------------------------------------------------- M4: DML and DDL
await test("insert: new figure in the action zone, back off the stage after ROLLBACK", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/24-insert.json"), mappings.schule || null);
  const actK = m.steps.findIndex((s) => s.clause === "INSERT");
  const L = computeLayout(m, actK, { availableWidth: 820 });
  const fresh = L.figures.filter((f) => f.status === "inserted");
  eq(fresh.length, 1);
  eq(fresh[0].zone, "action");
  ok(m.doc.entities[fresh[0].entityId].isNew, "entity is new");
  ok(figureLook(m, fresh[0].entityId, fresh[0].row, actK, 0).tag, "look built");
  const last = m.steps.length - 1;
  eq(m.steps[last].clause, "ROLLBACK");
  ok(!computeLayout(m, last, { availableWidth: 820 }).figures.some((f) => f.status === "inserted"), "rolled back");
});
await test("update: changed rows carry old → new, WHERE leaves others on the shelf", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/25-update.json"), mappings.schule || null);
  const actK = m.steps.findIndex((s) => s.clause === "UPDATE");
  const L = computeLayout(m, actK, { availableWidth: 820 });
  const changed = L.figures.filter((f) => f.status === "updated");
  eq(changed.length, m.doc.dml.rowsAffected);
  ok(changed.every((f) => f.zone === "action" && f.row.changes.length > 0), "changes listed");
  ok(L.figures.some((f) => f.zone === "shelf"), "unaffected rows stay on the shelf");
});
await test("violation: guard next to the offender, statement rollback restores the table", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/27-fehler-pk.json"), mappings.schule || null);
  eq(m.doc.error.code, "ORA-00001");
  const L = computeLayout(m, 1, { availableWidth: 820 });
  const guard = L.props.find((p) => p.type === "guard");
  ok(guard && guard.data.kind === "PK", "PK guard");
  eq(m.steps[2].detail.transaction.kind, "STATEMENT_ROLLBACK");
});
await test("delete: deleted rows go to the pit", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/26-delete.json"), mappings.schule || null);
  const actK = m.steps.findIndex((s) => s.clause === "DELETE");
  const L = computeLayout(m, actK, { availableWidth: 820 });
  ok(L.figures.some((f) => f.zone === "pit" && f.status === "deleted"), "pit holds the deleted row");
  ok(L.props.find((p) => p.type === "pit").data.deleted, "pit labelled deleted");
});
await test("ddl: objects appear step by step; FK lines only once the constraint exists", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/34-create-table-fk.json"), mappings.schule || null);
  const vis0 = ddlVisibility(m, 0);
  ok(vis0("PRUEFUNG", null, "table"), "table exists at step 0");
  ok(!vis0("PRUEFUNG", "FK_PRUEFUNG_SCHUELER"), "FK not yet");
  ok(ddlVisibility(m, 2)("PRUEFUNG", "FK_PRUEFUNG_SCHUELER"), "FK at step 2");
  ok(ddlVisibility(m, -1)("SCHUELER", null, "table") && !ddlVisibility(m, -1)("PRUEFUNG", null, "table"), "before: old tables only");
  const e0 = computeErd(m, 0, { availableWidth: 900 });
  eq(e0.lines.filter((l) => l.key.startsWith("PRUEFUNG")).length, 0);
  ok(e0.boxes.find((b) => b.table === "PRUEFUNG").isNew, "new table flagged");
  const e3 = computeErd(m, 3, { availableWidth: 900 });
  eq(e3.lines.filter((l) => l.key.startsWith("PRUEFUNG")).length, 2);
  const names = e3.boxes.map((b) => b.table);
  ok(names.indexOf("SCHUELER") < names.indexOf("PRUEFUNG") && names.indexOf("FACH") < names.indexOf("PRUEFUNG"), "parents first");
  const sid = e3.boxes.find((b) => b.table === "PRUEFUNG").columns.find((c) => c.name === "SCHUELER_ID");
  eq(sid.flags.fk, ["SCHUELER"]);
});
await test("create index: card box with sorted values", async () => {
  const m = buildModel(await fetchJson(DEMO + "schule/36-create-index.json"), mappings.schule || null);
  const erd = computeErd(m, 0, { availableWidth: 900 });
  eq(erd.indexes.length, 1);
  const vals = erd.indexes[0].cards.map((c) => c.text);
  eq(vals, [...vals].sort());
  ok(erd.indexes[0].isNew, "index new at its step");
  eq(computeErd(m, -1, { availableWidth: 900 }).indexes.length, 0);
});
await test("commit (backend): new rows get shelf slots, deleted rows stay in the pit", async () => {
  for (const file of ["schule/24-insert.json", "schule/26-delete.json"]) {
    const doc = await fetchJson(DEMO + file);
    const action = doc.steps.find((s) => ["INSERT", "DELETE"].includes(s.clause));
    const last = doc.steps.length - 1;
    doc.steps[last] = { ...doc.steps[last], id: "commit", clause: "COMMIT", detail: { transaction: { kind: "COMMIT" } },
      rows: action.rows.map((r) => ({ ...r, status: r.status === "deleted" ? "deleted" : r.status === "inserted" ? "inserted" : "kept" })) };
    doc.dml.committed = true;
    const m = buildModel(doc, mappings.schule || null);
    const L = computeLayout(m, last, { availableWidth: 820 });
    const spots = new Set(L.figures.map((f) => `${Math.round(f.x)}:${Math.round(f.y)}`));
    eq(spots.size, L.figures.length, `${file}: no two figures on one spot`);
    if (file.includes("insert")) {
      const fresh = L.figures.find((f) => f.status === "inserted");
      ok(fresh && fresh.zone === "shelf", "new row on the shelf");
      const shelf = L.props.find((p) => p.type === "shelf");
      ok(fresh.y + GEOMETRY.figH <= shelf.y + shelf.h + 1, "new row inside the shelf");
    } else {
      ok(L.figures.some((f) => f.zone === "pit" && f.status === "deleted"), "deleted row stays in the pit");
      ok(L.figures.filter((f) => f.status === "kept").every((f) => f.zone === "shelf"), "others back on the shelf");
    }
  }
});
await test("drop (backend): removed table shown as being removed, hidden afterwards", async () => {
  const doc = await fetchJson(DEMO + "schule/33-create-table.json");
  doc.steps = [{ ...doc.steps[0], id: "ddl1", detail: { ddl: { action: "DROP_TABLE", adds: [],
    removes: [{ kind: "table", table: "FACH", name: null }] } } }];
  const m = buildModel(doc, mappings.schule || null);
  eq(ddlStepKind(m, m.steps[0]), "dropTable");
  ok(ddlVisibility(m, 0)("FACH", null, "table"), "still visible in its step");
  ok(!ddlVisibility(m, 1)("FACH", null, "table"), "gone after its step");
  ok(!ddlVisibility(m, 1)("FACH", "ID", "column"), "its columns are gone too");
  const erd = computeErd(m, 0, { availableWidth: 900 });
  ok(erd.boxes.find((b) => b.table === "FACH").isRemoved, "box flagged");
  ok(!erd.boxes.find((b) => b.table === "SCHUELER").isRemoved, "other tables untouched");
});
await test("i18n: texts for backend DML/DDL exist", () => {
  const i = createTranslator(strings);
  const keys = ["query.commit", "query.dryRunNote", "confirm.cancel", "confirm.cancelled", "confirm.committed",
    "confirm.notCommitted", "confirm.ddl.title", "confirm.ddl.intro", "confirm.ddl.schema", "confirm.ddl.ok",
    "confirm.ddl.cascade", "confirm.ddl.children", "confirm.commit.title", "confirm.commit.rows", "confirm.commit.final",
    "confirm.commit.ok", "stage.dmlResultOnly", "stage.dmlCommitted", "erd.removed", "table.structureDropped",
    "clause.COMMIT", "clause.ddl.dropTable", "clause.ddl.dropIndex", "clause.ddl.dropConstraint",
    ...["CREATE_TABLE", "CREATE_INDEX", "ALTER_TABLE", "DROP_CONSTRAINT", "DROP_TABLE", "DROP_INDEX"].map((a) => `confirm.ddl.${a}`)];
  eq(keys.filter((k) => !i.has(k)), []);
});

for (const ds of index.datasets) for (const ex of ds.examples) {
  await test(`layout: ${ex.file} – all steps, no overlap, inside stage`, async () => {
    const doc = await fetchJson(DEMO + ex.file);
    const m = buildModel(doc, mappings[doc.dataset] || null);
    if (doc.error && !doc.dml) { eq(doc.steps.length, 0); return; }
    if (doc.statement.kind === "DDL") {
      for (let k = 0; k < doc.steps.length; k++) {
        eq(computeLayout(m, k, { availableWidth: 820 }).figures.length, 0, "DDL: no figures");
        const erd = computeErd(m, k, { availableWidth: 820 });
        ok(erd.boxes.length > 0, `step ${k}: ERD has tables`);
        for (const b of erd.boxes) ok(b.x >= 0 && b.x + b.w <= erd.width && b.y + b.h <= erd.height, `step ${k}: box inside`);
      }
      return;
    }
    if (m.dml) {
      for (const width of [340, 820, 1200]) {
        for (let k = 0; k < doc.steps.length; k++) {
          const L = computeLayout(m, k, { availableWidth: width });
          const spots = new Set();
          for (const f of L.figures) {
            const key = `${Math.round(f.x)}:${Math.round(f.y)}`;
            ok(!spots.has(key), `step ${k} width ${width}: two figures at ${key}`);
            spots.add(key);
            ok(f.x >= 0 && f.x + GEOMETRY.figW * f.scale <= L.width + 1, `step ${k} width ${width}: x out of stage`);
            ok(f.y >= 0 && f.y + GEOMETRY.figH * f.scale <= L.height + 1, `step ${k} width ${width}: y out of stage`);
            eq(f.status, f.row.status, "figure carries its row status");
          }
          eq(L.figures.length, doc.steps[k].rows.filter((r) => m.dml.visible.has(r.rowId)).length, `step ${k}: every visible row placed`);
          const chip = L.chips[0];
          eq((chip ? chip.count : 0), doc.steps[0].rows.length - doc.steps[0].rows.filter((r) => m.dml.visible.has(r.rowId)).length,
            `step ${k}: chip counts the rows not drawn`);
          for (const g of L.props.filter((p) => p.type === "guard")) {
            ok(!L.figures.some((f) => Math.round(f.x) === Math.round(g.x) && Math.round(f.y) === Math.round(g.y)), "guard has its own slot");
          }
        }
      }
      return;
    }
    for (const width of [340, 820, 1200]) {
      for (let k = 0; k < doc.steps.length; k++) {
        const sc = sceneAt(m, k);
        ok(sc.units.length <= FIGURE_LIMIT, `step ${k}: row limit`);
        const L = computeLayout(m, k, { availableWidth: width });
        const spots = new Set();
        const keys = new Set();
        for (const f of L.figures) {
          ok(!keys.has(f.key), `step ${k}: instance ${f.key} placed twice`);
          keys.add(f.key);
          if (f.hidden || f.merging || f.kind === "head") continue;
          const key = `${Math.round(f.x)}:${Math.round(f.y)}`;
          ok(!spots.has(key), `step ${k} width ${width}: two figures at ${key}`);
          spots.add(key);
          ok(f.x >= 0 && f.x + GEOMETRY.figW * f.scale <= L.width + 1, `step ${k} width ${width}: x out of stage (${f.key} ${f.x})`);
          ok(f.y >= 0 && f.y + GEOMETRY.figH * f.scale <= L.height + 1, `step ${k} width ${width}: y out of stage (${f.y})`);
        }
        // shown rows + chip = kept rows
        const kept = doc.steps[k].rows.filter((r) => r.status !== "removed" && r.status !== "merged").length;
        const chip = L.chips.find((c) => c.zone !== "pit");
        eq(sc.units.length + (chip ? chip.count : 0), kept, `step ${k}: shown + chip = kept rows`);
        eq(L.figures.filter((f) => f.zone !== "pit" && f.kind !== "head" && !f.merging).length,
          sc.units.reduce((n, u) => n + u.instances.length, 0), `step ${k}: every instance placed`);
        for (const b of L.figures.filter((f) => f.kind === "basket" && !f.hidden)) {
          const heads = L.figures.filter((f) => f.kind === "head" && !f.hidden && f.zone === b.zone
            && f.x >= b.x && f.y >= b.y && f.x < b.x + GEOMETRY.basketW * b.scale && f.y < b.y + GEOMETRY.basketH * b.scale);
          ok(heads.length <= 6, `step ${k}: basket ${b.key} shows ${heads.length} heads`);
          ok(b.x + GEOMETRY.basketW * b.scale <= L.width + 1, `step ${k} width ${width}: basket out of stage`);
        }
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
