import { expect, type Page } from "@playwright/test";
let seed: Record<string, string> | undefined;
export async function boot(page: Page) {
  if (seed)
    await page.addInitScript((state) => {
      for (const [k, v] of Object.entries(state))
        if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    }, seed);
  await page.goto("./");
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 90000,
  });
  if (!seed)
    seed = await page.evaluate(() =>
      Object.fromEntries(
        Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)!]),
      ),
    );
}
export async function nav(page: Page, id: string) {
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  if (id === "service") id = "orders";
  if (id === "compare") {
    await nav(page, "plan");
    await page.locator('[data-action="plan-tab"][data-id="versions"]').click();
    return;
  }

  await page
    .locator(`.sidebar button[data-action="navigate"][data-id="${id}"]`)
    .click();
}
export async function month(page: Page, value: string) {
  if (await page.locator(".period-picker").count())
    await page.locator(".period-picker summary").click();
  await page.locator("#month").selectOption(value);
  if (await page.locator('[data-action="period-close"]').isVisible())
    await page.locator('[data-action="period-close"]').click();
}

/** V14 keeps initial orders as requests. Commitment-focused tests must create a real promise via the UI. */
export async function approveAndConfirmOrder(page: Page) {
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="plan"]').click();
  await page.locator('[data-action="approve"]').click();
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".versionbar")).toContainText("Утверждена", {
    timeout: 180000,
  });
  await nav(page, "orders");
  const id = "ЗК-01-0028";
  await page.locator(`.order-row[data-id="${id}"]`).click();
  // Preserve the full demo volume so the accepted order includes real production, not only opening stock.
  await page.locator('#order-form [name="qty"]').fill("132.2811");
  await page.locator('[data-action="check-order"]').click();
  await expect(page.locator('[data-action="confirm-order"]')).toBeEnabled({
    timeout: 60000,
  });
  await page.locator('[data-action="confirm-order"]').click();
  await expect(page.locator(".promise-summary")).toBeVisible();
  return id;
}
