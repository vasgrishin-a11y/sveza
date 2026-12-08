import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { boot, nav, approveAndConfirmOrder } from "./seed";
test("OOXML export contains independent BP, parameters, campaigns and cost details", async ({
  page,
}) => {
  await boot(page);
  const download = page.waitForEvent("download");
  await page.locator('[data-action="export"]').click();
  const file = await download,
    path = await file.path();
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  const zip = unzipSync(readFileSync(path!)),
    book = strFromU8(zip["xl/workbook.xml"]);
  for (const name of [
    "Бизнес-план",
    "Структура затрат",
    "Кампании",
    "Сверка программы",
    "Параметры утверждений",
    "Потребности выпуска",
    "Плановые кампании",
    "Распределения выпуска",
    "Назначения лотов",
    "Баланс партий",
    "Связи обеспечения",
    "Буферы НЗП",
    "Предложения IBP",
  ])
    expect(book).toContain(name);
  expect(strFromU8(zip["xl/worksheets/sheet1.xml"])).toContain(
    "Январский цикл 2027",
  );
});
test("D-104 control verification retained, reset requires confirmation and leaves current portfolio on cancel", async ({
  page,
}) => {
  await boot(page);
  await nav(page, "sources");
  await page.locator('[data-action="verify-control"]').click();
  await expect(page.getByRole("dialog")).toContainText("Проверка пройдена");
  await expect(page.getByRole("dialog")).toContainText("120 м³");
  await page.keyboard.press("Escape");
  await page.locator('[data-action="reset"]').click();
  await expect(page.getByRole("dialog")).toContainText("Все созданные версии");
  await page.keyboard.press("Escape");
  await nav(page, "overview");
  await expect(page.getByTestId("kpi-otif")).toContainText("из");
});
test("Order quick filters, new request dry ATP check and immutable committed card", async ({
  page,
}) => {
  await boot(page);
  await approveAndConfirmOrder(page);
  await nav(page, "orders");
  await page.locator('[data-action="order-quick"][data-id="request"]').click();
  expect(await page.locator(".order-row").count()).toBeGreaterThan(8);
  await page.locator('.portfolio-summary [data-action="new-order"]').click();
  await page.locator('[name="qty"]').fill("1");
  await page.locator('[data-action="check-order"]').click();
  await expect(page.locator(".offer-heading")).toBeVisible();
  await expect(page.locator(".promise-summary")).toHaveCount(0);
  await page.locator('[data-action="order-quick"][data-id="otif"]').click();
  await page.locator(".order-row").first().click();
  await expect(page.locator('[name="qty"]')).toBeDisabled();
  await expect(page.locator(".order-card")).toContainText("Исходное обещание");
});
