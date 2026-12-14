import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot, nav, approveAndConfirmOrder } from "./seed";
import type { Workspace } from "../../src/model/types";
import { orderOperationSelection } from "../../src/model/order-gantt";

async function versions(page: Page): Promise<Workspace[]> {
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("sveza-planning-v9");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return new Promise<Workspace[]>((resolve, reject) => {
      const tx = db.transaction("versions");
      const request = tx.objectStore("versions").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      tx.onerror = () => reject(tx.error);
    });
  });
}

test("manual confirmation highlights every operation through both Gantt entry points; fresh and copied versions retain the baseline registry", async ({
  page,
}) => {
  test.setTimeout(240000);
  await boot(page);
  const id = await approveAndConfirmOrder(page);
  const base = (await versions(page))[0];
  const selected = orderOperationSelection(base, [id]);
  expect(selected.size).toBeGreaterThan(0);
  await page.locator('[data-action="order-gantt"]').click();
  await expect(page.locator("#gantt-days")).toHaveValue("31");
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible();
  const fragments = page.locator('[data-action="gantt-chain-scope"]');
  const scopes = await fragments.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-id")!),
  );
  expect(scopes.length).toBeGreaterThan(0);
  for (const scope of scopes) {
    await page
      .locator(`[data-action="gantt-chain-scope"][data-id="${scope}"]`)
      .click();
    const [plant, month] = scope.split("|");
    const end = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 1)
      .toISOString()
      .slice(0, 10);
    const expected = base.operations
      .filter(
        (op) =>
          selected.has(op.id) &&
          op.plant === plant &&
          op.start < end &&
          op.end > month + "-01T00:00",
      )
      .map((op) => op.id)
      .sort();
    const drawn = await page
      .locator(".gantt-op.selected")
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-id")!).sort(),
      );
    expect(drawn).toEqual(expected);
    await expect(page.locator("main")).not.toContainText(
      "нет размещённых производственных операций",
    );
  }
  const row = page.locator(`[data-gantt-order-row="${id}"]`).first();
  await row.locator('input[type="checkbox"]').uncheck();
  await page.locator("#gantt-days").selectOption("1");
  await row.locator('input[type="checkbox"]').check();
  await expect(page.locator("#gantt-days")).toHaveValue("31");
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible();
  await nav(page, "compare");
  await expect(
    page
      .locator(".version-results tbody tr")
      .filter({ hasText: "Базовая" })
      .first()
      .locator('[data-approval="approved"]')
      .first(),
  ).toBeVisible();
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator('[name="basis"]').selectOption("fresh");
  await expect(page.locator("#parameter-blocks fieldset")).toHaveCount(0);
  await page.locator('#config-form [name="name"]').fill("Портфель с нуля");
  await page.locator('#config-form button[type="submit"]').click();
  await expect(page.locator("#edition option")).toHaveCount(2, {
    timeout: 90000,
  });
  const afterFresh = await versions(page);
  const fresh = afterFresh.find((w) => w.meta?.caseId !== "CASE-BASE")!;
  expect(fresh.orders).toEqual(base.orders);
  expect(fresh.operations.filter((op) => selected.has(op.id))).toEqual(
    base.operations.filter((op) => selected.has(op.id)),
  );
  expect(fresh.approvedCalculation).toBeUndefined();
  await nav(page, "orders");
  await expect(page.locator(".order-list .order-row").first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Портфель пуст");
  await nav(page, "compare");
  const freshRow = page
    .locator(".version-results tbody tr")
    .filter({ hasText: "Портфель с нуля" })
    .first();
  await expect(
    freshRow.locator('[data-approval="calculated"]').first(),
  ).toBeVisible();
  // A copy made while a non-baseline version is selected still uses the baseline portfolio.
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator('#config-form [name="name"]').fill("Третий портфель");
  await page.locator('#config-form button[type="submit"]').click();
  await expect(page.locator("#edition option")).toHaveCount(3, {
    timeout: 90000,
  });
  const afterCopy = await versions(page);
  expect(
    afterCopy.find((w) => w.meta?.caseName === "Третий портфель")!.orders,
  ).toEqual(base.orders);
  await expect(page.locator(".toast.error")).toHaveCount(0);
});

test("compact AATP criteria persist without revoking IBP; expanded acceptance stays outside standard OTIF", async ({
  page,
}) => {
  test.setTimeout(180000);
  await boot(page);
  await versions(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("sveza-planning-v9");
      r.onsuccess = () => resolve(r.result);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("versions", "readwrite"),
        request = tx.objectStore("versions").openCursor();
      request.onsuccess = () => {
        const c = request.result!,
          w = c.value as Workspace;
        const o = w.orders.find((o) => o.id === "ЗК-01-0028")!;
        o.qty = 5;
        o.requested = "2027-01-10";
        o.releaseDate = "2027-01-20";
        w.orders = [o];
        c.update(w);
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  });
  await page.reload();
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 60000,
  });
  await nav(page, "plan");
  await page.locator('[data-action="approve"]').click();
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  await nav(page, "orders");
  await page.locator(".aatp-options summary").click();
  await expect(page.locator("#aatp-days")).toBeDisabled();
  await page.locator("#aatp-margin").fill("0");
  await page.locator("#aatp-expand").check();
  await page.locator("#aatp-days").fill("21");
  await page.locator("#aatp-margin").focus();
  expect(
    (
      await new AxeBuilder({ page })
        .include(".aatp-launch")
        .withTags(["wcag2a", "wcag2aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  await page.reload();
  await expect(page.locator(".aatp-options summary")).toBeVisible({
    timeout: 60000,
  });
  await page.locator(".aatp-options summary").click();
  await expect(page.locator("#aatp-margin")).toHaveValue("0");
  await expect(page.locator("#aatp-expand")).toBeChecked();
  await expect(page.locator("#aatp-days")).toHaveValue("21");
  await expect(page.locator(".versionbar")).toContainText("Утверждена");
  await page.locator(".aatp-options summary").click();
  await page.locator('[data-action="portfolio-aatp"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 90000,
  });
  await expect(page.locator(".obligations-table").last()).toContainText(
    "Принят по расширенному допуску ±21",
  );
  await expect(page.locator(".obligations-table").last()).toContainText(
    "вне стандартного OTIF ±7",
  );
  const w = (await versions(page))[0];
  expect(w.orders[0].status).toBe("CONFIRMED");
  expect(w.orders[0].requested).toBe("2027-01-10");
  expect(w.orders[0].confirmation?.acceptanceWindowDays).toBe(21);
  await expect(page.locator(".toast.error")).toHaveCount(0);
});
