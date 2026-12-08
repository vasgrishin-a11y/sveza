import { test, expect } from "@playwright/test";
import { boot, nav, month } from "./seed";
test("V14 inventory, IBP comparison, independent tree, campaign colours, fresh rules and two-stage orders", async ({
  page,
}) => {
  test.setTimeout(300000);
  await boot(page);
  await nav(page, "plan");
  const table = page.locator("table").filter({
    has: page.getByRole("columnheader", { name: /Обеспечение среза/ }),
  });
  await expect(table).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Статус", exact: true }),
  ).toHaveCount(0);
  await expect(table).toContainText("Δ");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  const kpi = await page.locator(".kpi").first().boundingBox(),
    chart = await page.locator(".inventory-chart-pair").boundingBox();
  expect(kpi!.y).toBeLessThan(chart!.y);
  const aging = page.locator("#inventory-aging"),
    heat = page.locator(".coverage-heatmap");
  expect(
    await heat.evaluate(
      (el) =>
        !!(
          el.compareDocumentPosition(
            document.querySelector("#inventory-aging")!,
          ) & Node.DOCUMENT_POSITION_FOLLOWING
        ),
    ),
  ).toBe(true);
  const before = await page
    .locator(".turnover-comparison svg")
    .evaluate((el) => el.outerHTML);
  await page.locator("#stock-echelon").selectOption("dc");
  const after = await page
    .locator(".turnover-comparison svg")
    .evaluate((el) => el.outerHTML);
  expect(before).not.toBe(after);
  await page.locator("#stock-echelon").selectOption("all");
  await page.locator('[data-action="aging-none"]').click();
  await expect(aging.locator("table tbody tr")).toHaveCount(0);
  await page.locator('[data-action="aging-all"]').click();
  expect(await aging.locator("table tbody tr").count()).toBeGreaterThan(0);
  await expect(page.locator(".material-aging")).toHaveAttribute("open", "");
  await month(page, "2027-04");
  const rows = aging.locator("table tbody tr");
  expect(await rows.count()).toBeGreaterThan(0);
  await expect(aging).not.toContainText("Возраст >180 дней");
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  await expect(page.locator("#campaign-color")).toHaveValue("recipe");
  const ids = await page
    .locator("[data-sequence-block]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-id")));
  expect(await page.locator(".sequence-kpis").count()).toBeGreaterThan(0);
  await page.locator("#campaign-color").selectOption("product");
  await expect(page.locator("#campaign-color")).toHaveValue("product");
  expect(
    await page
      .locator("[data-sequence-block]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-id"))),
  ).toEqual(ids);
  await expect(page.locator(".campaign-kpis")).toContainText("Время переходов");
  await nav(page, "orders");
  await expect(page.locator(".orders-screen")).toContainText(
    "Обеспечены утверждённым IBP",
  );
  await expect(page.locator('[data-action="portfolio-aatp"]')).toBeVisible();
  await expect(page.locator('[data-action="reset-calendar"]')).toBeVisible();
  await page.locator('[data-action="config"]').click();
  await page.locator('[name="basis"]').selectOption("fresh");
  await expect(page.locator("#parameter-blocks [data-rule]")).toHaveCount(0);
  await page.locator(".add-rule").first().click();
  await expect(page.locator("#parameter-blocks [data-rule]")).toHaveCount(1);
  const scope = page.locator(".scope-pick").first();
  await scope.locator("summary").click();
  await scope.locator(".scope-clear").click();
  await expect(scope.locator("input:checked")).toHaveCount(0);
  await scope.locator(".scope-all").click();
  expect(await scope.locator("input:checked").count()).toBe(
    await scope.locator("input").count(),
  );
});
