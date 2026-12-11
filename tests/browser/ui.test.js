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

await test("prediction: correct guess is revealed at the last step", async () => {
  q("#prediction-input").value = "5";
  q("#prediction-form button[type=submit]").click();
  ok(q("#prediction-input").disabled, "input locked");
  for (let i = 0; i < 3; i++) q("#btn-forward").click();
  ok(counter() === "Schritt 4 von 4", counter());
  ok(q("#prediction-status").textContent.startsWith("Richtig!"), q("#prediction-status").textContent);
  ok(!q("#prediction-again").hidden, "again button");
  ok(q("#btn-forward").disabled, "forward disabled at end");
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
