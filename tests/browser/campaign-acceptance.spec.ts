import { test, expect } from "@playwright/test";
import { boot, approveAndConfirmOrder } from "./seed";
import type { Workspace } from "../../src/model/types";

async function current(page: import("@playwright/test").Page) {
  await expect(page.locator("html")).toHaveAttribute("data-saving", "false");
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("sveza-planning-v9");
      r.onsuccess = () => resolve(r.result);
    });
    return new Promise<Workspace>((resolve) => {
      const tx = db.transaction("versions");
      const r = tx.objectStore("versions").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(
          (r.result as Workspace[]).find(
            (w) => w.meta?.caseId === "CASE-BASE",
          )!,
        );
      };
    });
  });
}
test("approved calendar supplies orders and manual creation uses an atomic forecast-only preview", async ({
  page,
}) => {
  test.setTimeout(240000);
  await boot(page);
  const id = await approveAndConfirmOrder(page);
  const before = await current(page);
  expect(before.approvedCampaignCalendar).toBe(true);
  const order = before.orders.find((o) => o.id === id)!;
  expect(
    order.lines.every((l) => before.campaigns!.some((c) => c.id === l.batch)),
  ).toBe(true);
  expect(before.operations.some((op) => op.planningId === "AATP-" + id)).toBe(
    false,
  );
  await page.locator('[data-action="order-gantt"]').click();
  await expect(page.locator(".gantt-op.selected").first()).toBeVisible();
  await expect(
    page.locator(`.gantt-op.selected[title*="${id}"]`).first(),
  ).toBeVisible();
  await expect(
    page.locator(`.gantt-op.selected[aria-label*="${id}"]`).first(),
  ).toBeVisible();
  await page.locator('[data-action="campaign-create"]').click();
  const donor = before.campaignPrograms!["2027-01"].campaigns.find(
    (c) =>
      !c.locked &&
      c.qty > 10 &&
      c.assignments.every((a) => a.kind === "forecast"),
  )!;
  await page
    .locator('#campaign-create-form [name="scope"]')
    .selectOption(donor.plant + "|" + donor.item);
  await page.locator('#campaign-create-form [name="qty"]').fill("10");
  await page
    .locator('#campaign-create-form [name="earliest"]')
    .fill("2027-01-15");
  await page.locator('#campaign-create-form button[type="submit"]').click();
  await expect(page.locator('[data-action="planning-apply"]')).toBeVisible({
    timeout: 90000,
  });
  // Preview has not changed the persisted version.
  expect((await current(page)).revision).toBe(before.revision);
  await page.locator('[data-action="planning-apply"]').click();
  const after = await current(page);
  expect(
    after.campaignPrograms!["2027-01"].campaigns.some((c) =>
      c.id.includes("-MAN-"),
    ),
  ).toBe(true);
  expect(after.orders.find((o) => o.id === id)).toEqual(order);
  const batches = new Set(order.lines.map((l) => l.batch));
  expect(after.operations.filter((op) => batches.has(op.batch))).toEqual(
    before.operations.filter((op) => batches.has(op.batch)),
  );
  expect(
    after.campaignPrograms!["2027-01"].campaigns.reduce((q, c) => q + c.qty, 0),
  ).toBeCloseTo(
    before.campaignPrograms!["2027-01"].campaigns.reduce(
      (q, c) => q + c.qty,
      0,
    ),
    4,
  );
  await expect(page.locator(".toast.error")).toHaveCount(0);
});
