import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { boot } from "./seed";
import { order576Graph } from "../helpers/chain-576";

test("576 logistics keeps the same blocks/columns and uses W_KA as the actual last-mile sender", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate((model) => {
    const host = document.getElementById("sveza-chain")!;
    (window as any).__chain576 = (window as any).InplanGraph.mount(
      host,
      model,
      {
        stateKey: "576-regression",
        classicStages: true,
        businessOrder: true,
        unit: "т",
        columnTitles: [
          "Покупатели",
          "Распределительные центры",
          "Комбинаты и склады ГП",
          "Снабжение",
        ],
      },
    );
  }, order576Graph());
  const graph = page.locator("#sveza-chain");
  const shipment = () =>
    graph.locator('[data-gv-from="W_KA"][data-gv-to="C011"]');
  await expect(shipment()).toHaveCount(1);
  await expect(
    graph.locator('[data-gv-from="UR"][data-gv-to="C011"]'),
  ).toHaveCount(0);
  await expect(graph.locator(".gv-column")).toHaveText([
    "1. Покупатели",
    "2. Распределительные центры",
    "3. Комбинаты и склады ГП",
    "4. Снабжение",
  ]);
  await expect(graph.locator(".gv-node")).toHaveCount(3);
  for (const action of [
    "[data-gv-all]",
    "[data-gv-collapse]",
    '[data-gv-metric="cost"]',
    '[data-gv-metric="vol"]',
  ]) {
    await graph.locator(action).click();
    await expect(shipment()).toHaveCount(1);
    await expect(
      graph.locator('[data-gv-from="UR"][data-gv-to="C011"]'),
    ).toHaveCount(0);
  }
  await shipment().focus();
  await page.keyboard.press("Enter");
  await expect(graph.locator(".gv-detail")).toContainText("W_KA → C011");
  await graph.locator("[data-gv-chain]").click();
  await expect(shipment()).toHaveCount(1);
  const layout = await page.evaluate(() => {
    const view = (window as any).__chain576.view;
    return view.nodes.map((n: any) => ({
      key: n.key,
      level: n.level,
      w: n.w,
      h: n.h,
    }));
  });
  expect(layout).toEqual(
    expect.arrayContaining([
      { key: "C011", level: 0, w: 240, h: 72 },
      { key: "W_KA", level: 1, w: 240, h: 72 },
      { key: "UR", level: 2, w: 240, h: 72 },
    ]),
  );
  await graph.locator("[data-gv-clear]").click();
  const violations = (
    await new AxeBuilder({ page })
      .include("#sveza-chain")
      .withTags(["wcag2a", "wcag2aa"])
      .analyze()
  ).violations;
  expect(violations).toEqual([]);
});

test("Live network shipment arrows keep real warehouse identities when groups collapse", async ({
  page,
}) => {
  await boot(page);
  const graph = page.locator("#sveza-chain");
  await graph.locator("[data-gv-all]").click();
  const before = await graph.locator("[data-gv-edge]").evaluateAll((els) =>
    els
      .filter((e) => e.getAttribute("data-gv-to")?.startsWith("C"))
      .map((e) => ({
        from: e.getAttribute("data-gv-from"),
        to: e.getAttribute("data-gv-to"),
      })),
  );
  expect(before.some((e) => e.from === "W_KA")).toBeTruthy();
  await graph.locator("[data-gv-collapse]").click();
  const after = await graph.locator("[data-gv-edge]").evaluateAll((els) =>
    els.map((e) => ({
      from: e.getAttribute("data-gv-from"),
      to: e.getAttribute("data-gv-to"),
    })),
  );
  for (const shipment of before) {
    expect(after.some((e) => e.from === shipment.from)).toBeTruthy();
  }
  await expect(graph.locator("[data-gv-route-warning]")).toHaveCount(0);
  await expect(
    graph.locator(".gv-node").filter({ hasText: "Казань" }),
  ).toHaveCount(1);
});
