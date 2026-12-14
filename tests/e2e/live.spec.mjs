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
  await expect(page.locator("#btn-login")).toBeVisible();
  await expect(page.locator("#connection-status")).not.toHaveText("");
  if (await page.locator("#btn-login.is-connected").isVisible()) {
    await page.click("#btn-login"); // reopen the login dialog, then disconnect
    await page.click("#btn-disconnect");
  } else {
    await expect(page.locator("#login-dialog")).toBeVisible(); // opens by itself when not connected
  }
  await page.screenshot({ path: "test-results/live-login.png" });
  await page.fill("#conn-user", process.env.SQLBUEHNE_LIVE_USER);
  await page.fill("#conn-password", process.env.SQLBUEHNE_LIVE_PASSWORD);
  await page.click("#btn-connect");
  await expect(page.locator("#connection-status")).toHaveClass(/is-ok/);
  await expect(page.locator("#conn-password")).toHaveValue("");
  // connected: dialog closed, the header button shows the connection
  await expect(page.locator("#login-dialog")).toBeHidden();
  await expect(page.locator("#btn-login")).toHaveClass(/is-connected/);
  await expect(page.locator("#login-text")).toContainText("Verbunden: " + process.env.SQLBUEHNE_LIVE_USER);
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

test("live: result only for UNION, ORA error with position, other statements refused", async ({ page }) => {
  const errors = await connected(page);
  await run(page, "SELECT name FROM schueler UNION SELECT klasse FROM klasse");
  await expect(page.locator(".stage-message")).toBeVisible();
  await expect(page.locator("#explanation")).toContainText("UNION");
  await expect(page.locator("table.result tbody tr")).toHaveCount(12);
  await expect(page.locator("table.result")).not.toContainText("[object");

  await run(page, "SELECT nme, note FROM schueler");
  await expect(page.locator(".error-box")).toContainText("ORA-00904");
  await expect(page.locator("mark.hl-error")).toHaveText("nme");

  await run(page, "TRUNCATE TABLE schueler");
  await expect(page.locator("#query-status")).toContainText("nicht aus");
  expect(errors).toEqual([]);
});

async function stepCount(page) {
  await expect(page.locator("#step-counter")).toHaveText(/Schritt 1 von \d+/);
  return Number((await page.locator("#step-counter").textContent()).match(/von (\d+)/)[1]);
}

/** Steps forward to the last step (autoplay may be running meanwhile). */
async function lastStep(page) {
  const n = await stepCount(page);
  const target = `Schritt ${n} von ${n}`;
  for (let i = 0; i < 4 * n && (await page.locator("#step-counter").textContent()) !== target; i++) {
    if (await page.locator("#btn-forward").isEnabled()) await page.click("#btn-forward");
    else await page.waitForTimeout(150);
  }
  await expect(page.locator("#step-counter")).toHaveText(target);
}

test("live: DML dry run with ROLLBACK, constraint violation, commit only after the dialog", async ({ page }) => {
  const errors = await connected(page);
  await expect(page.locator("#commit-row")).toBeVisible();
  await run(page, "UPDATE schueler\nSET note = note - 1\nWHERE klasse_id = 2");
  await expect(page.locator("#step-counter")).toHaveText("Schritt 1 von 4");
  await lastStep(page);
  await expect(page.locator("#explanation")).toContainText("ROLLBACK");

  await run(page, "UPDATE schueler\nSET note = note + 1");
  await lastStep(page);
  await expect(page.locator(".error-box")).toContainText("ORA-02290");
  await expect(page.locator("mark.hl-error")).toHaveText("note + 1");

  // ticked, but cancelled in the dialog: stays a dry run
  await page.check("#commit-check");
  await run(page, "INSERT INTO klasse (id, klasse)\nVALUES (50, '9ZZZ')");
  await expect(page.locator("#confirm-dialog")).toBeVisible();
  await expect(page.locator("#confirm-body")).toContainText("KLASSE");
  await page.click("#confirm-cancel");
  await expect(page.locator("#query-status")).toContainText("Probelauf");
  await expect(page.locator("#commit-check")).not.toBeChecked(); // applies to one run only
  await run(page, "SELECT COUNT(*) AS n FROM klasse WHERE id = 50");
  await expect(page.locator("table.result tbody")).toContainText("0");

  // confirmed: last step is COMMIT; then clean up the same way
  for (const [sql, word] of [["INSERT INTO klasse (id, klasse)\nVALUES (50, '9ZZZ')", "COMMIT"],
    ["DELETE FROM klasse WHERE id = 50", "COMMIT"]]) {
    await page.check("#commit-check");
    await run(page, sql);
    await page.click("#confirm-ok");
    await expect(page.locator("#query-status")).toContainText("Gespeichert");
    await lastStep(page);
    await expect(page.locator("#explanation")).toContainText(word);
  }
  await page.waitForTimeout(1500); // let the figures arrive
  await page.screenshot({ path: "test-results/live-commit.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("live: DDL runs only after the dialog and builds the schema view", async ({ page }) => {
  const errors = await connected(page);
  // leftover from an aborted run? (an ORA-00942 here is fine)
  await run(page, "DROP TABLE e2e_raum PURGE");
  await page.click("#confirm-ok");
  await expect(page.locator("#run-btn")).toBeEnabled();
  const create = "CREATE TABLE e2e_raum (\n  id NUMBER(3) CONSTRAINT pk_e2e_raum PRIMARY KEY,\n"
    + "  name VARCHAR2(20) NOT NULL,\n  klasse_id NUMBER(3) CONSTRAINT fk_e2e_raum_klasse REFERENCES klasse (id)\n)";
  await run(page, create);
  await expect(page.locator("#confirm-dialog")).toBeVisible();
  await expect(page.locator("#confirm-body")).toContainText("E2E_RAUM");
  await page.click("#confirm-cancel");
  await expect(page.locator("#query-status")).toContainText("nichts ausgeführt");

  await run(page, create);
  await page.click("#confirm-ok");
  await expect(page.locator("#step-counter")).toHaveText("Schritt 1 von 3");
  await expect(page.locator("#tab-schema")).toHaveAttribute("aria-selected", "true");
  await lastStep(page);
  await expect(page.locator('.erd-box[data-table="E2E_RAUM"]')).toBeVisible();
  await expect(page.locator('.erd-box[data-table="KLASSE"]')).toBeVisible(); // FK neighbour
  await expect(page.locator(".erd-line")).not.toHaveCount(0);
  await page.screenshot({ path: "test-results/live-ddl.png", fullPage: true });

  await run(page, "DROP TABLE e2e_raum PURGE");
  await expect(page.locator("#confirm-body")).toContainText("gelöscht");
  await page.click("#confirm-ok");
  await expect(page.locator('.erd-box.is-removed[data-table="E2E_RAUM"]')).toBeVisible();
  await expect(page.locator(".erd-removed-tag")).toContainText("wird gelöscht");
  expect(errors).toEqual([]);
});

test("live: tasks are checked on Oracle with a diagnosis, the solution unlocks after the first check", async ({ page }) => {
  const errors = await connected(page);
  await page.click("#mode-tasks");
  await page.selectOption("#task-select", "schule/s04");
  await expect(page.locator("#task-schema")).toContainText("KLASSE_ID (→ KLASSE)"); // live from the catalog
  await page.click("#task-schema-btn");
  await expect(page.locator(".erd-box")).toHaveCount(2);
  await page.click("#tab-stage");
  await expect(page.locator("#task-solution")).toBeDisabled();
  // wrong order
  await page.fill("#sql-input", "SELECT name, note FROM schueler ORDER BY name");
  await page.click("#task-check");
  await expect(page.locator("#task-feedback")).toHaveClass(/is-warn/);
  await expect(page.locator("#task-feedback")).toContainText("Reihenfolge");
  await expect(page.locator("#step-counter")).toHaveText(/Schritt 1 von \d+/); // own statement on the stage
  await expect(page.locator("#task-solution")).toBeEnabled();
  // rows missing: example table
  await page.fill("#sql-input", "SELECT name, note FROM schueler WHERE note < 4 ORDER BY note, name");
  await page.click("#task-check");
  await expect(page.locator("#task-feedback table.result")).toBeVisible();
  await expect(page.locator("#task-feedback")).toContainText("fehlen");
  // correct
  await page.fill("#sql-input", "SELECT name, note\nFROM schueler\nORDER BY note, name");
  await page.click("#task-check");
  await expect(page.locator("#task-feedback")).toHaveClass(/is-ok/);
  await expect(page.locator("#task-progress")).toContainText("1 von");
  await expect(page.locator("#task-select option[value='schule/s04']")).toContainText("✓");
  // DML task: dry run, nothing saved
  await page.selectOption("#task-select", "schule/s12");
  await page.fill("#sql-input", "UPDATE schueler SET note = 2");
  await page.click("#task-check");
  await expect(page.locator("#task-feedback")).toContainText("danach");
  await page.click("#task-solution");
  await expect(page.locator("#sql-input")).toHaveValue(/WHERE name = 'Ivo'/);
  await expect(page.locator("#task-feedback")).toContainText("Musterlösung");
  await page.screenshot({ path: "test-results/live-task.png", fullPage: true });
  // a DDL statement is never run by a check
  await page.selectOption("#task-select", "schule/s01");
  await page.fill("#sql-input", "DROP TABLE schueler");
  await page.click("#task-check");
  await expect(page.locator("#task-feedback")).toContainText("SELECT");
  await run(page, "SELECT COUNT(*) AS n FROM schueler WHERE note = 2");
  await expect(page.locator("table.result")).toBeVisible();
  expect(errors).toEqual([]);
});

test("live: a reload without token explains how to get back in", async ({ page }) => {
  await page.goto(new globalThis.URL(URL).origin + "/");
  await expect(page.locator("#query-status")).toContainText("#token=");
  await expect(page.locator("#btn-login")).toBeHidden();
});
