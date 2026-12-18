// UI smoke tests: load the app in an iframe and click through it like a student.
import strings from "../../frontend/js/i18n/de-AT.js";

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, msg: e && e.message ? e.message : String(e) }); }
}
const ok = (c, m) => { if (!c) throw new Error(m || "assertion failed"); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = document.getElementById("app");
const errors = [];

async function open(hash) {
  frame.src = `../../frontend/index.html?t=${Date.now()}#${hash}`;
  await new Promise((r) => frame.addEventListener("load", r, { once: true }));
  frame.contentWindow.addEventListener("error", (e) => errors.push(e.message));
  frame.contentWindow.addEventListener("unhandledrejection", (e) => errors.push(String(e.reason)));
  await waitFor(() => q("#step-counter").textContent || q(".error-box"), "app did not render");
}
const q = (sel) => frame.contentDocument.querySelector(sel);
const qa = (sel) => [...frame.contentDocument.querySelectorAll(sel)];
async function waitFor(fn, msg, timeout = 8000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeout) { if (fn()) return; await sleep(50); }
  throw new Error(`timeout: ${msg}`);
}
const counter = () => q("#step-counter").textContent;

await test("loads first example, 8 figures, step 1 of 4, texts from locale", async () => {
  await open("schule/01-where-order-by.json");
  ok(qa(".fig").length === 8, `figures: ${qa(".fig").length}`);
  ok(counter() === "Schritt 1 von 4", counter());
  ok(q("h1").textContent.includes(strings["app.title"]), "title");
  ok(q("#explanation").textContent.startsWith("FROM holt alle 8 Zeilen"), q("#explanation").textContent);
  ok(q("mark.hl-step").textContent === "FROM schueler s", "highlight");
});

await test("chips jump to a step; WHERE table marks removed rows with text", async () => {
  qa(".chip")[1].click();
  ok(counter() === "Schritt 2 von 4", counter());
  ok(qa(".chip")[1].getAttribute("aria-current") === "step", "aria-current");
  const removed = qa("tr.is-removed");
  ok(removed.length === 3, `removed rows: ${removed.length}`);
  ok(removed[0].textContent.includes(strings["table.statusRemoved"]), "status text, not only colour");
  ok(qa(".fig.is-removed").length === 3, "3 figures in the pit");
});

await test("play runs to the end by itself and stops", async () => {
  q("#btn-restart").click();
  q("#btn-play").click();
  ok(q("#btn-play").classList.contains("is-playing"), "playing");
  await waitFor(() => counter() === "Schritt 4 von 4" && !q("#btn-play").classList.contains("is-playing"), "auto-play end", 15000);
});

await test("Ausführen: unknown SQL needs backend; demo SQL with other spacing plays that example", async () => {
  const ta = q("#sql-input");
  ta.value = "SELECT * FROM klasse";
  ta.dispatchEvent(new Event("input"));
  q("#run-btn").click();
  await waitFor(() => q("#query-status").textContent === strings["query.backendNeeded"], "backendNeeded message");
  // Same SQL as example 02, but other whitespace and a trailing semicolon
  ta.value = "SELECT name, note   FROM schueler ORDER BY note DESC, name;";
  ta.dispatchEvent(new Event("input"));
  q("#run-btn").click();
  await waitFor(() => q("#query-status").textContent.includes("Absteigend sortieren"), "matched example 02 message");
  ok(q("#example-select").value === "schule/02-order-desc-nulls.json", "select switched");
});

await test("error example: friendly text, ORA text, error highlight, controls disabled", async () => {
  await open("schule/05-fehler-komma.json");
  ok(q(".error-box").textContent.includes("ORA-00923"), "ORA text");
  ok(q("mark.hl-error").textContent === "klasse_id", "error mark");
  ok(q("#btn-play").disabled && q("#btn-forward").disabled, "controls disabled");
  ok(qa(".fig").length === 0, "no figures");
});

await test("15-figure limit with +N chip (21 rows)", async () => {
  await open("esl/03-aktionspreise.json");
  ok(qa(".fig").length === 15, `figures: ${qa(".fig").length}`);
  ok(q(".more-chip").textContent === "+6 weitere", q(".more-chip")?.textContent);
});

await test("deep link opens a step directly", async () => {
  await open("schule/04-fetch-first.json@5");
  ok(counter() === "Schritt 5 von 5", counter());
  ok(q("mark.hl-step").textContent === "FETCH FIRST 3 ROWS ONLY", "highlight FETCH");
});

await test("INNER JOIN: houses, gone house, dropped line under the table", async () => {
  await open("schule/06-inner-join.json@2");
  ok(qa(".prop-house").length === 4, `houses: ${qa(".prop-house").length}`);
  ok(qa(".prop-house.is-gone").length === 1, "3DHIF house gone");
  ok(qa(".fig.is-removed").length === 1, "Hannah in the pit");
  const line = q(".dropped-line");
  ok(line && line.textContent.includes("3DHIF"), line?.textContent);
  ok(!q("table.result").textContent.includes("3DHIF"), "3DHIF is not a table row");
});

await test("LEFT JOIN: NULL house, unmatched status text, NULL partner in the result", async () => {
  await open("schule/07-left-join.json@2");
  ok(q(".prop-house.is-null"), "NULL house");
  ok(q("table.result").textContent.includes(strings["table.statusUnmatched"]), "unmatched text");
  q("#btn-forward").click();
  await waitFor(() => qa(".fig.is-nullfig:not(.is-hidden)").length === 1, "NULL partner figure visible");
  ok(qa(".prop-rope").length === 8, `ropes: ${qa(".prop-rope").length}`);
});

await test("cross product: copies, ×n marker, row limit chip", async () => {
  await open("schule/11-kreuzprodukt.json@2");
  ok(qa(".fig.is-copy:not(.is-hidden)").length > 0, "copies");
  ok(qa(".fig-count:not([hidden])").some((c) => c.textContent === "×8"), "3AHIF ×8");
  ok(q(".more-chip").textContent === "+17 weitere", q(".more-chip")?.textContent);
});

await test("GROUP BY: baskets with heads, members column, NULL basket", async () => {
  await open("schule/13-count-pro-klasse.json@2");
  ok(qa(".fig.basket").length === 4, `baskets: ${qa(".fig.basket").length}`);
  ok(qa(".fig.basket.is-nullkey").length === 1, "NULL basket");
  ok(qa(".fig.is-head:not(.is-hidden)").length === 8, `heads: ${qa(".fig.is-head:not(.is-hidden)").length}`);
  ok(q(".fig.basket").getAttribute("aria-label").includes("COUNT(*): 3"), q(".fig.basket").getAttribute("aria-label"));
  ok(q("td.members").textContent === "Lena, Ben, Ivo", q("td.members")?.textContent);
});

await test("HAVING: rejected basket in the pit, gate shown", async () => {
  await open("schule/17-having.json@3");
  ok(q(".prop-gate"), "gate");
  ok(qa(".fig.basket.is-removed").length === 1, "NULL basket in the pit");
});

await test("DISTINCT: duplicates merge, table says Duplikat", async () => {
  await open("schule/20-distinct.json@3");
  ok(qa(".fig.is-merging").length === 4, `merging: ${qa(".fig.is-merging").length}`);
  ok(qa("tr.is-removed").length === 4 && q("table.result").textContent.includes(strings["table.statusMerged"]), "Duplikat rows");
});

await test("error example ORA-00979", async () => {
  await open("schule/23-fehler-group-by.json");
  ok(q(".error-box").textContent.includes("ORA-00979"), "ORA text");
  ok(q("mark.hl-error").textContent === "s.name", "error highlight");
});

await test("INSERT: new figure flagged, table says neu", async () => {
  await open("schule/24-insert.json@2");
  ok(qa(".fig.is-new").length === 1, `new figures: ${qa(".fig.is-new").length}`);
  ok(q(".fig.is-new .fig-flag").textContent === strings["erd.new"], "flag text from locale");
  ok(q("table.result").textContent.includes(strings["table.statusInserted"]), "status neu");
});

await test("UPDATE: old → new in the table, changed figures", async () => {
  await open("schule/25-update.json@3");
  ok(qa(".fig.is-changed").length === 2, `changed: ${qa(".fig.is-changed").length}`);
  ok(qa("table.result del").length >= 2, "old values struck through");
  ok(q(".prop-action"), "action zone");
});

await test("violation: guard, ORA error at the last step, statement rollback", async () => {
  await open("schule/27-fehler-pk.json@2");
  ok(q(".prop-guard") && q(".prop-guard").textContent.includes("PK_SCHUELER"), q(".prop-guard")?.textContent);
  ok(qa(".fig.is-violation").length === 1, "offender");
  ok(!q(".error-box"), "no error box before the end");
  q("#btn-forward").click();
  ok(counter() === "Schritt 3 von 3", counter());
  ok(q(".error-box").textContent.includes("ORA-00001"), "ORA text at the end");
  ok(!q(".fig.is-violation:not(.is-hidden)"), "offender gone after rollback");
});

await test("DDL: schema tab only, structure table, FK line appears", async () => {
  await open("schule/34-create-table-fk.json");
  ok(q("#tab-stage").hidden && q("#tab-schema").getAttribute("aria-selected") === "true", "schema tab selected");
  ok(!q("#view-schema").hidden && q("#view-stage").hidden, "schema panel shown");
  ok(q('.erd-box.is-new[data-table="PRUEFUNG"]'), "new table box");
  ok(qa("path.erd-line").length === 1, `lines before FK: ${qa("path.erd-line").length}`); // only SCHUELER → KLASSE
  ok(q("table.structure caption").textContent.includes("PRUEFUNG"), "structure table");
  q("#btn-forward").click(); q("#btn-forward").click();
  ok(qa("path.erd-line").length === 2, `lines after FK_PRUEFUNG_SCHUELER: ${qa("path.erd-line").length}`);
  q("#btn-forward").click();
  ok(qa("path.erd-line").length === 3, `lines: ${qa("path.erd-line").length}`);
  ok(q("path.erd-line.is-new"), "new FK line highlighted");
});

await test("CREATE INDEX: card box; SELECT example can open the schema tab", async () => {
  await open("schule/36-create-index.json");
  ok(q(".erd-index.is-new") && qa(".erd-card").length > 0, "index cards");
  await open("schule/01-where-order-by.json");
  ok(!q("#tab-stage").hidden && q("#view-schema").hidden, "stage first for SELECT");
  q("#tab-schema").click();
  ok(!q("#view-schema").hidden && q('.erd-box.is-used[data-table="SCHUELER"]'), "used table highlighted");
  q("#tab-stage").click();
  ok(!q("#view-stage").hidden && qa(".fig").length === 8, "back to the stage");
});

await test("tasks (demo): mode tab, task with tables, hint, check needs the backend, watch the recorded solution", async () => {
  await open("schule/01-where-order-by.json");
  await waitFor(() => !q("#mode-tabs").hidden, "mode tabs");
  ok(q("#example-select").options[0].textContent === strings["query.ownQuery"], "own query entry");
  ok(q("#btn-login").offsetParent === null, "no login button in demo mode");
  ok(q("#tasks-area").hidden && q("#task-check").hidden, "examples mode first");
  q("#mode-tasks").click();
  ok(!q("#tasks-area").hidden && q("#examples-area").hidden, "tasks mode");
  ok(!q("#task-check").hidden && q("#task-check").disabled, "Prüfen next to Ausführen, disabled without task");
  ok(q("#sql-label").textContent === strings["tasks.editorLabel"], "editor label");
  const sel = q("#task-select");
  const groups = [...sel.querySelectorAll("optgroup")].map((g) => g.label);
  ok(groups.join("|") === ["select", "join", "group", "dml"].map((t) => strings[`topic.${t}`]).join("|"), `task groups: ${groups}`);
  ok(sel.querySelector('option[value="esl/e01"]').textContent.startsWith("Krautkopf · "), "dataset in front of the task");
  ok(q("#task-progress").textContent.startsWith("0 von "), q("#task-progress").textContent);
  sel.value = "schule/s03";
  sel.dispatchEvent(new Event("change"));
  ok(!q("#task-card").hidden && q("#task-text").textContent.includes("keine Note"), "task text");
  ok(q("#task-meta").textContent.startsWith(`${strings["topic.select"]} · `), q("#task-meta").textContent);
  ok(q("#task-hint").hidden && !q("#task-hint-btn").hidden, "hint hidden first");
  ok(q("#task-schema details").open && q("#task-schema").textContent.includes("KLASSE_ID (→ KLASSE)"), q("#task-schema").textContent);
  q("#task-schema-btn").click();
  await waitFor(() => !q("#view-schema").hidden, "schema tab");
  ok(qa(".erd-box").length === 2 && qa("path.erd-line").length === 1, `ERD boxes: ${qa(".erd-box").length}`);
  q("#tab-stage").click();
  q("#task-hint-btn").click();
  ok(!q("#task-hint").hidden && q("#task-hint-btn").getAttribute("aria-expanded") === "true", "hint shown");
  q("#task-check").click();
  ok(q("#task-feedback").textContent === strings["tasks.needBackend"], q("#task-feedback").textContent);
  ok(!q("#task-solution").hidden && !q("#task-solution").disabled, "watch button in demo");
  q("#task-solution").click();
  await waitFor(() => frame.contentWindow.location.hash.startsWith("#tasks/schule/s03.json"), "recorded solution loaded");
  ok(q("#sql-input").value.includes("IS NULL"), q("#sql-input").value);
  ok(qa(".fig").length === 8, `figures: ${qa(".fig").length}`);
  sel.value = "esl/e04";
  sel.dispatchEvent(new Event("change"));
  ok(!q("#task-schema details").open && q("#task-schema summary").textContent === "11 Tabellen", "big set collapsed");
  q("#mode-examples").click();
  ok(q("#task-check").hidden && q("#task-feedback").textContent === "", "back to examples");
  q("#sql-input").value = "SELECT 1 FROM dual";
  q("#sql-input").dispatchEvent(new Event("input"));
  ok(q("#example-select").value === "", "typing switches the example list to own query");
});

await test("examples by topic: chips filter the grouped list, Wozu line, remembered, deep link shows all", async () => {
  frame.contentWindow.localStorage.removeItem("sqlbuehne.exampleFilter.v1");
  await open("schule/06-inner-join.json");
  const chips = qa("#example-filters .topic-chip");
  ok(chips.map((c) => c.dataset.filter).join(",") === "all,select,join,group,dml,ddl,errors", chips.map((c) => c.dataset.filter).join(","));
  ok(chips[0].getAttribute("aria-pressed") === "true" && chips.every((c) => c.tagName === "BUTTON"), "Alle pressed, real buttons");
  ok(!chips.some((c) => c.dataset.filter === "subquery"), "no chip for a topic without examples");
  const labels = () => qa("#example-select optgroup").map((g) => g.label);
  ok(labels().length === 5 && labels()[0] === strings["topic.select"], labels().join("|"));
  ok(q("#example-select").value === "schule/06-inner-join.json", "current example chosen");
  ok(q('#example-select option[value="esl/05-drei-tabellen.json"]').textContent === "Krautkopf · Drei Tabellen: Schild, Produkt, Zuweisung", "dataset in front");
  ok(!q("#example-purpose").hidden && q("#example-purpose").textContent.includes("INNER JOIN behält nur Zeilen mit Partner"), q("#example-purpose").textContent);
  q('.topic-chip[data-filter="errors"]').click();
  const opts = qa("#example-select option").slice(1);
  ok(opts.length === 9 && opts.every((o) => o.textContent.includes("Fehler")), `errors: ${opts.length}`);
  ok(labels().join("|") === ["select", "group", "dml", "ddl"].map((t) => strings[`topic.${t}`]).join("|"), labels().join("|"));
  ok(q("#example-select").value === "" && q("#example-select").options[0].textContent === strings["query.chooseExample"], "hidden example: choose one");
  ok(q("#example-count").textContent === "9 Beispiele", q("#example-count").textContent);
  const sel = q("#example-select");
  sel.value = "schule/27-fehler-pk.json";
  sel.dispatchEvent(new Event("change"));
  await waitFor(() => q("#sql-input").value.startsWith("INSERT INTO schueler"), "error example loaded");
  ok(q("#example-purpose-text").textContent.startsWith("ORA-00001"), q("#example-purpose-text").textContent);
  q('.topic-chip[data-filter="dml"]').click();
  ok(qa("#example-select option").length === 12 && sel.value === "schule/27-fehler-pk.json", "DML: 11 examples, still chosen");
  await open("schule/27-fehler-pk.json");
  ok(q('.topic-chip[data-filter="dml"]').getAttribute("aria-pressed") === "true", "filter remembered after reload");
  await open("schule/36-create-index.json");
  ok(q('.topic-chip[data-filter="all"]').getAttribute("aria-pressed") === "true" && q("#example-select").value === "schule/36-create-index.json",
    "deep link outside the filter shows all");
  q("#sql-input").value = "SELECT 1 FROM dual";
  q("#sql-input").dispatchEvent(new Event("input"));
  ok(q("#example-purpose").hidden && q("#example-select").options[0].textContent === strings["query.ownQuery"], "own query: no Wozu line");
  frame.contentWindow.localStorage.removeItem("sqlbuehne.exampleFilter.v1");
});

await test("tasks: deep link to a recorded solution", async () => {
  await open("tasks/schule/s12.json@2");
  ok(q("#sql-input").value.startsWith("UPDATE schueler"), q("#sql-input").value);
  ok(!q("#tasks-area").hidden && q("#task-select").value === "schule/s12", "task mode with the task chosen");
  ok(counter() === "Schritt 2 von 4", counter());
});

await test("layout: collapse a panel (remembered), splitter and editor height with the keyboard", async () => {
  frame.contentWindow.localStorage.removeItem("sqlbuehne.layout.v1");
  await open("schule/01-where-order-by.json");
  const toggle = q('[data-panel-toggle="table"]');
  ok(toggle.getAttribute("aria-label") === "Zwischenergebnis einklappen", toggle.getAttribute("aria-label"));
  toggle.click();
  ok(q('[data-panel="table"]').classList.contains("is-collapsed") && q("#table-wrap").offsetParent === null, "table collapsed");
  ok(toggle.getAttribute("aria-expanded") === "false", "aria-expanded");
  ok(q("main.app").classList.contains("is-rail") && !q("main.app").classList.contains("is-stacked"), "table becomes a strip");
  const strip = q('[data-panel="table"]').getBoundingClientRect(), stage = q('[data-panel="stage"]').getBoundingClientRect();
  ok(strip.left >= stage.right && strip.width < 120 && strip.top < stage.bottom, `strip next to the stage: ${JSON.stringify(strip)}`);
  await open("schule/01-where-order-by.json");
  ok(q('[data-panel="table"]').classList.contains("is-collapsed"), "remembered after reload");
  q('[data-panel-toggle="table"]').click();
  ok(!q("main.app").classList.contains("is-rail"), "two columns again");
  const split = q("#split-handle");
  split.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  ok(split.getAttribute("aria-valuenow") === "78", split.getAttribute("aria-valuenow"));
  split.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  ok(split.getAttribute("aria-valuenow") === "30", "min 30 %");
  split.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  ok(split.getAttribute("aria-valuenow") === "80", "reset");
  const handle = q("#editor-handle");
  const h0 = q(".editor").getBoundingClientRect().height;
  handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  ok(q(".editor").getBoundingClientRect().height >= h0 + 30, `editor ${h0} → ${q(".editor").getBoundingClientRect().height}`);
  handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  frame.contentWindow.localStorage.removeItem("sqlbuehne.layout.v1");
});

await test("schema view: zoom buttons and fit", async () => {
  await open("schule/01-where-order-by.json");
  q("#tab-schema").click();
  await waitFor(() => q(".erd-sizer"), "erd");
  const value = () => q("#erd-zoom-value").textContent;
  ok(value() === "100 %", `start ${JSON.stringify(value())}`);
  q("#erd-zoom-in").click();
  ok(value() === "110 %" && q(".erd-canvas").style.transform === "scale(1.1)", `in ${JSON.stringify(value())} ${q(".erd-canvas").style.transform}`);
  q("#erd-zoom-out").click();
  q("#erd-zoom-out").click();
  ok(value() === "90 %", value());
  q("#erd-zoom-fit").click();
  ok(value() === "100 %", "fit never enlarges a small diagram");
  q("#tab-stage").click();
});

await test("no JavaScript errors", async () => {
  ok(errors.length === 0, errors.join(" | "));
});

const failed = results.filter((r) => !r.ok);
const out = document.getElementById("out");
for (const r of results) {
  const line = document.createElement("div");
  line.className = r.ok ? "pass" : "fail";
  line.textContent = `${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : " — " + r.msg}`;
  out.append(line);
}
out.append(`\n${results.length} tests, ${failed.length} failed\n`);
document.title = failed.length ? `ui tests: FAIL (${failed.length})` : `ui tests: PASS (${results.length})`;
document.body.dataset.result = failed.length ? "fail" : "pass";
