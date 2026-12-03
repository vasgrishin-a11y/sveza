import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("Executive context, separated units, monthly drilldown, chart expansion and filtered economics", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  const failedAssets: string[] = [];
  page.on("response", (r) => {
    if (r.status() >= 400) failedAssets.push(r.url());
  });
  await page.goto("./");
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 60000,
  });
  await expect(page.getByTestId("kpi-otif")).toContainText("Нет обязательств");
  await expect(page.locator(".executive-context")).toContainText(
    "Предыдущий месяц",
  );
  const cubic = await page.getByTestId("kpi-shipments").innerText();
  await page
    .getByRole("button", { name: "Биопродукты · т", exact: true })
    .click();
  await expect(page.getByTestId("kpi-shipments")).not.toHaveText(cubic);
  await expect(
    page.getByTestId("kpi-shipments").locator(".kpi-value small"),
  ).toHaveText("т");
  await page.locator("#volume-panel button.expand-chart").click();
  await expect(page.locator("#volume-panel")).toHaveClass(/chart-expanded/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#volume-panel")).not.toHaveClass(/chart-expanded/);
  await page
    .locator('#volume-panel .month-axis button[data-id="2027-01"]')
    .click();
  await expect(page.locator("#month")).toHaveValue("2027-01");
  await expect(page.getByTestId("kpi-shipments")).toContainText(
    "Нет базы сравнения",
  );
  await page.locator("#month").selectOption("2027-04");
  await page.locator("#group").selectOption("BIO");
  await expect(
    page.getByRole("button", { name: "Биопродукты · т", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("kpi-revenue").click();
  await expect(page.locator("h1")).toHaveText("Экономика и спрос");
  await expect(page.locator("#mix-panel")).toContainText("Биопродукты");
  await expect(page.locator("#demand-panel")).toContainText("2027 · т");
  expect(failures).toEqual([]);
  expect(failedAssets).toEqual([]);
});

test("Live demo: atomic confirmation → forecast OTIF → order → daily resource hours → persisted overview", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.getByTestId("kpi-otif")).toBeVisible({ timeout: 60000 });
  await page.locator('[data-action="demo-portfolio"]').click();
  await expect(page.getByRole("dialog")).toContainText("реальные резервы");
  await page.locator('[data-action="demo-portfolio-confirm"]').click();
  await expect(page.locator('[data-action="demo-portfolio"]')).toBeDisabled({
    timeout: 60000,
  });
  await expect(page.getByTestId("kpi-otif")).toContainText("57,1");
  await expect(page.getByTestId("kpi-otif")).toContainText("4 из 7");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "test-results/07-executive-demo.png",
    fullPage: true,
  });
  await page.getByTestId("kpi-otif").click();
  await expect(page.locator("h1")).toContainText("Клиентский сервис");
  await expect(page.locator(".service-kpis")).toContainText("7");
  await expect(page.locator("tbody tr")).toHaveCount(7);
  await page.locator('[data-action="open-order"][data-id="DEMO-201"]').click();
  await expect(page.locator(".promise-summary")).toContainText("19 апр");
  await page
    .locator('[data-action="navigate"][data-id="plan"]')
    .first()
    .click();
  await page.locator('[data-action="plan-tab"][data-id="loads"]').click();
  await expect(page.locator(".capacity-summary")).toBeVisible();
  await expect(page.locator(".daily-work button").first()).toBeVisible();
  await page.screenshot({
    path: "test-results/08-capacity-demo.png",
    fullPage: true,
  });
  await page.locator(".daily-work button").first().click();
  await expect(page.locator(".gantt-op").first()).toBeVisible();
  await page
    .locator('[data-action="navigate"][data-id="overview"]')
    .first()
    .click();
  await page.reload();
  await expect(page.getByTestId("kpi-otif")).toContainText("57,1", {
    timeout: 60000,
  });
  await page.locator("#scenario").selectOption("TM_RESTART");
  await expect(page.locator(".calculating")).toHaveCount(0, { timeout: 60000 });
  await page.locator("#scenario").selectOption("BASE");
  await expect(page.getByTestId("kpi-otif")).toContainText("57,1", {
    timeout: 60000,
  });
});

test("Overview and analytics reflow on phone and desktop; no external font dependencies", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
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
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 60000,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/09-executive-mobile.png",
    fullPage: true,
  });
  await page.getByTestId("kpi-margin").click();
  await expect(page.locator("h1")).toHaveText("Экономика и спрос");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page
    .locator('[data-action="navigate"][data-id="overview"]')
    .first()
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(external).toEqual([]);
});

test("Executive overview: keyboard access and automated WCAG A/AA scan", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 60000,
  });
  await page.keyboard.press("Tab");
  await expect(page.locator(".skip-link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  for (const screen of ["overview", "economics", "service"]) {
    if (screen !== "overview")
      await page
        .locator(`[data-action="navigate"][data-id="${screen}"]`)
        .first()
        .click();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(
      results.violations.map((v) => ({
        screen,
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      })),
    ).toEqual([]);
  }
});
