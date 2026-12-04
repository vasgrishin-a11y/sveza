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
  if (id === "compare") {
    await nav(page, "plan");
    await page.locator('[data-action="plan-tab"][data-id="versions"]').click();
    return;
  }

  await page
    .locator(`.sidebar button[data-action="navigate"][data-id="${id}"]`)
    .click();
}
