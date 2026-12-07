import { test, expect } from "@playwright/test";
import { boot, nav } from "./seed";
test("SKU filter, historical turnover, norm visuals and compact capacity matrix", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  await expect(page.locator("#turnover-year")).toHaveValue("2027");
  const before = await page.locator("#inventory-dynamics").textContent();
  await page.locator(".sku-multi summary").click();
  await page.locator('[data-sku="FK"]').uncheck();
  await expect(page.locator(".sku-multi summary")).toContainText("SKU");
  expect(await page.locator("#inventory-dynamics").textContent()).not.toEqual(
    before,
  );
  await expect(page.locator(".norm-indicator").first()).toBeVisible();
  await page.locator("#turnover-year").selectOption("2026");
  await expect(page.locator(".turnover-comparison")).toContainText(
    "Учебный факт 2026",
  );
  await expect(
    page.locator(".turnover-comparison .month-axis button"),
  ).toHaveCount(12);
  await page.locator('[data-action="plan-tab"][data-id="loads"]').click();
  const matrix = page.locator(".capacity-matrix");
  const heading = await matrix.locator("h3").boundingBox(),
    table = await matrix.locator("table").boundingBox();
  expect(table!.y).toBeGreaterThan(heading!.y);
  expect(table!.width).toBeLessThan(600);
});
test("selected demand is separate from assumptions; target and MD are visible", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="shortage"]').click();
  await expect(page.locator(".shortage-demand-table")).toContainText(
    "Потенциальный МД",
  );
  await page.locator('[data-action="shortage-auto"]').click();
  await expect(page.locator("main")).not.toContainText("Результаты решений");
  await page.locator("[data-shortage-row]").first().check();
  await page.locator("#shortage-target").fill("100");
  await page.locator('[data-action="shortage-auto"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("main")).toContainText("МД по спросу, млн ₽");
});
test("campaign program is identical in planning and Gantt; legends select materials", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  const blocks = await page
    .locator("[data-sequence-block]")
    .evaluateAll((els) =>
      els.map((e) => [
        e.getAttribute("data-sequence-block"),
        e.getAttribute("data-hours"),
      ]),
    );
  expect(blocks.length).toBeGreaterThan(0);
  const panel = page
    .locator(".sequence-panel")
    .filter({ has: page.locator("[data-sequence-legend]") })
    .first();
  await panel.locator("[data-sequence-legend]").first().click();
  await expect(panel.locator("[data-sequence-legend]").first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator('[data-action="campaign-gantt"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  const actual = await page
    .locator("[data-sequence-block]")
    .evaluateAll((els) =>
      els.map((e) => [
        e.getAttribute("data-sequence-block"),
        e.getAttribute("data-hours"),
      ]),
    );
  expect(actual).toEqual(blocks);
  await expect(page.locator('[data-action="gantt-continuous"]')).toContainText(
    "Скрыты",
  );
  const controls = await page.locator(".gantt-panel #gantt-days").boundingBox(),
    chart = await page.locator(".gantt-panel .gantt-scroll").boundingBox();
  expect(chart!.y).toBeGreaterThan(controls!.y);
  await page.locator('[data-action="gantt-continuous"]').click();
  await expect(page.locator('[data-action="gantt-continuous"]')).toContainText(
    "все ресурсы",
  );
  const scroll = page.locator(".gantt-scroll");
  await page.locator(".gantt-header .gantt-label").scrollIntoViewIfNeeded();
  await scroll.evaluate((el) => (el.scrollLeft = 100));
  const label = await page.locator(".gantt-header .gantt-label").boundingBox();
  await page.mouse.move(label!.x + 120, label!.y + 12);
  await page.mouse.down();
  await page.mouse.move(label!.x + 60, label!.y + 12, { steps: 5 });
  await page.mouse.up();
  expect(await scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
  await page.locator(".gantt-filters summary").click();
  await page.locator(".order-chips [data-action=gantt-order]").first().click();
  expect(await page.locator(".gantt-op.selected").count()).toBeGreaterThan(0);
  expect(await page.locator(".gantt-op.dimmed").count()).toBeGreaterThan(0);
  await expect(page.locator(".gantt-links")).toBeAttached();
});
test("version defaults visibly select every scoped object and allow real economic controls", async ({
  page,
}) => {
  await boot(page);
  await page.locator('[data-action="config"]').click();
  const scopes = page.locator("#config-form .scope-pick");
  expect(await scopes.count()).toBeGreaterThan(0);
  expect(
    await scopes.locator('input[type="checkbox"]:not(:checked)').count(),
  ).toEqual(0);
  await expect(page.locator('[name$="v.discount"]')).toBeAttached();
  await expect(page.locator('[name$="v.conversionCost"]')).toBeAttached();
  await expect(page.locator('[name$="v.rawPrice"]')).toBeAttached();
});
