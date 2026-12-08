import { test, expect } from "@playwright/test";
import { boot, nav } from "./seed";
test("V12: shared inventory tree, always-open FIFO table, native material norms, multi-product legends and daily norm deviations", async ({
  page,
}) => {
  test.setTimeout(180000);
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  await expect(page.locator("#stock-level")).toHaveCount(0);
  const aging = page.locator("#inventory-aging");
  await expect(aging).toHaveJSProperty("tagName", "SECTION");
  await expect(page.locator("main")).toContainText("не на сегодня");
  await expect(aging.locator("table")).toBeVisible();
  await expect(aging.locator("svg")).toHaveCount(0);
  await page
    .locator(".product-tree[data-product-branch='root']>summary")
    .click();
  const group = page
    .locator(".product-tree[data-product-branch='root'] [data-sku-set]")
    .nth(1);
  const prior = await page.locator("#inventory-dynamics").textContent();
  await group.uncheck();
  await expect(page.locator("#inventory-dynamics")).not.toHaveText(prior!);
  await expect(page.locator(".sku-multi summary")).toContainText("SKU");
  await page
    .locator(".product-tree[data-product-branch='root'] [data-sku-set]")
    .first()
    .check();
  await expect(page.locator(".material-aging")).toHaveAttribute("open", "");
  const cells = page.locator(".material-norm");
  expect(await cells.count()).toBeGreaterThan(0);
  for (const text of (await cells.allTextContents()).slice(0, 10))
    expect(text).toContain("Δ");
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  await expect(page.locator("main")).not.toContainText(
    "Работа и переналадки по ключевым переделам",
  );
  for (const pool of ["PREP", "DEBARK", "BUCK", "REPAIR", "SORT", "PACK"])
    await expect(page.locator(`[data-sequence-pool="KS_${pool}"]`)).toHaveCount(
      0,
    );
  // This regression exercises the retained multi-product legend, not the new recipe default.
  await page.locator("#campaign-color").selectOption("product");
  const panel = page
    .locator(".sequence-panel")
    .filter({ has: page.locator("[data-sequence-legend]") })
    .first();
  const legends = panel.locator("[data-sequence-legend]");
  expect(await legends.count()).toBeGreaterThan(1);
  const before = await panel
    .locator("[data-sequence-block]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-sequence-block")),
    );
  await legends.nth(0).click();
  await legends.nth(1).click();
  await expect(
    panel.locator('[data-sequence-legend][aria-pressed="true"]'),
  ).toHaveCount(2);
  expect(
    await panel
      .locator("[data-sequence-block]")
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-sequence-block")),
      ),
  ).toEqual(before);
  await page.locator('[data-action="campaign-gantt"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("main")).not.toContainText(
    "Исходная программа кампаний",
  );
  await expect(
    page.locator("h2", { hasText: "Производственные заказы" }),
  ).toHaveCount(0);
  await expect(page.locator(".scheduling-kpis")).toBeVisible();
  await expect(page.locator("#gantt-days")).toHaveValue("31");
  await expect(
    page.getByRole("heading", {
      name: "Заказ → кампании → готовность → прогноз",
    }),
  ).toBeAttached();
  const daily = page.locator(".daily-load");
  await daily.locator(":scope > summary").click();
  const dailyCells = daily.locator(".heat-cell");
  expect(await dailyCells.count()).toBeGreaterThan(31);
  expect(
    await dailyCells.evaluateAll((els) =>
      els.every(
        (el) =>
          /\d.*\/.*\d/.test(el.textContent || "") &&
          /Δ [+-]/.test(el.textContent || ""),
      ),
    ),
  ).toBe(true);
  await expect(daily).toContainText("календарная норма линии");
  await page.screenshot({ path: ".cache/v12-gantt.png", fullPage: false });
});
