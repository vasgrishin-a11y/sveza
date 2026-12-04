import { test, expect } from "@playwright/test";
import { boot, nav } from "./seed";
test("Revised overview keeps finance invariant across units and renders native reference chain", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await expect(page.locator("#sveza-chain svg")).toBeVisible();
  const revenue = await page
      .locator('[data-testid="kpi-revenue"] .kpi-value')
      .textContent(),
    margin = await page
      .locator('[data-testid="kpi-margin"] .kpi-value')
      .textContent();
  await page.locator("#analytics-unit").selectOption("T");
  await expect(
    page.locator('[data-testid="kpi-revenue"] .kpi-value'),
  ).toHaveText(revenue!);
  await expect(
    page.locator('[data-testid="kpi-margin"] .kpi-value'),
  ).toHaveText(margin!);
  await expect(page.locator(".segment-band")).not.toHaveCount(0);
  await expect(page.locator(".customer-table")).not.toHaveAttribute("open");
  await page
    .locator('[data-action="chart-year"][data-id="volume|2026"]')
    .click();
  await expect(page.locator("#volume-panel")).toContainText("факт 2026");
  await page.locator(".chain-heading").scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".cache/chain8.png" });
  expect(errors).toEqual([]);
});
test("Inventory month matrix, version comparison, multi-plant campaign summary and local plant detail", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await nav(page, "plan");
  await expect(page.locator("main")).toContainText("План продаж и операций");
  await expect(page.locator("#ibp-finance")).toBeVisible();
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  await page.locator("#stock-echelon").selectOption("dc");
  await expect(page.locator("main")).toContainText(
    "Оборачиваемость запасов и неликвиды",
  );
  await page.locator("#stock-level").selectOption("sku");
  await expect(page.locator(".coverage-heatmap")).toContainText("Январь 2027");
  await page.screenshot({ path: ".cache/inventory8.png" });
  await nav(page, "planning");
  await expect(page.locator(".campaign-kpis")).toContainText(
    "Стоимость переналадок",
  );
  await page.locator("#campaign-plant").selectOption("KS");
  await expect(page.locator(".production-stage").first()).toContainText("KS");
  await page.locator(".resource-tree").scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".cache/campaign8.png" });
  await page.locator(".plant-multi summary").click();
  await page.locator('[data-plant="KS"]').check();
  await page.locator(".plant-multi summary").click();
  await page.locator('[data-plant="UR"]').check();
  await expect(page.locator(".resource-tree>details")).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("Approval tracks parameter edits; all-version results use the global selector; fresh versions have no copied orders", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="approve"]').click();
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".versionbar")).toContainText("Утверждена");
  await page.locator('[data-action="edit-config"]').click();
  await page.locator('[name="priceFactor"]').fill("105");
  await page
    .getByRole("button", { name: "Пересчитать версию", exact: true })
    .click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator(".versionbar")).toContainText("не утверждена");
  await expect(page.locator("#edition option")).toHaveCount(1);
  await page.locator('[data-action="plan-tab"][data-id="versions"]').click();
  await page.locator(".version-history>summary").click();
  await expect(page.locator(".version-history")).toContainText(
    "Изменение параметров",
  );
  await expect(page.locator(".version-history")).toContainText(
    "Утверждение IBP",
  );
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator('[name="basis"]').selectOption("fresh");
  await page.locator('[name="name"]').fill("С нуля");
  await page
    .getByRole("button", { name: "Создать и рассчитать", exact: true })
    .click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("#edition option")).toHaveCount(2);
  await expect(page.locator(".version-results tbody tr")).toHaveCount(2);
  await expect(page.locator("#compare-a,#compare-b")).toHaveCount(0);
  await nav(page, "overview");
  await expect(page.getByTestId("kpi-otif")).toContainText("Нет обязательств");
});

test("Table analytical selection is separate from campaign mutation selection, and unit changes preserve registry assortment", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "planning");
  await page.locator(".campaign-registry>summary").click();
  const section = page
      .locator("section")
      .filter({
        has: page.getByRole("heading", { name: /Программа выпуска/ }),
      }),
    table = section.locator("table"),
    toolbar = section.locator(".table-toolbar");
  const count = await table.locator("tbody tr").count();
  const mutation = table.locator("input[data-planning-select]").first();
  await mutation.check();
  await toolbar.getByRole("button", { name: "Сбросить", exact: true }).click();
  await expect(mutation).toBeChecked();
  await table
    .getByRole("checkbox", {
      name: "Выбрать все отфильтрованные строки",
      exact: true,
    })
    .check();
  await expect(toolbar).toContainText("выбрано " + count);
  await table
    .getByRole("checkbox", {
      name: "Выбрать все отфильтрованные строки",
      exact: true,
    })
    .uncheck();
  await page.locator("#analytics-unit").selectOption("T");
  await expect(table.locator("tbody tr")).toHaveCount(count);
  const filter = table.getByLabel("Фильтр: Площадка", { exact: true });
  await filter.click();
  await filter.locator("..").getByRole("checkbox").first().check();
  const visible = table.locator("tbody tr:not([hidden])");
  expect(await visible.count()).toBeLessThan(count);
  await filter.click();
  const download = page.waitForEvent("download");
  await toolbar.getByRole("button", { name: "CSV", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("InPlan_table.csv");
});
