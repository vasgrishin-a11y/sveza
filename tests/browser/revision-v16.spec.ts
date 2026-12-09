import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav, approveAndConfirmOrder } from "./seed";
test("V16 global portfolio filters, selection scroll, manual confirmation and order-to-Gantt persist", async ({
  page,
}) => {
  test.setTimeout(300000);
  await boot(page);
  const id = await approveAndConfirmOrder(page);
  const table = page.locator(".obligations-table").last();
  const row = table.locator("tbody tr").filter({ hasText: id });
  await expect(row).toContainText("Вручную пользователем");
  await expect(row).toContainText("Производство:");
  await page
    .locator('[data-action="portfolio-filter"][data-id="confirmed"]')
    .click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page
    .locator('[data-action="portfolio-filter"][data-id="request"]')
    .click();
  await expect(table.locator(`[data-id="${id}"]`)).toHaveCount(0);
  await page.locator('[data-action="portfolio-filter"][data-id="all"]').click();
  const all = await table.locator("tbody tr").count();
  await page.locator('[data-action="order-quick"][data-id="review"]').click();
  await expect(table.locator("tbody tr")).toHaveCount(all);
  await page.locator('[data-action="order-quick"][data-id="all"]').click();
  const otherId = await page
    .locator(`.order-row:not([data-id="${id}"])`)
    .first()
    .getAttribute("data-id");
  await page.evaluate(() => {
    window.scrollTo(0, 350);
    const list = document.querySelector(".order-list")!;
    list.scrollTop = 180;
  });
  const before = await page.evaluate(() => ({
    top: scrollY,
    left: document.querySelector(".order-list")!.scrollTop,
  }));
  await page
    .locator(`.order-row[data-id="${otherId}"]`)
    .evaluate((el: HTMLElement) => el.click());
  const after = await page.evaluate(() => ({
    top: scrollY,
    left: document.querySelector(".order-list")!.scrollTop,
  }));
  expect(after).toEqual(before);
  await expect(page.locator(`.order-row[data-id="${otherId}"]`)).toHaveClass(
    /active/,
  );
  await page
    .locator(`.order-row[data-id="${id}"]`)
    .evaluate((el: HTMLElement) => el.click());
  await expect(page.locator(`.order-row[data-id="${id}"]`)).toHaveClass(
    /active/,
  );
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze())
      .violations,
  ).toEqual([]);
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(page.locator(".promise-summary")).toBeVisible({
    timeout: 90000,
  });
  await expect(page.locator(".obligations-table").last()).toContainText(
    "Вручную пользователем",
  );
  await page.locator('[data-action="order-gantt"]').click();
  await expect(page.locator(".gantt-scroll")).toBeVisible({ timeout: 90000 });
  await expect(page.locator(".toast.error")).toHaveCount(0);
  await expect(
    page.locator(`.gantt-op.selected[title*="${id}"]`).first(),
  ).toBeVisible({ timeout: 60000 });
  await expect(page.locator(".versionbar")).not.toContainText("Расчёт…", {
    timeout: 90000,
  });
  await nav(page, "orders");
  await expect(page.locator(".promise-summary")).toBeVisible();
  await expect(page.locator(".obligations-table").last()).toContainText(
    "Вручную пользователем",
  );
});
