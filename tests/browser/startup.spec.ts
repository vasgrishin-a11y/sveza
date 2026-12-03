import { test, expect } from "@playwright/test";

// These run against BOTH the dev server and TEST_BUILD=1 production assets.
test("unbuilt TypeScript served by a static host gives an actionable error", async ({
  page,
  baseURL,
}) => {
  const html = await (await page.request.get(baseURL!)).text();
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)];
  const entry = new URL(scripts.at(-1)![1], baseURL).href;
  await page.route(entry, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: 'import type { Data } from "./model/types";',
    }),
  );
  await page.goto("./");
  await expect(page.getByRole("alert")).toContainText("готовую папку dist/");
  await expect(
    page.getByRole("button", { name: "Повторить загрузку" }),
  ).toBeVisible();
  await expect(page.locator("#app")).toHaveAttribute("data-startup", "error");
});
test("missing CSV reports the resource and HTTP failure instead of leaving the loader", async ({
  page,
}) => {
  await page.route(
    /\/(?:assets|data)\/loc(?:-[^/?]+)?\.csv(?:\?.*)?$/,
    (route) =>
      route.request().resourceType() === "fetch"
        ? route.fulfill({ status: 404, body: "Not found" })
        : route.continue(),
  );
  await page.goto("./");
  await expect(page.getByRole("alert")).toContainText("HTTP 404", {
    timeout: 30000,
  });
  await expect(page.getByRole("alert")).toContainText("loc");
});
test("blocked Worker construction is visible and does not hang before boot", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() {
        throw new Error("Worker blocked by browser policy");
      }
    } as unknown as typeof Worker;
  });
  await page.goto("./");
  await expect(page.getByRole("alert")).toContainText(
    "Worker blocked by browser policy",
    { timeout: 30000 },
  );
});
test("failed worker download rejects the pending initial plan", async ({
  page,
}) => {
  await page.route(/\/worker(?:-[^/?]+)?\.(?:ts|js)(?:\?.*)?$/, (route) =>
    route.abort(),
  );
  await page.goto("./");
  await expect(page.getByRole("alert")).toContainText("фоновый расчёт", {
    timeout: 30000,
  });
});
