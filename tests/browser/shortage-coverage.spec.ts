import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav } from "./seed";

test("autopick scope is accessible, persists and runs all requests without row selection in the current version", async ({
  page,
}) => {
  test.setTimeout(180000);
  await boot(page);
  // Fixture: startup requests already fit the plan. Add an unconfirmed order
  // matching actual deficient demand; do not fabricate additional model supply.
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("sveza-planning-v9");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("versions", "readwrite");
      const request = tx.objectStore("versions").openCursor();
      request.onsuccess = () => {
        const cursor = request.result!;
        const w = cursor.value as import("../../src/model/types").Workspace;
        const row = w.plan!.demand.find(
          (r) => r.month === "2027-01" && r.requested - r.covered > 30,
        )!;
        w.orders.push({
          ...w.orders[0],
          id: "SCOPE-REQUEST",
          status: "REQUEST",
          lines: [],
          requested: row.month + "-20",
          customer: row.customer,
          segment: row.segment,
          item: row.item,
          qty: row.covered + 25,
        });
        cursor.update(w);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 60000,
  });
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="shortage"]').click();
  const scope = page.getByLabel("Область автоподбора"),
    run = page.locator('[data-action="shortage-auto"]');
  await expect(scope).toHaveValue("selection");
  await expect(run).toBeDisabled();
  const editions = await page.locator("#edition option").count();
  await scope.selectOption("unconfirmed");
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(scope).toHaveValue("unconfirmed", { timeout: 60000 });
  await expect(run).toBeEnabled();
  await expect(page.locator("input[data-shortage-row]:checked")).toHaveCount(0);
  await page.locator("#shortage-target").fill("100");
  expect(
    (
      await new AxeBuilder({ page })
        .include(".action-row")
        .withTags(["wcag2a", "wcag2aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await run.click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator("main")).toContainText("Результаты решений");
  await expect(page.locator(".toast.error")).toHaveCount(0);
  await expect(page.locator("#edition option")).toHaveCount(editions);
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(scope).toHaveValue("unconfirmed", { timeout: 60000 });
  await scope.selectOption("selection");
  await expect(run).toBeDisabled();
  await page.locator("input[data-shortage-row]").first().check();
  await expect(run).toBeEnabled();
  await scope.selectOption("unconfirmed");
  await scope.selectOption("selection");
  await expect(page.locator("input[data-shortage-row]:checked")).toHaveCount(1);
});

test("unapproved versions show calculated coverage against one active portfolio; approval does not change the metric", async ({
  page,
}) => {
  test.setTimeout(180000);
  await boot(page);
  await nav(page, "compare");
  const headers = await page
    .locator(".version-results thead th")
    .allTextContents();
  const coverageColumn =
    headers.findIndex((text) => text.startsWith("Покрытие заказов")) + 1;
  const statusColumn =
    headers.findIndex((text) => text.startsWith("Статус")) + 1;
  expect(coverageColumn).toBeGreaterThan(0);
  const cells = page.locator(
    `.version-results tbody tr td:nth-child(${coverageColumn})`,
  );
  await expect(cells.first()).toContainText(
    "расчётное покрытие / размещённые заказы",
  );
  await expect(cells.first()).not.toContainText("Нет заказов");
  await expect(
    page
      .locator(`.version-results tbody tr td:nth-child(${statusColumn})`)
      .first(),
  ).toHaveText("Рассчитана");
  const firstMetric = await cells.first().textContent();
  expect(firstMetric).toMatch(/\d[\s\S]*%/);
  // Create a second version, then add requests only to its registry.
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator('#config-form [name="name"]').fill("Проверка покрытия");
  await page.locator('#config-form button[type="submit"]').click();
  await expect(page.locator("#edition option")).toHaveCount(2, {
    timeout: 60000,
  });
  await nav(page, "orders");
  await page.locator('[data-action="refresh-portfolio"]').click();
  await nav(page, "compare");
  await expect(cells).toHaveCount(2);
  const denominators = await cells
    .locator("small")
    .evaluateAll((nodes) => nodes.map((el) => el.textContent!.split(" / ")[1]));
  expect(denominators[0]).toEqual(denominators[1]);
  const before = await cells.allTextContents();
  await page.locator('[data-action="approve"]').click();
  await expect(page.getByRole("dialog")).toContainText(
    "не подтверждает заявки",
  );
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  await expect(cells).toHaveCount(2);
  expect(await cells.allTextContents()).toEqual(before);
  await page.locator("#analytics-unit").selectOption("T");
  await expect(cells.first()).toContainText(" т · расчётное покрытие");
  await expect(page.locator(".toast.error")).toHaveCount(0);
});
