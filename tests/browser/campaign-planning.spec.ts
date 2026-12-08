import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav } from "./seed";
test("Formation registry is single-plant without legacy controls; campaign → finite Gantt → quantitative card", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await nav(page, "planning");
  await expect(page.locator(".campaign-kpis")).toContainText("Не сформировано");
  await expect(
    page.locator(
      '.planning-kpis,.planning-flow,[data-action="planning-form"],[data-action="planning-schedule"]',
    ),
  ).toHaveCount(0);
  await page.locator("#campaign-plant").selectOption("KS");
  await expect(page.locator(".campaign-registry")).toContainText("Кострома");
  expect(
    await page.locator(".campaign-registry tbody tr").count(),
  ).toBeGreaterThan(0);
  await page
    .locator('.campaign-registry [data-action="planning-card"]')
    .first()
    .click();
  await expect(page.getByRole("dialog")).toContainText("Распределение выпуска");
  await page.locator('[data-action="planning-gantt"]').click();
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible({
    timeout: 60000,
  });
  await page.locator(".gantt-op.selected").first().click();
  await expect(page.getByRole("dialog")).toContainText(
    /Производственная (кампания|операция)/,
  );
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-card"]')
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Количественные связи обеспечения",
  );
  expect(
    await page
      .getByRole("dialog")
      .locator(".planning-flow-table tbody tr")
      .count(),
  ).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await nav(page, "planning");
  // Both colour modes and selected/dimmed campaigns must retain readable text.
  for (const mode of ["recipe", "product"]) {
    await page.locator("#campaign-color").selectOption(mode);
    await expect(page.locator(".sequence-block.chain-dimmed")).toHaveCount(0);
    const legendPanel = page
      .locator(".sequence-panel")
      .filter({ has: page.locator("[data-sequence-legend]:nth-of-type(3)") })
      .first();
    await legendPanel.locator("[data-sequence-legend]").first().click();
    const muted = page.locator(
      ".sequence-block.chain-dimmed,.sequence-block.legend-dimmed",
    );
    expect(await muted.count()).toBeGreaterThan(0);
    expect(
      await muted.evaluateAll((els) =>
        els.every((el) => getComputedStyle(el).opacity === "1"),
      ),
    ).toBe(true);
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(result.violations).toEqual([]);
  }
  expect(errors).toEqual([]);
});
test("Campaign split preview cancel/apply is atomic, persists, and an IBP proposal never silently moves production", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  const registry = () => page.locator(".campaign-registry");
  const before = await registry().locator("tbody tr").count(),
    metrics = await page.locator(".campaign-kpis").innerText(),
    id = await registry()
      .locator('[data-action="planning-card"]')
      .first()
      .getAttribute("data-id");
  const open = () =>
    registry()
      .locator(`[data-action="planning-card"][data-id="${id}"]`)
      .click();
  await open();
  await page.locator('[data-action="planning-split"]').click();
  await expect(page.locator('[data-action="planning-apply"]')).toBeVisible({
    timeout: 60000,
  });
  await expect(page.getByRole("dialog")).toContainText(
    "Исходные обещания неизменны",
  );
  await page.keyboard.press("Escape");
  await expect(registry().locator("tbody tr")).toHaveCount(before);
  expect(await page.locator(".campaign-kpis").innerText()).toEqual(metrics);
  await open();
  await page.locator('[data-action="planning-split"]').click();
  await expect(page.locator('[data-action="planning-apply"]')).toBeVisible({
    timeout: 60000,
  });
  await page.locator('[data-action="planning-apply"]').click();
  await expect(registry().locator("tbody tr")).toHaveCount(before + 1);
  await page.waitForFunction(
    () => document.documentElement.dataset.saving === "false",
  );
  await page.reload();
  await expect(registry().locator("tbody tr")).toHaveCount(before + 1, {
    timeout: 60000,
  });
  await open();
  await page
    .getByRole("dialog")
    .getByText("Предложить перенос для согласования IBP", { exact: true })
    .click();
  await page.locator('[name="toMonth"]').fill("2027-02");
  await page
    .locator('[name="reason"]')
    .fill("Проверить доступность следующего месяца");
  await page.locator('#planning-proposal-form button[type="submit"]').click();
  await expect(page.locator('[data-action="planning-apply"]')).toBeVisible({
    timeout: 60000,
  });
  await page.locator('[data-action="planning-apply"]').click();
  await expect(page.locator("main")).toContainText(
    "Проверить доступность следующего месяца",
  );
  await expect(page.locator("#month")).toHaveValue("2027-01");
  await expect(registry().locator("tbody tr")).toHaveCount(before + 1);
});
