import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav, month, approveAndConfirmOrder } from "./seed";
test("Fixed Business Plan, prepopulated January, interactive charts and merged finance", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await expect(page.locator("#month")).toHaveValue("2027-01");
  await expect(page.locator(".executive-context")).toContainText(
    "Бизнес-план 2027",
  );
  await expect(page.getByTestId("kpi-otif")).toContainText("из");
  await expect(page.locator('[data-action="demo-portfolio"]')).toHaveCount(0);
  await expect(page.locator(".guided-flow")).toHaveCount(0);
  await expect(page.locator("#cost-panel")).toContainText("Электроэнергия");
  await expect(page.locator("#demand-panel")).toBeVisible();
  await page.locator("#volume-panel .legend-toggle").first().click();
  await expect(page.locator('#volume-panel [data-series="0"]')).toBeHidden();
  await page.locator("#volume-panel .legend-toggle").first().click();
  await expect(page.locator('#volume-panel [data-series="0"]')).toBeVisible();
  await page.locator("#volume-panel .expand-chart").click();
  await expect(page.locator("#volume-panel")).toHaveClass(/chart-expanded/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#volume-panel")).not.toHaveClass(/chart-expanded/);
  await month(page, "2027-12");
  await expect(page.locator("#month")).toHaveValue("2027-12");
  await month(page, "2027-01");
  await page.locator("#analytics-unit").selectOption("T");
  await expect(
    page.getByTestId("kpi-shipments").locator(".kpi-value small"),
  ).toHaveText("т");
  await page.locator("#analytics-unit").selectOption("M3");
  await page.locator(".legacy-network>summary").click();
  await page.locator('.map-point[data-id="W_MO"]').click();
  await expect(page.getByRole("dialog")).toContainText("Входящий поток");
  await page.keyboard.press("Escape");
  await page.locator('.cost-bars button[data-id="electricity"]').click();
  await expect(page.getByRole("dialog")).toContainText("18%");
  expect(errors).toEqual([]);
});
test("IBP product detail, material cover heatmap, physical resource loads and actionable deficits", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await expect(page.locator("#edition")).toHaveValue("CASE-BASE");
  await page.locator("#granularity").selectOption("plant-sku");
  await expect(page.locator("main")).toContainText("Входной спрос сети");
  await page.locator('[data-action="plan-product"]').first().click();
  await expect(page.getByRole("dialog")).toContainText("Детализация баланса");
  await page.keyboard.press("Escape");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  await expect(page.locator(".coverage-heatmap")).toBeVisible();
  // Network stock now sums plant + DC buffers, and need not contain a green cell.
  await page.locator("#stock-echelon").selectOption("dc");
  await expect(page.locator(".heat-cell.normal").first()).toBeVisible();
  await page.locator("#stock-echelon").selectOption("all");
  await page.locator('[data-action="plan-tab"][data-id="loads"]').click();
  await expect(page.locator("main")).toContainText("Вклад");
  await expect(page.locator("main")).toContainText("Не размещено");
  await page.locator('[data-action="plan-tab"][data-id="shortage"]').click();
  expect(await page.locator("tbody tr").count()).toBeGreaterThan(0);
  await expect(page.locator("tbody")).toContainText("мощность логистики");
  await expect(page.locator("tbody")).not.toContainText("MN/PLY");
});
test("Service → immutable order promise → single-plant campaign Gantt and multi-order selection", async ({
  page,
}) => {
  await boot(page);
  const confirmedId = await approveAndConfirmOrder(page);
  await nav(page, "service");
  await expect(page.locator(".service-kpis")).toContainText("OTIF · портфель");
  await expect(
    page.locator(".obligations-table").last().locator("tbody tr").first(),
  ).toBeVisible();
  await page.locator(`.order-row[data-id="${confirmedId}"]`).click();
  await expect(page.locator(".promise-summary")).toBeVisible();
  const original = await page.locator(".order-card").innerText();
  expect(original).toContain("Исходное обещание");
  await page.locator('[data-action="order-gantt"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible();
  await expect(page.locator(".gantt-label").nth(1)).toContainText("Кострома");
  await page.locator("#gantt-days").selectOption("31");
  await page.locator(".gantt-op.selected").first().click();
  await expect(page.getByRole("dialog")).toContainText(
    /Производственная (кампания|операция)/,
  );
  await page.keyboard.press("Escape");
  const acceptedSlots = await page
    .locator(".gantt-op.selected")
    .evaluateAll((els) =>
      els.map((el) => ({
        id: el.getAttribute("data-id"),
        start: el.getAttribute("data-start"),
        end: el.getAttribute("data-end"),
      })),
    );
  await page.locator('[data-action="gantt-clear"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator(".gantt-op.mint").first()).toBeVisible();
  for (const slot of acceptedSlots) {
    const op = page.locator(`.gantt-op[data-id="${slot.id}"]`);
    await expect(op).toHaveAttribute("data-start", slot.start!);
    await expect(op).toHaveAttribute("data-end", slot.end!);
  }
});
test("Unified creation, global version filter, scenario isolation, comparison and deletion", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "plan");
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator('[name="name"]').fill("Цены +5%");
  await page.locator('.add-rule[data-section="sales"]').click();
  await page.locator('[name$=".v.price"]').fill("105");
  await page.locator('button[type="submit"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("#edition option")).toHaveCount(2);
  await expect(page.locator(".versionbar")).toContainText("Цены +5%");
  await page.locator('[data-action="approve"]').click();
  await expect(page.getByRole("dialog")).toContainText("Исходные обещания");
  await expect(page.getByRole("dialog")).toContainText("м³");
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  await expect(page.locator(".versionbar")).toContainText("Утверждена");
  await nav(page, "compare");
  await expect(page.locator("#compare-a,#compare-b")).toHaveCount(0);
  await expect(page.locator(".version-results tbody tr")).toHaveCount(2);
  await expect(page.locator(".version-results")).toContainText("Цены +5%");
  await expect(page.locator("main")).toContainText("Версии плана");
  await nav(page, "plan");
  {
    const id = await page.locator("#edition").inputValue();
    await page.locator('.heading-actions [data-action="config"]').click();
    await page
      .locator(`[data-action="manage-delete"][data-id="${id}"]`)
      .click();
    await page.locator('[data-action="delete-case-confirm"]').click();
  }
  await expect(page.locator("#edition option")).toHaveCount(1);
  await expect(page.locator(".versionbar")).toContainText("Базовая");
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator('[name="name"]').fill("База пересмотра");
  await page.locator('button[type="submit"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("#edition option")).toHaveCount(2);
  await page.locator('[data-action="plan-tab"][data-id="versions"]').click();
  {
    const id = await page.locator("#edition").inputValue();
    await page.locator('.heading-actions [data-action="config"]').click();
    await page
      .locator(`[data-action="manage-delete"][data-id="${id}"]`)
      .click();
    await page.locator('[data-action="delete-case-confirm"]').click();
  }
  await expect(page.locator("#edition option")).toHaveCount(1);
});
test("Keyboard navigation and WCAG A/AA in overview, IBP, service and comparison", async ({
  page,
}) => {
  await boot(page);
  await page.keyboard.press("Tab");
  await expect(page.locator(".skip-link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  for (const screen of ["overview", "plan", "service", "compare"]) {
    if (screen !== "overview") await nav(page, screen);
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(
      result.violations.map((v) => ({
        screen,
        id: v.id,
        nodes: v.nodes.map((n) => n.target),
      })),
    ).toEqual([]);
  }
});
test("Responsive offline dashboard, persistent sidebar collapse and top navigation", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (
      !r.url().startsWith("http://localhost:") &&
      !r.url().startsWith("http://127.0.0.1:") &&
      !r.url().startsWith("data:")
    )
      external.push(r.url());
  });
  await boot(page);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('[data-action="nav-collapse"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-nav", "collapsed");
  await page.reload();
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 90000,
  });
  await expect(page.locator("body")).toHaveAttribute("data-nav", "collapsed");
  await page.locator('[data-action="nav-position"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-nav", "top");
  expect(external).toEqual([]);
});
