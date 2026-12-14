import { test, expect } from "@playwright/test";
import { boot, nav } from "./seed";
test("V13: inventory layout, capacity accounting, readiness row selection and sticky Gantt", async ({
  page,
}) => {
  test.setTimeout(240000);
  await boot(page);
  await nav(page, "plan");
  await page.locator('[data-action="plan-tab"][data-id="stocks"]').click();
  await expect(page.locator(".inventory-chart-pair > .panel")).toHaveCount(2);
  await expect(page.locator("#inventory-aging table")).toBeVisible();
  expect(
    await page
      .locator("#inventory-aging")
      .evaluate(
        (el) =>
          !!(
            document
              .querySelector(".coverage-heatmap")!
              .compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
      ),
  ).toBe(true);
  const charts = page.locator(".inventory-chart-pair > .panel");
  const a = await charts.nth(0).boundingBox(),
    b = await charts.nth(1).boundingBox();
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(3);
  await page.screenshot({ path: ".cache/v13-inventory.png" });
  await page.setViewportSize({ width: 800, height: 1000 });
  const narrow = await charts.nth(1).boundingBox();
  expect(narrow!.y).toBeGreaterThan(a!.y + 50);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // V14 starts with requests: explicitly approve IBP and accept one real calendar offer.
  await page.locator('[data-action="plan-tab"][data-id="plan"]').click();
  await page.locator('[data-action="approve"]').click();
  await page.locator('[data-action="approve-confirm"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 180000,
  });
  await nav(page, "orders");
  await page
    .locator('.order-row[data-action="open-order"][data-id="ЗК-01-0028"]')
    .click();
  // Full volume includes production; a 5-unit stock-only promise correctly has no manufacturing chain.
  await page.locator('#order-form [name="qty"]').fill("132.2811");
  await page.locator('[data-action="check-order"]').click();
  await expect(page.locator('[data-action="confirm-order"]')).toBeEnabled({
    timeout: 60000,
  });
  await page.locator('[data-action="confirm-order"]').click();
  await nav(page, "planning");
  await page.locator("#campaign-plant").selectOption("KS");
  await expect(page.locator("main")).not.toContainText("Кампании по переделам");
  const timelines = page.locator(".sequence-panel .timeline");
  expect(await timelines.count()).toBeGreaterThan(0);
  for (const track of (await timelines.all()).slice(0, 12)) {
    const info = await track.evaluate((el) => ({
      cap: Number(el.getAttribute("data-capacity")),
      total: Number(el.getAttribute("data-total-hours")),
      work: [...el.querySelectorAll("[data-hours]")].reduce(
        (n, e) => n + Number(e.getAttribute("data-hours")),
        0,
      ),
      setup: [...el.querySelectorAll("[data-setup-hours]")].reduce(
        (n, e) => n + Number(e.getAttribute("data-setup-hours")),
        0,
      ),
      width: el.getBoundingClientRect().width,
      segments: [...el.children]
        .filter((e) => !e.classList.contains("capacity-end"))
        .reduce((n, e) => n + e.getBoundingClientRect().width, 0),
    }));
    expect(Math.abs(info.total - info.work - info.setup)).toBeLessThan(0.001);
    expect(Math.abs(info.width - info.segments)).toBeLessThan(3);
  }
  await page.locator('[data-action="resource-run"]').first().click();
  await expect(page.locator(".modal")).toContainText(
    "Состав ресурсной кампании",
  );
  await expect(page.locator(".modal table tbody tr").first()).toBeVisible();
  await page.locator('[data-action="close-modal"]').click();
  await page.locator('[data-action="campaign-gantt"]').click();
  await expect(page.locator(".busy-curtain")).toHaveCount(0, {
    timeout: 120000,
  });
  await expect(
    page.locator('.gantt-toolbar [data-action="gantt-links"]'),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "← Планирование кампаний", exact: true }),
  ).toHaveCount(0);
  const rows = page.locator("[data-gantt-order-row]");
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  // A narrow pre-existing window must not hide the newly chosen order.
  await page.locator("#gantt-days").selectOption("1");
  let selected = false;
  for (let i = 0; i < Math.min(count, 12); i++) {
    await rows.nth(i).locator("td").nth(2).click();
    await expect(page.locator("#gantt-days")).toHaveValue("31");
    if (await page.locator(".gantt-op.selected").count()) {
      selected = true;
      break;
    }
  }
  expect(selected).toBe(true);
  expect(await page.locator(".gantt-order-selected").count()).toBeGreaterThan(
    0,
  );
  expect(
    new Set(
      await page
        .locator(".gantt-order-selected")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-id"))),
    ).size,
  ).toBe(1);
  await expect(
    page.locator(".gantt-order-selected input[type=checkbox]").first(),
  ).toBeChecked();
  expect(await page.locator(".gantt-op.dimmed").count()).toBeGreaterThan(0);
  expect(await page.locator(".gantt-links path").count()).toBeGreaterThan(0);
  await expect(rows).toHaveCount(count);
  const scroll = page.locator(".gantt-scroll");
  await scroll.evaluate((el) => {
    el.scrollTop = 250;
    el.scrollLeft = 130;
  });
  const head = await page.locator(".gantt-header").boundingBox(),
    box = await scroll.boundingBox();
  expect(Math.abs(head!.y - box!.y)).toBeLessThan(3);
  const label = await page.locator(".gantt-header .gantt-label").boundingBox();
  expect(Math.abs(label!.x - box!.x)).toBeLessThan(3);
  const bodyLabel = await page
    .locator(".gantt-row .gantt-label")
    .nth(8)
    .boundingBox();
  expect(Math.abs(bodyLabel!.x - box!.x)).toBeLessThan(3);
  expect(
    Math.abs(
      (await page.locator(".gantt-row").first().boundingBox())!.height - 44,
    ),
  ).toBeLessThan(0.5);
  await page.locator(".gantt-panel").scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".cache/v13-gantt.png" });
  await page
    .locator(".gantt-order-selected input[type=checkbox]")
    .first()
    .click();
  await expect(page.locator(".gantt-op.selected")).toHaveCount(0);
  await expect(page.locator(".gantt-op.dimmed")).toHaveCount(0);
  await rows.first().focus();
  await page.keyboard.press("Enter");
  expect(await page.locator(".gantt-order-selected").count()).toBeGreaterThan(
    0,
  );
  const id = await rows.first().getAttribute("data-id");
  await rows.first().locator('[data-action="open-order"]').click();
  await expect(page.locator('#order-form [name="id"]')).toHaveValue(id!);
});
