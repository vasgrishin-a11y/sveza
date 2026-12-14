import { test, expect } from "@playwright/test";
import { boot, nav } from "./seed";
test("overview preserves annual context; review routes to IBP and monthly balance shares detail", async ({
  page,
}) => {
  await boot(page);
  for (const id of ["volume-panel", "finance-panel", "demand-panel"]) {
    await expect(page.locator(`#${id} .month-axis button`)).toHaveCount(12);
    await expect(page.locator(`#${id} .context-month`)).toHaveCount(11);
    expect(
      await page.locator(`#${id} [opacity="0.22"]`).count(),
    ).toBeGreaterThan(0);
  }
  await page.locator('#decision-panel [data-action="navigate"]').click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('[data-action="plan-tab"].active')).toHaveAttribute(
    "data-id",
    "plan",
  );
  await expect(page.locator("main")).toContainText("Маржинальность / цель");
  const balance = page
    .locator(".subsection")
    .filter({ has: page.getByRole("heading", { name: /Месячный баланс/ }) });
  const groups = await balance.locator("tbody tr").count();
  await page.locator("#granularity").selectOption("sku");
  expect(await balance.locator("tbody tr").count()).toBeGreaterThan(groups);
});
test("inventory tree changes the selected product slice; heatmap filter escapes clipping; columns stay pinned", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  const groups = await page.locator("#inventory-aging tbody tr").count();
  await page
    .locator(".product-tree[data-product-branch='root']>summary")
    .click();
  await page
    .locator(".product-tree[data-product-branch='root'] [data-sku-set]")
    .nth(1)
    .uncheck();
  expect(await page.locator("#inventory-aging tbody tr").count()).toBeLessThan(
    groups,
  );
  await page
    .locator(".product-tree[data-product-branch='root'] [data-sku-set]")
    .first()
    .check();
  const filter = page.locator(".coverage-heatmap thead .column-filter").first();
  await filter.locator("summary").click();
  const menu = filter.locator(".table-filter-menu");
  await expect(menu).toBeVisible();
  const rect = await menu.boundingBox();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(1000);
  await menu.locator('input[type="checkbox"]').first().check();
  await expect(page.locator(".coverage-heatmap tbody tr:visible")).toHaveCount(
    1,
  );
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const wrap = page.locator(".coverage-heatmap").locator("..");
  await expect(page.locator(".coverage-heatmap thead th").first()).toHaveClass(
    /frozen-column/,
  );
  const before = await page
    .locator(".coverage-heatmap thead th")
    .first()
    .boundingBox();
  await wrap.evaluate((el) => {
    el.scrollLeft = 800;
  });
  const after = await page
    .locator(".coverage-heatmap thead th")
    .first()
    .boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
});
test("five imported requests refresh counters, remain separate after approval, and approval can be rolled back", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "orders");
  await page.locator('[data-action="refresh-portfolio"]').click();
  await expect(
    page.locator(
      '.obligations-table [data-action="open-order"][data-id^="IMPORT-JAN-FILM-"]:visible',
    ),
  ).toHaveCount(5);
  await page.locator('[data-action="refresh-portfolio"]').click();
  await expect(
    page.locator(
      '.obligations-table [data-action="open-order"][data-id^="IMPORT-JAN-FILM-"]:visible',
    ),
  ).toHaveCount(5);
  await expect(
    page.locator('.order-checks label:has(input[name="split"])'),
  ).toHaveAttribute("title", /частичное обеспечение/);
  await nav(page, "plan");
  await page.locator('[data-action="approve"]').click();
  await expect(page.locator(".approval-business tbody tr")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toContainText(
    "не подтверждает заявки",
  );
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  await page.locator('[data-action="plan-tab"][data-id="versions"]').click();
  await page.locator('[data-action="approval-rollback"]').click();
  await page.locator('[data-action="approval-rollback-confirm"]').click();
  await expect(page.locator(".versionbar")).toContainText("не утверждена");
  await nav(page, "orders");
  for (const row of await page
    .locator(".obligations-table tr")
    .filter({ has: page.locator('[data-id^="IMPORT-JAN-FILM-"]') })
    .all())
    await expect(row).toContainText("Заявка");
});
test("demand actions are persisted and auto-selection returns feasible partial acceptance", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="shortage"]').click();
  const choice = page.locator("input[data-shortage-action]").first();
  await choice.check();
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(page.locator("input[data-shortage-action]").first()).toBeChecked(
    { timeout: 60000 },
  );
  await page.locator("input[data-shortage-row]").first().check();
  await page.locator('[data-action="shortage-auto"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("main")).toContainText("Результаты решений");
  await expect(page.locator("main")).toContainText("только отмеченных строк");
  await page.screenshot({ path: ".cache/demand-decisions.png" });
});
test("KAMA-style campaign sequence selects month; Gantt zoom supports shifts, hours and period end", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  await page.locator(".period-picker summary").click();
  await page.locator('[data-action="period-all"]').click();
  await page.locator('[data-action="period-close"]').click();
  const chart = page.locator(".sequence-panel").first();
  await expect(chart.locator(".campaign-month")).toHaveCount(12);
  await expect(chart.locator("[data-sequence-legend]").first()).toBeVisible();
  await chart
    .locator('.campaign-month [data-action="month"]')
    .first()
    .click({ timeout: 30000 });
  await expect(chart.locator(".campaign-month")).toHaveCount(1);
  await page
    .locator('.campaign-registry [data-action="planning-card"]')
    .first()
    .click();
  await page.locator('[data-action="planning-gantt"]').click();
  await expect(page.locator(".gantt-op").first()).toBeVisible({
    timeout: 60000,
  });
  await page.locator("#gantt-days").selectOption(String(1 / 3));
  await expect(page.locator(".gantt-day")).toHaveCount(8);
  await page.locator("#gantt-days").selectOption(String(1 / 24));
  await expect(page.locator(".gantt-day")).toHaveCount(1);
  await page.locator("#gantt-hour").selectOption("8");
  await expect(page.locator(".gantt-day strong")).toHaveText("08:00");
  await page.locator('[data-action="gantt-next"]').click();
  await expect(page.locator(".gantt-day strong")).toHaveText("09:00");
  await page.locator("#gantt-end").fill("2027-01-03");
  expect(await page.locator(".gantt-day").count()).toBeGreaterThan(1);
  await page.screenshot({ path: ".cache/gantt-zoom.png" });
});
