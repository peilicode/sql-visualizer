// Smoke tests: the demo works in each engine/viewport, figures really animate, phones do not overflow.
import { test, expect } from "@playwright/test";

const fig = (page, key) => page.locator(`.fig[data-key="${key}"]`);

async function open(page, hash) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`index.html#${hash}`);
  await expect(page.locator("#step-counter")).toContainText("Schritt");
  return errors;
}

/** Transform of an element as a DOMMatrix translation [x, y] (computed, mid-transition aware). */
const position = (loc) => loc.evaluate((n) => {
  const m = new DOMMatrixReadOnly(getComputedStyle(n).transform);
  return [Math.round(m.m41), Math.round(m.m42)];
});

test("every example plays through all steps without errors", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page, "schule/01-where-order-by.json");
  const files = await page.locator("#example-select option").evaluateAll((os) => os.map((o) => o.value));
  expect(files.length).toBeGreaterThanOrEqual(17);
  for (const file of files) {
    await page.goto(`index.html#${file}`);
    await page.reload();
    const counter = page.locator("#step-counter");
    await expect(page.locator(".error-box").or(page.locator("#step-counter:has-text('Schritt')"))).toBeVisible();
    if (await page.locator(".error-box").count()) continue;
    await expect(counter).toContainText("Schritt 1 von");
    const total = Number((await counter.textContent()).match(/von (\d+)/)[1]);
    for (let i = 2; i <= total; i++) {
      await page.locator("#btn-forward").click();
      await expect(counter).toContainText(`Schritt ${i} von ${total}`);
    }
    await expect(page.locator("#btn-forward")).toBeDisabled();
  }
  expect(errors).toEqual([]);
});

test("a figure travels (CSS transition runs) when stepping", async ({ page }) => {
  await open(page, "schule/01-where-order-by.json");
  const ben = fig(page, "SCHUELER#2~0");
  const before = await position(ben);
  await page.locator("#btn-forward").click(); // WHERE: Ben (note 4) falls into the pit
  await expect.poll(() => ben.evaluate((n) => n.getAnimations().length), { timeout: 3000 }).toBeGreaterThan(0);
  const mid = await position(ben);
  await expect.poll(() => ben.evaluate((n) => n.getAnimations().length), { timeout: 5000 }).toBe(0);
  const after = await position(ben);
  expect(after).not.toEqual(before);
  expect(mid).not.toEqual(after); // was on its way
  await expect(ben).toHaveClass(/is-removed/);
});

test("cross product: a copy walks out of the original", async ({ page }) => {
  await open(page, "schule/11-kreuzprodukt.json");
  const lena = fig(page, "SCHUELER#1~0");
  const start = await position(lena);
  await page.locator("#btn-forward").click();
  const copy = fig(page, "SCHUELER#1~1");
  await expect(copy).toHaveCount(1);
  await page.waitForTimeout(60);
  const early = await position(copy);
  await expect.poll(() => copy.evaluate((n) => n.getAnimations().length), { timeout: 5000 }).toBe(0);
  const end = await position(copy);
  expect(end).not.toEqual(early);
  // starts near where Lena stood on the shelf
  expect(Math.abs(early[0] - start[0]) + Math.abs(early[1] - start[1])).toBeLessThan(
    Math.abs(end[0] - start[0]) + Math.abs(end[1] - start[1]));
  await expect(page.locator(".fig-count:not([hidden])").first()).toBeVisible();
});

test("LEFT JOIN: houses, NULL house and table status", async ({ page }) => {
  await open(page, "schule/07-left-join.json@2");
  await expect(page.locator(".prop-house")).toHaveCount(5);
  await expect(page.locator(".prop-house.is-null")).toHaveCount(1);
  await expect(page.locator("table.result")).toContainText("ohne Partner (NULL)");
});

test("reduced motion: no transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "schule/01-where-order-by.json");
  await page.locator("#btn-forward").click();
  await page.waitForTimeout(100);
  expect(await fig(page, "SCHUELER#2~0").evaluate((n) => n.getAnimations().length)).toBe(0);
});

test("layout: no page overflow, stage scrolls inside its box, 44px controls", async ({ page }) => {
  await open(page, "esl/05-drei-tabellen.json@3");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const id of ["#btn-restart", "#btn-back", "#btn-play", "#btn-forward", "#run-btn"]) {
    const loc = page.locator(id);
    if (!(await loc.count())) continue;
    const box = await loc.boundingBox();
    expect(box.height, id).toBeGreaterThanOrEqual(44);
    expect(box.width, id).toBeGreaterThanOrEqual(44);
  }
});

test("GROUP BY: figures walk into baskets and shrink to heads", async ({ page }) => {
  await open(page, "schule/13-count-pro-klasse.json");
  const lena = fig(page, "SCHUELER#1~0");
  const before = await position(lena);
  await page.locator("#btn-forward").click();
  await expect(page.locator(".fig.basket")).toHaveCount(4);
  await expect.poll(() => lena.evaluate((n) => n.getAnimations().length), { timeout: 5000 }).toBe(0);
  expect(await position(lena)).not.toEqual(before);
  await expect(lena).toHaveClass(/is-head/);
  const scale = await lena.evaluate((n) => new DOMMatrixReadOnly(getComputedStyle(n).transform).a);
  expect(scale).toBeCloseTo(0.5, 2);
});

test("DISTINCT: a duplicate walks onto the first equal row and fades out", async ({ page }) => {
  await open(page, "schule/20-distinct.json@2");
  await page.locator("#btn-forward").click();
  const ben = fig(page, "SCHUELER#2~0");
  await expect(ben).toHaveClass(/is-merging/);
  await expect.poll(() => ben.evaluate((n) => getComputedStyle(n).opacity), { timeout: 8000 }).toBe("0");
  expect(await position(ben)).toEqual(await position(fig(page, "SCHUELER#1~0")));
});

test("constraint violation: the new figure bounces off the guard, then the statement is rolled back", async ({ page }) => {
  await open(page, "schule/27-fehler-pk.json");
  await page.locator("#btn-forward").click();
  const offender = page.locator(".fig.is-violation");
  await expect(offender).toHaveCount(1);
  await expect(page.locator(".prop-guard")).toBeVisible();
  const body = offender.locator(".fig-body");
  await expect.poll(() => body.evaluate((n) => n.getAnimations().length), { timeout: 4000 }).toBeGreaterThan(0);
  await page.locator("#btn-forward").click();
  await expect(page.locator(".error-box")).toContainText("ORA-00001");
  await expect(page.locator(".fig.is-violation:not(.is-hidden)")).toHaveCount(0);
});

test("schema tab: DDL builds the ERD step by step; SELECT can switch to it", async ({ page }) => {
  const errors = await open(page, "schule/34-create-table-fk.json");
  await expect(page.locator("#tab-stage")).toBeHidden();
  await expect(page.locator('.erd-box[data-table="PRUEFUNG"]')).toBeVisible();
  await expect(page.locator("path.erd-line")).toHaveCount(1);
  for (let i = 0; i < 3; i++) await page.locator("#btn-forward").click();
  await expect(page.locator("path.erd-line")).toHaveCount(3);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await page.locator("#example-select").selectOption("schule/06-inner-join.json");
  await expect(page.locator("#tab-stage")).toBeVisible();
  await page.locator("#tab-schema").click();
  await expect(page.locator("#tab-schema")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".erd-box.is-used")).toHaveCount(2);
  await page.locator("#tab-stage").click();
  await expect(page.locator(".fig").first()).toBeVisible();
  expect(errors).toEqual([]);
});
