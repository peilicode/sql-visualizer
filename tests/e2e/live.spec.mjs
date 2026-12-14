// Live check against the local backend + dev Oracle (tools/run_live_check.sh). Skipped otherwise.
import { test, expect } from "@playwright/test";

const URL = process.env.SQLBUEHNE_LIVE_URL;
test.skip(!URL, "needs tools/run_live_check.sh (backend + dev database)");
test.describe.configure({ mode: "serial" }); // one backend, one shared Oracle connection

async function connected(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL);
  expect(new globalThis.URL(page.url()).hash).toBe(""); // token left the address bar
  await expect(page.locator("#connection-panel")).toBeVisible();
  await expect(page.locator("#connection-status")).not.toHaveText("");
  if (await page.locator("#btn-disconnect").isVisible()) {
    await page.click("#btn-disconnect");
  }
  await page.fill("#conn-user", process.env.SQLBUEHNE_LIVE_USER);
  await page.fill("#conn-password", process.env.SQLBUEHNE_LIVE_PASSWORD);
  await page.click("#btn-connect");
  await expect(page.locator("#connection-status")).toHaveClass(/is-ok/);
  await expect(page.locator("#conn-password")).toHaveValue("");
  return errors;
}

async function run(page, sql) {
  await page.fill("#sql-input", sql);
  await page.click("#run-btn");
}

test("live: connect, animate a LEFT JOIN + GROUP BY from Oracle, step through", async ({ page }) => {
  const errors = await connected(page);
  await run(page, "SELECT k.klasse, COUNT(s.id) AS anzahl\nFROM klasse k\nLEFT JOIN schueler s ON s.klasse_id = k.id\n"
    + "GROUP BY k.klasse\nORDER BY anzahl DESC, k.klasse");
  await expect(page.locator("#step-counter")).toHaveText("Schritt 1 von 5");
  await page.click("#btn-play"); // pause autoplay
  if (await page.locator("#btn-restart").isEnabled()) await page.click("#btn-restart");
  for (let i = 2; i <= 5; i++) {
    await page.click("#btn-forward");
    await expect(page.locator("#step-counter")).toHaveText(`Schritt ${i} von 5`);
  }
  await expect(page.locator(".fig.basket")).toHaveCount(4);
  await expect(page.locator("table.result")).toContainText("3DHIF");
  await page.screenshot({ path: "test-results/live-group.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("live: result only for UNION, ORA error with position, DML refused", async ({ page }) => {
  const errors = await connected(page);
  await run(page, "SELECT name FROM schueler UNION SELECT klasse FROM klasse");
  await expect(page.locator(".stage-message")).toBeVisible();
  await expect(page.locator("#explanation")).toContainText("UNION");
  await expect(page.locator("table.result tbody tr")).toHaveCount(12);
  await expect(page.locator("table.result")).not.toContainText("[object");

  await run(page, "SELECT nme, note FROM schueler");
  await expect(page.locator(".error-box")).toContainText("ORA-00904");
  await expect(page.locator("mark.hl-error")).toHaveText("nme");

  await run(page, "DELETE FROM schueler");
  await expect(page.locator("#query-status")).toContainText("nur SELECT");
  expect(errors).toEqual([]);
});

test("live: a reload without token explains how to get back in", async ({ page }) => {
  await page.goto(new globalThis.URL(URL).origin + "/");
  await expect(page.locator("#query-status")).toContainText("#token=");
  await expect(page.locator("#connection-panel")).toBeHidden();
});
