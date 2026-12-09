import { test, expect } from "@playwright/test";
test("one baseline, scoped version manager, IndexedDB restoration and merged orders analytics", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./");
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 90000,
  });
  await expect(page.locator("#edition option")).toHaveCount(1);
  await expect(page.locator('.sidebar [data-id="service"]')).toHaveCount(0);
  await page.locator('.heading-actions [data-action="config"]').click();
  await expect(page.locator("#config-form")).toBeVisible();
  await expect(
    page.locator('[name="enabledPlant"][value="TM"]'),
  ).not.toBeChecked();
  await page.locator('#config-form [name="name"]').fill("Проверка версии");
  await expect(page.locator("#parameter-blocks fieldset")).toHaveCount(0);
  await page.locator('#config-form button[type="submit"]').click();
  await expect(page.locator("#edition option")).toHaveCount(2, {
    timeout: 60000,
  });
  await expect(page.locator("#edition")).toContainText("Проверка версии");
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("sveza-planning-v9");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return await new Promise<boolean>((resolve) => {
      const r = db.transaction("versions").objectStore("versions").count();
      r.onsuccess = () => resolve(r.result === 2);
    });
  });
  await page.reload();
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 60000,
  });
  await expect(page.locator("#edition option")).toHaveCount(2);
  await page.locator('.sidebar [data-id="orders"]').click();
  await expect(
    page.getByRole("heading", { name: "OTIF по цепочке поставок" }),
  ).toBeVisible();
  await expect(page.locator(".obligations-table").last()).toBeVisible();
  await expect(
    page.locator(".obligations-table table").last().locator("thead th"),
  ).toHaveCount(10);
  const n = await page
    .locator(".orders-screen .service-kpis .kpi-value")
    .first()
    .textContent();
  await page.locator('[data-action="order-source"][data-id="STOCK"]').click();
  const stock = await page
    .locator(".orders-screen .service-kpis .kpi-value")
    .first()
    .textContent();
  // Left source filters no longer change the global portfolio denominator.
  expect(Number(stock)).toBe(Number(n));
  await page.locator('.sidebar [data-id="planning"]').click();
  await expect(
    page.getByText("Не сформировано", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("Размещено в графике", { exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("failed browser persistence keeps calculated data visible, warns unobtrusively and can retry", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./");
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 90000,
  });
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("sveza-planning-v9");
      r.onsuccess = () => resolve(r.result);
    });
    return new Promise<boolean>((resolve) => {
      const r = db.transaction("versions").objectStore("versions").count();
      r.onsuccess = () => resolve(r.result === 1);
    });
  });
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    (window as any).restorePut = () =>
      (IDBObjectStore.prototype.put = original);
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("Test quota exhausted", "QuotaExceededError");
    };
  });
  await page.locator('.heading-actions [data-action="config"]').click();
  await page.locator("#config-form [name=name]").fill("В памяти");
  await page.locator("#config-form button[type=submit]").click();
  await expect(page.locator("#edition option")).toHaveCount(2, {
    timeout: 60000,
  });
  await expect(page.locator("#storage-warning")).toBeVisible();
  await expect(page.getByTestId("kpi-shipments")).toBeVisible();
  await expect(page.locator(".toast.error")).toHaveCount(0);
  await page.locator("#storage-warning").click();
  await expect(
    page.getByText("Скачать резервную копию JSON", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => (window as any).restorePut());
  await page.locator('[data-action="storage-retry"]').click();
  await expect(page.locator("#storage-warning")).toBeHidden();
  expect(errors).toEqual([]);
});

test("Gantt opens from a formed version and a stage production order persists without duplicating production", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./");
  await expect(page.getByTestId("kpi-shipments")).toBeVisible({
    timeout: 90000,
  });
  const otif = await page
    .locator('[data-testid="kpi-otif"] .kpi-value')
    .textContent();
  await page.locator("#analytics-unit").selectOption("T");
  await expect(page.locator('[data-testid="kpi-otif"] .kpi-value')).toHaveText(
    otif!,
  );
  await page.locator('.sidebar [data-id="gantt"]').click();
  await expect(page.locator(".gantt-op").first()).toBeVisible({
    timeout: 60000,
  });
  await expect(page.locator(".gantt-day")).toHaveCount(31);
  await page.locator(".gantt-op").first().click();
  await expect(page.locator("#production-order-form")).toBeVisible();
  await page.locator('#production-order-form [name="qty"]').fill("1");
  await page.locator('#production-order-form button[type="submit"]').click();
  await expect(page.getByRole("dialog")).toContainText(
    "Сырьё и входящие материалы этого ПЗ",
  );
  await expect(page.getByRole("dialog")).toContainText("не удваивает спрос");
  const productionHeading = await page
    .getByRole("dialog")
    .locator("h3")
    .first()
    .textContent();
  await page.locator('[data-action="production-order-gantt"]').click();
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible();
  // V12 intentionally removes the production-order list from Gantt.
  await expect(
    page.locator('[data-action="production-order-card"]'),
  ).toHaveCount(0);
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("sveza-planning-v9");
      r.onsuccess = () => resolve(r.result);
    });
    return new Promise<boolean>((resolve) => {
      const r = db
        .transaction("versions")
        .objectStore("versions")
        .get("CASE-BASE");
      r.onsuccess = () => resolve(r.result?.productionOrders?.length === 1);
    });
  });
  const readProductionOrder = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const r = indexedDB.open("sveza-planning-v9");
        r.onsuccess = () => resolve(r.result);
      });
      return new Promise<any>((resolve) => {
        const r = db
          .transaction("versions")
          .objectStore("versions")
          .get("CASE-BASE");
        r.onsuccess = () => resolve(r.result?.productionOrders?.[0]);
      });
    });
  const saved = await readProductionOrder();
  expect(productionHeading).toContain(saved.id);
  const opCount = await page.locator(".gantt-op").count();
  await page.reload();
  await expect(page.locator(".gantt-op").first()).toBeVisible({
    timeout: 60000,
  });
  await expect(
    page.locator('[data-action="production-order-card"]'),
  ).toHaveCount(0);
  expect(await readProductionOrder()).toEqual(saved);
  expect(await page.locator(".gantt-op").count()).toBe(opCount);
  expect(errors).toEqual([]);
});
