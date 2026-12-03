import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
test("network overview → control IBP → quotas → D-104 → Gantt → outage → order → monthly deviation → cancel", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const external: string[] = [];
  page.on("request", (r) => {
    if (
      !r.url().startsWith("http://localhost:") &&
      !r.url().startsWith("http://127.0.0.1:") &&
      !r.url().startsWith("data:")
    )
      external.push(r.url());
  });
  await page.goto("./");
  await expect(page.locator(".network-map")).toBeVisible({ timeout: 60000 });
  await expect(page.locator(".map-point")).toHaveCount(7);
  await expect(page.locator("#mode")).toHaveValue("network");
  await page.screenshot({
    path: "test-results/01-overview.png",
    fullPage: true,
  });
  await page.locator('[data-action="control-demo"]').first().click();
  await expect(page.locator(".control-flow")).toBeVisible();
  await expect(page.locator(".control-flow")).toContainText("680");
  await page.locator('[data-action="redistribute"]').click();
  await expect(page.locator(".kpis")).toContainText("980");
  await page.locator('[data-action="approve"]').click();
  await expect(page.locator(".versionbar")).toContainText("BASE-V1");
  await page
    .locator('[data-action="open-order"][data-id="D-104"]')
    .first()
    .click();
  await expect(page.locator("#order-form")).toBeVisible();
  await expect(page.locator('select[name="customer"]')).toHaveValue("C011");
  await page.locator('[name="split"]').uncheck();
  await page.locator('[data-action="check-order"]').click();
  await expect(page.locator(".offer-reasons")).toContainText(
    "запретил дробление",
  );
  await expect(page.locator('[data-action="confirm-order"]')).toBeDisabled();
  await page.locator('[name="split"]').check();
  await page.locator('[data-action="check-order"]').click();
  await expect(page.locator(".offer-table")).toContainText("20 апр");
  await expect(page.locator(".offer-table")).toContainText("23 апр");
  await expect(page.locator('[data-action="confirm-order"]')).toBeEnabled();
  await page.locator('[data-action="confirm-order"]').click();
  await expect(page.locator(".promise-summary")).toBeVisible();
  await page.screenshot({ path: "test-results/02-order.png", fullPage: true });
  await page.locator('[data-action="order-gantt"]').click();
  await expect(page.locator(".gantt-op")).toHaveCount(14);
  await page.screenshot({ path: "test-results/03-gantt.png", fullPage: true });
  await page.locator(".gantt-op").first().click();
  await expect(page.getByRole("dialog")).toContainText("Лист1!A");
  await page.locator('[data-action="close-modal"]').click();
  await page.locator('[data-action="preset-outage"]').click();
  await expect(page.locator(".bottom-grid table")).toContainText("22 апр");
  await expect(page.locator(".bottom-grid table")).toContainText("+2 дня");
  await page.screenshot({ path: "test-results/04-outage.png", fullPage: true });
  await page.locator('.bottom-grid [data-action="open-order"]').first().click();
  await expect(page.locator(".promise-summary")).toContainText("22 апр");
  await expect(page.locator(".promise-summary")).toContainText("80,0");
  await page.reload();
  await expect(page.locator(".promise-summary")).toBeVisible({
    timeout: 60000,
  });
  await expect(page.locator(".promise-summary")).toContainText("22 апр");
  await page.locator('[data-action="order-gantt"]').click();
  await page.locator('[data-action="preset-may"]').click();
  await page.locator('.scenario-actions [data-id="versions"]').click();
  await expect(page.locator(".subsection").first()).toContainText("-80");
  await expect(page.locator(".subsection").first()).toContainText("80");
  const downloadEvent = page.waitForEvent("download");
  await page.locator('[data-action="export"]').click();
  const download = await downloadEvent;
  const path = await download.path();
  const files = unzipSync(readFileSync(path!));
  expect(strFromU8(files["xl/workbook.xml"])).toContain("Отклонения");
  expect(strFromU8(files["xl/workbook.xml"])).toContain("Обзор KPI");
  expect(strFromU8(files["xl/workbook.xml"])).toContain("Сервис OTIF");
  expect(
    Object.keys(files).filter((p) => p.includes("worksheets/sheet")).length,
  ).toBe(12);
  await page
    .locator('[data-action="navigate"][data-id="orders"]')
    .first()
    .click();
  await page.locator('[data-action="cancel-order"]').click();
  await page.locator('[data-action="cancel-confirm"]').click();
  await expect(page.locator(".order-steps")).toBeVisible();
  await expect(page.locator(".promise-summary")).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
test("routes, seven plant filters, scenario switch, parameter recalculation and A/B", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.locator(".network-map")).toBeVisible({ timeout: 60000 });
  await page.locator("#scenario").selectOption("TM_RESTART");
  await expect(page.locator(".loading-panel")).toHaveCount(0, {
    timeout: 60000,
  });
  await expect(page.locator(".plant-list")).toContainText("40 000");
  await page.locator('[data-action="navigate"][data-id="routes"]').click();
  await expect(page.locator(".route-operations").first()).toContainText(
    "Ламинирование",
  );
  await page.locator("#plant").selectOption("UI");
  await page.locator("#route-item").selectOption("FLEX");
  await expect(page.locator(".route-level").first()).toContainText(
    "Сращивание",
  );
  await page.locator('[data-action="route-operation"]').first().click();
  await expect(page.getByRole("dialog")).toContainText("Лист1!");
  await page.keyboard.press("Escape");
  await page.locator('[data-action="navigate"][data-id="plan"]').click();
  await page.locator('[data-action="config"]').click();
  await page.locator('[name="demandFactor"]').fill("130");
  await page.locator('#config-form button[type="submit"]').click();
  await expect(page.locator(".calculating")).toHaveCount(0, { timeout: 60000 });
  await page.locator('[data-action="navigate"][data-id="compare"]').click();
  await page.locator("#compare-scenario").selectOption("BASE");
  await page.locator('[data-action="compare-calc"]').click();
  await expect(page.locator(".panel h2")).toContainText("Сравнение A / B", {
    timeout: 60000,
  });
  await page.screenshot({
    path: "test-results/05-compare.png",
    fullPage: true,
  });
});

test("1366×768 layout and isolated scenario obligations survive switching", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("./");
  await expect(page.locator(".network-map")).toBeVisible({ timeout: 60000 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.locator('[data-action="control-demo"]').first().click();
  await page.locator('[data-action="redistribute"]').click();
  await page
    .locator('[data-action="open-order"][data-id="D-104"]')
    .first()
    .click();
  await page.locator('[data-action="check-order"]').click();
  await page.locator('[data-action="confirm-order"]').click();
  await page.locator("#scenario").selectOption("LAM_OUTAGE");
  await expect(page.locator(".promise-summary")).toContainText("22 апр");
  await page.locator("#scenario").selectOption("BASE");
  await expect(page.locator(".promise-summary")).not.toContainText("22 апр");
  await expect(page.locator(".promise-summary")).toContainText("20 апр");
  await page.locator('[data-action="navigate"][data-id="gantt"]').click();
  await expect(page.locator(".gantt-op")).toHaveCount(14);
  await page.screenshot({
    path: "test-results/06-gantt-1366.png",
    fullPage: true,
  });
});
