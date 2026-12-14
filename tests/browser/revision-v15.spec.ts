import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav } from "./seed";

test("V15 DC budget, heatmap colours, campaign colour modes and KPI order", async ({
  page,
}) => {
  test.setTimeout(240000);
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  await page.locator("#stock-echelon").selectOption("dc");
  const chart = page.locator(".turnover-comparison");
  await expect(chart).toContainText("БП РЦ");
  // Both the plan and budget must have a nonempty SVG curve for the selected DC echelon.
  await expect(chart.locator('[data-series="1"] circle')).toHaveCount(12);
  await page.locator("#turnover-year").selectOption("2026");
  await expect(chart).toContainText("Демо-факт 2026");
  await expect(chart.locator('[data-series="1"] circle')).toHaveCount(12);
  const heat = page.locator(".coverage-heatmap");
  const cells = await heat.locator(".heat-cell").evaluateAll((els) =>
    els.map((el) => ({
      text: el.textContent!,
      classes: el.className,
      bg: getComputedStyle(el).backgroundColor,
    })),
  );
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) {
    if (cell.text === "Нет расхода") continue;
    const v = Number(cell.text.replace(",", ".").replace(/\s/g, ""));
    if (cell.classes.includes("low")) {
      expect(v).toBeLessThanOrEqual(3);
      expect(cell.bg).toBe("rgb(254, 226, 226)");
    }
    if (cell.classes.includes("normal")) {
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(12);
      expect(cell.bg).toBe("rgb(220, 252, 231)");
    }
    if (cell.classes.includes("high")) {
      expect(v).toBeGreaterThanOrEqual(12);
      expect(cell.bg).toBe("rgb(254, 243, 199)");
    }
  }
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  const panel = page.locator(".sequence-panel").first();
  const kpi = await panel.locator(".sequence-kpis").boundingBox(),
    machine = await panel.locator(".campaign-machine").boundingBox();
  expect(kpi!.y).toBeLessThan(machine!.y);
  for (const mode of ["recipe", "product"]) {
    await page.locator("#campaign-color").selectOption(mode);
    await expect(page.locator(".sequence-block.chain-dimmed")).toHaveCount(0);
    const colors = await page
      .locator(".sequence-block")
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).background));
    expect(new Set(colors).size).toBeGreaterThan(2);
  }
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze())
      .violations,
  ).toEqual([]);
});

test("V15 approval surfaces five decisions and compact manual check displays requested dates and quota", async ({
  page,
}) => {
  test.setTimeout(240000);
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="approve"]').click();
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  await expect(page.locator(".versionbar")).toContainText("Утверждена");
  await nav(page, "orders");
  await page.locator('[data-action="order-quick"][data-id="review"]').click();
  await expect(page.locator(".order-row")).toHaveCount(5);
  await page.locator(".order-row").first().click();
  await expect(page.locator(".order-review-banner")).toContainText("МД");
  await expect(page.locator(".order-progress li")).toHaveCount(3);
  await expect(page.locator(".order-quota-check .table-toolbar")).toHaveCount(
    0,
  );
  await expect(page.locator(".order-quota-table")).toContainText(
    "Свободно сейчас",
  );
  await expect(page.locator(".order-check-summary")).toContainText(
    "Запрошено клиентом",
  );
  await expect(page.locator(".obligations-table").first()).toContainText(
    "Запрошенная дата клиента",
  );
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze())
      .violations,
  ).toEqual([]);
  // A feasible manual order still goes through check -> preview -> explicit confirmation.
  await page.locator('[data-action="order-quick"][data-id="all"]').click();
  await page.locator('.order-row[data-id="ЗК-01-0028"]').click();
  const requested = await page
    .locator('#order-form [name="requested"]')
    .inputValue();
  await page.locator('#order-form [name="qty"]').fill("5");
  await page.locator('[data-action="check-order"]').click();
  await expect(page.locator('[data-action="confirm-order"]')).toBeEnabled({
    timeout: 60000,
  });
  await expect(page.locator(".offer-table")).toContainText(
    "Запрошенная дата клиента",
  );
  await expect(page.locator(".order-progress li").nth(2)).toHaveAttribute(
    "aria-current",
    "step",
  );
  await page.locator('[data-action="confirm-order"]').click();
  await expect(page.locator(".promise-summary")).toBeVisible();
  await expect(page.locator('#order-form [name="requested"]')).toHaveValue(
    requested,
  );
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(page.locator(".promise-summary")).toBeVisible({
    timeout: 90000,
  });
  await expect(page.locator('#order-form [name="requested"]')).toHaveValue(
    requested,
  );
});
