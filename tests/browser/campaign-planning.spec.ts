import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav } from "./seed";

test("Campaign planning registries, shared filters, BOM provenance and linked Gantt", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  await nav(page, "planning");
  if ((await page.locator(".campaign-registry").getAttribute("open")) === null)
    await page.locator(".campaign-registry>summary").click();
  await expect(
    page.getByRole("heading", { name: "Планирование кампаний", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".planning-kpis")).toContainText("Не сформировано");
  await expect(page.locator(".planning-flow button")).toHaveCount(4);
  await page.locator("#plant").selectOption("KS");
  if ((await page.locator(".campaign-registry").getAttribute("open")) === null)
    await page.locator(".campaign-registry>summary").click();
  const registry = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /Программа выпуска/ }) });
  await expect(registry.locator("tbody")).toContainText("ПК-2027-01-KS-FK");
  await page.locator('.planning-flow [data-id="finish"]').click();
  if ((await page.locator(".campaign-registry").getAttribute("open")) === null)
    await page.locator(".campaign-registry>summary").click();
  await expect(
    page.getByRole("heading", { name: "Реестр этапа · Отделка" }),
  ).toBeVisible();
  await registry.locator('[data-action="planning-card"]').first().click();
  await expect(page.getByRole("dialog")).toContainText(
    "Количественные связи обеспечения",
  );
  await expect(page.getByRole("dialog")).toContainText("Распределение выпуска");
  await expect(
    page.getByRole("dialog").locator(".planning-flow-table tbody tr").first(),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-gantt"]')
    .click();
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible();
  await page.locator(".gantt-op.selected").first().click();
  await expect(page.getByRole("dialog")).toContainText("Плановая кампания");
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-card"]')
    .click();
  await expect(page.getByRole("dialog")).toContainText("Карточка кампании");
  await page.keyboard.press("Escape");
  await nav(page, "planning");
  if ((await page.locator(".campaign-registry").getAttribute("open")) === null)
    await page.locator(".campaign-registry>summary").click();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(results.violations).toEqual([]);
  expect(errors).toEqual([]);
  await page.screenshot({
    path: ".cache/campaign-planning.png",
    fullPage: false,
  });
});

test("Split preview cancel/apply is atomic, persists and proposal does not silently move IBP", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "planning");
  if ((await page.locator(".campaign-registry").getAttribute("open")) === null)
    await page.locator(".campaign-registry>summary").click();
  await page.locator("#plant").selectOption("KS");
  if ((await page.locator(".campaign-registry").getAttribute("open")) === null)
    await page.locator(".campaign-registry>summary").click();
  const registry = () =>
    page.locator("section").filter({
      has: page.getByRole("heading", { name: /Программа выпуска/ }),
    });
  const before = await registry().locator("tbody tr").count();
  const metrics = await page.locator(".planning-kpis").innerText();
  const id = await registry()
    .locator('[data-action="planning-card"]')
    .first()
    .getAttribute("data-id");
  await registry().locator('[data-action="planning-card"]').first().click();
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-split"]')
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Предпросмотр изменения кампаний",
    { timeout: 60000 },
  );
  await expect(page.getByRole("dialog")).toContainText(
    "Исходные обещания неизменны",
  );
  await page
    .getByRole("dialog")
    .locator('[data-action="close-modal"]')
    .last()
    .click();
  await expect(registry().locator("tbody tr")).toHaveCount(before);
  expect(await page.locator(".planning-kpis").innerText()).toEqual(metrics);
  await registry()
    .locator(`[data-action="planning-card"][data-id="${id}"]`)
    .click();
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-split"]')
    .click();
  await expect(
    page.getByRole("dialog").locator('[data-action="planning-apply"]'),
  ).toBeVisible({ timeout: 60000 });
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-apply"]')
    .click();
  await expect(registry().locator("tbody tr")).toHaveCount(before + 1);
  await page.reload();
  await expect(registry().locator("tbody tr")).toHaveCount(before + 1, {
    timeout: 60000,
  });
  await registry()
    .locator(`[data-action="planning-card"][data-id="${id}"]`)
    .click();
  await page
    .getByRole("dialog")
    .getByText("Предложить перенос для согласования IBP", { exact: true })
    .click();
  await page.getByRole("dialog").locator('[name="toMonth"]').fill("2027-02");
  await page
    .getByRole("dialog")
    .locator('[name="reason"]')
    .fill("Проверить доступность следующего месяца");
  await page
    .getByRole("dialog")
    .locator('#planning-proposal-form button[type="submit"]')
    .click();
  await expect(
    page.getByRole("dialog").locator('[data-action="planning-apply"]'),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("dialog")
    .locator('[data-action="planning-apply"]')
    .click();
  await expect(page.locator("main")).toContainText(
    "Проверить доступность следующего месяца",
  );
  await expect(page.locator("#month")).toHaveValue("2027-01");
  await expect(registry().locator("tbody tr")).toHaveCount(before + 1);
});
