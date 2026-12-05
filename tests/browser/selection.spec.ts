import { test, expect, type Page } from "@playwright/test";
import { boot, nav, month } from "./seed";
import AxeBuilder from "@axe-core/playwright";
const total = (page: Page) =>
  page
    .locator(".network-route")
    .evaluateAll((rows) =>
      rows.reduce((s, r) => s + Number((r as HTMLElement).dataset.qty), 0),
    );
async function toggleMonth(page: Page, month: string) {
  if (
    !(await page
      .locator(".period-picker")
      .getAttribute("open")
      .then((v) => v !== null))
  )
    await page.locator(".period-picker summary").click();
  await page.locator(`[data-period="${month}"]`).check();
  await page.locator('[data-action="period-close"]').click();
}
test("Multi-period filters drive network lanes, customer economics, products and units together and survive reload", async ({
  page,
}) => {
  await boot(page);
  const jan = await total(page);
  expect(jan).toBeGreaterThan(0);
  await expect(page.locator(".network-map")).toHaveCount(0);
  const customer = await page
    .locator("#customer-economics tbody tr")
    .first()
    .getAttribute("data-customer");
  const janRevenue = Number(
    await page
      .locator(`#customer-economics [data-customer="${customer}"]`)
      .getAttribute("data-revenue"),
  );
  await month(page, "2027-03");
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 60000,
  });
  const mar = await total(page);
  const marRevenue = Number(
    await page
      .locator(`#customer-economics [data-customer="${customer}"]`)
      .getAttribute("data-revenue"),
  );
  await toggleMonth(page, "2027-01");
  expect(Math.abs((await total(page)) - jan - mar)).toBeLessThan(0.01);
  await expect(page.locator(".period-picker summary")).toContainText("Март");
  await expect(page.locator(".period-picker summary")).toContainText("Январь");
  const selectedRevenue = Number(
    await page
      .locator(`#customer-economics [data-customer="${customer}"]`)
      .getAttribute("data-revenue"),
  );
  expect(Math.abs(selectedRevenue - janRevenue - marRevenue)).toBeLessThan(
    0.01,
  );
  await page.locator("#group").selectOption("BIO");
  await page.locator("#analytics-unit").selectOption("T");
  await expect(page.locator("#customer-economics")).toContainText("C091");
  await expect(page.locator("#customer-economics")).not.toContainText("C011");
  const bio = await total(page);
  expect(bio).toBeGreaterThan(0);
  expect(bio).toBeLessThan(jan + mar);
  await page.locator("#plant").selectOption("KS");
  const subset = await total(page);
  expect(subset).toBeGreaterThan(0);
  expect(subset).toBeLessThan(bio);
  expect(
    await page
      .locator(".network-route")
      .evaluateAll((rows) =>
        rows.every((r) => r.getAttribute("data-route")?.startsWith("KS|")),
      ),
  ).toBe(true);
  await page.locator(".period-picker summary").click();
  await page.locator('[data-action="period-all"]').click();
  await page.locator('[data-action="period-close"]').click();
  await expect(page.locator(".period-picker summary")).toContainText(
    "Весь 2027 год",
  );
  const year = await total(page);
  expect(year).toBeGreaterThan(subset);
  await page.reload();
  await expect(page.locator(".period-picker summary")).toContainText(
    "Весь 2027 год",
    { timeout: 60000 },
  );
  expect(Math.abs((await total(page)) - year)).toBeLessThan(0.01);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.locator(".legacy-network>summary").click();
  await page.locator(".network-lane-heading").scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".cache/schematic-network.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("Gantt enforces one factory and one month for global filters, links and navigation", async ({
  page,
}) => {
  await boot(page);
  await page.locator(".period-picker summary").click();
  await page.locator('[data-action="period-all"]').click();
  await page.locator('[data-action="period-close"]').click();
  await nav(page, "gantt");
  await expect(page.locator(".gantt-op").first()).toBeVisible({
    timeout: 60000,
  });
  await expect(page.locator("#plant")).toHaveValue("KS");
  await expect(page.locator('#plant option[value="ALL"]')).toHaveCount(0);
  await expect(page.locator(".period-picker")).toHaveCount(0);
  expect(
    await page
      .locator(".gantt-op")
      .evaluateAll(
        (rows) =>
          rows.length > 0 &&
          rows.every(
            (r) =>
              r.getAttribute("data-op-plant") === "KS" &&
              r.getAttribute("data-start")?.startsWith("2027-01") &&
              r.getAttribute("data-end")?.startsWith("2027-01"),
          ),
      ),
  ).toBe(true);
  await page.locator("#plant").selectOption("UR");
  expect(
    await page
      .locator(".gantt-op")
      .evaluateAll(
        (rows) =>
          rows.length > 0 &&
          rows.every((r) => r.getAttribute("data-op-plant") === "UR"),
      ),
  ).toBe(true);
  await page.locator("#gantt-start").fill("2027-01-31");
  await page.locator('[data-action="gantt-next"]').click();
  await expect(page.locator("#gantt-start")).toHaveValue("2027-01-31");
  expect(
    await page
      .locator(".gantt-day")
      .evaluateAll((rows) =>
        rows.every((r) => r.getAttribute("data-id")?.startsWith("2027-01")),
      ),
  ).toBe(true);
  await page.locator("#month").selectOption("2027-02");
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 60000,
  });
  await expect(page.locator("#gantt-start")).toHaveValue("2027-02-01");
  expect(
    await page
      .locator(".gantt-op")
      .evaluateAll((rows) =>
        rows.every(
          (r) =>
            r.getAttribute("data-start")?.startsWith("2027-02") &&
            r.getAttribute("data-end")?.startsWith("2027-02") &&
            r.getAttribute("data-op-plant") === "UR",
        ),
      ),
  ).toBe(true);
});
