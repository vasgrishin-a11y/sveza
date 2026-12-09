import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData } from "../src/model/business-data";
import {
  initialBusiness,
  calculateBusiness,
} from "../src/model/business-engine";
import { budgetPlan } from "../src/model/business-plan";
import { checkPlan } from "../src/model/ibp";
import { publishPlan } from "../src/model/orders";
import { inventoryMetrics, coverageBand } from "../src/model/inventory-metrics";
import { inventoryAging } from "../src/model/inventory-analytics";
import { presentation } from "../src/model/presentation";
import { campaignSequences } from "../src/ui/campaign-sequences";
import { orderQuotaImpact, orderWorkflow } from "../src/ui/order-workflow";
import type { Context } from "../src/ui/context";
import {
  sum,
  type Data,
  type Workspace,
  type Operation,
} from "../src/model/types";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
) as Data;
const d = businessData(raw);
let base: Workspace;
const get = () => (base ??= initialBusiness(d));

test("V15: fixed regional DC budget has monthly flows, stocks, explicit origins and balanced continuity", () => {
  const rows = budgetPlan(d)!.materials.filter((r) => r.loc.startsWith("W_"));
  for (const loc of new Set(rows.map((r) => r.loc)))
    for (let i = 1; i <= 12; i++) {
      const mm = `2027-${String(i).padStart(2, "0")}`;
      const rr = rows.filter((r) => r.loc === loc && r.month === mm);
      assert.ok(
        rr.some((r) => r.closing > 0),
        `${loc}/${mm}`,
      );
    }
  for (const r of rows) {
    assert.ok(
      Math.abs(
        r.opening +
          r.receipts +
          r.produced -
          r.consumed -
          (r.clearance || 0) -
          r.closing,
      ) < 1e-5,
    );
    if (r.month > "2027-01") {
      const prev = rows.find(
        (p) =>
          p.loc === r.loc &&
          p.item === r.item &&
          Number(p.month.slice(5)) === Number(r.month.slice(5)) - 1,
      )!;
      assert.equal(r.opening, prev.closing);
    }
  }
  assert.ok(
    d.business_material
      .filter((r) => r.loc.startsWith("W_"))
      .every((r) => r.origin === "SYNTHETIC_DC_BP_V15"),
  );
  assert.ok(
    d.historical_inventory_budget.some(
      (r) => r.loc === "W_EK" && r.month === "2026-07" && Number(r.closing) > 0,
    ),
  );
});
test("V15: realistic network DIO is calculated from balanced physical stocks, not painted ratios", () => {
  const w = get();
  assert.deepEqual(checkPlan(w.plan!), []);
  const fg = w.plan!.materials.filter(
    (r) => d.item.find((i) => i.item === r.item)?.itemtype === "FG",
  );
  for (let i = 1; i <= 12; i++) {
    const m = `2027-${String(i).padStart(2, "0")}`;
    const metric = inventoryMetrics(w.plan!, fg, [m], true);
    assert.ok(
      metric.dio !== null && metric.dio > 8 && metric.dio < 45,
      `${m}: ${metric.dio}`,
    );
  }
  assert.ok(
    inventoryAging(w.plan!)
      .filter((r) => r.month >= "2027-04")
      .every((r) => r.obsolete < 0.01),
  );
  const native = inventoryMetrics(w.plan!, fg, ["2027-04"], true);
  const view = presentation(d, w, "T");
  const converted = inventoryMetrics(
    view.w.plan!,
    view.w.plan!.materials.filter(
      (r) => view.d.item.find((i) => i.item === r.item)?.itemtype === "FG",
    ),
    ["2027-04"],
    true,
  );
  assert.ok(converted.dio !== null && converted.dio > 8 && native.dio! > 8);
});
test("V15: approving baseline immediately exposes exactly five real monthly exceptions without calendar confirmation", () => {
  const original = get(),
    next = publishPlan(d, original, original.plan!, true);
  const review = next.orders.filter((o) => o.reviewReasons?.length);
  assert.equal(review.length, 5);
  assert.ok(review.every((o) => o.requested.startsWith("2027-01")));
  assert.ok(review.every((o) => o.status === "REQUEST" && !o.lines.length));
  assert.ok(
    review.every((o) =>
      o.reviewReasons!.some((r) => r.includes("МД") || r.includes("объём")),
    ),
  );
  assert.equal(next.operations.length, original.operations.length);
  assert.equal(next.reservations.length, original.reservations.length);
  assert.deepEqual(
    next.orders.map((o) => [o.id, o.requested]),
    original.orders.map((o) => [o.id, o.requested]),
  );
  assert.equal(
    original.orders.filter((o) => o.reviewReasons?.length).length,
    0,
  );
  assert.equal(
    publishPlan(d, next, next.plan!, true).orders.filter(
      (o) => o.reviewReasons?.length,
    ).length,
    5,
  );
});
test("V15: Gantt selection cannot gray out campaign colours; recipe and product modes leave geometry intact", () => {
  const w = get();
  const c = {
    d,
    w,
    ui: {
      month: "2027-01",
      group: "ALL",
      ganttSelected: ["a-stale-gantt-selection"],
      campaignColor: "recipe",
    },
  } as Context;
  const recipes = campaignSequences(c, "KS", ["2027-01"]);
  c.ui.campaignColor = "product";
  const products = campaignSequences(c, "KS", ["2027-01"]);
  assert.ok(
    !recipes.includes("chain-dimmed") && !products.includes("chain-dimmed"),
  );
  assert.ok(
    new Set(
      [...recipes.matchAll(/background:(hsl\([^)]*\))/g)].map((m) => m[1]),
    ).size > 2,
  );
  assert.ok(products.includes("linear-gradient(to right,hsl("));
  const geometry = (html: string) =>
    [
      ...html.matchAll(
        /data-sequence-block="([^"]*)"[^>]*data-hours="([^"]*)"/g,
      ),
    ].map((m) => [m[1], m[2]]);
  assert.deepEqual(geometry(products), geometry(recipes));
  assert.ok(
    recipes.indexOf("sequence-kpis") < recipes.indexOf("campaign-machine"),
  );
});
test("V15: quota impact sums all proposed lines on a shared plant/month quota exactly once", () => {
  const original = get(),
    w = publishPlan(d, original, original.plan!, true),
    o = w.orders.find((o) => o.ibpCoverage?.length)!;
  const plant = o.ibpCoverage![0].plant;
  const lines = [
    { plant, promised: o.requested, qty: 3 },
    { plant, promised: o.requested, qty: 4 },
  ] as typeof o.lines;
  const impact = orderQuotaImpact({ d, w } as Context, o, lines);
  assert.equal(impact.find((x) => x.quota.plant === plant)!.needed, 7);
  assert.equal(
    sum(impact, (x) => x.needed),
    7,
  );
});

test("V15: exact heatmap boundaries include both 3 and 12 in green", () => {
  assert.deepEqual([null, 0, 2.999, 3, 12, 12.001].map(coverageBand), [
    "",
    "low",
    "low",
    "normal",
    "normal",
    "high",
  ]);
});

test("V15: input revision recalculates in place and retains accepted calendar obligations and fixed history", () => {
  const saved = structuredClone(get());
  saved.config.technologyRevision = 14;
  const shipped = structuredClone(saved.orders[0]),
    confirmed = structuredClone(saved.orders[1]);
  shipped.status = "SHIPPED";
  confirmed.status = "CONFIRMED";
  const line = (id: string, shipped: number) => ({
    id,
    plant: "KS",
    qty: 1,
    source: "PRODUCTION" as const,
    ready: "2027-01-05",
    promised: "2027-01-06",
    forecast: "2027-01-06",
    delivery: "2027-01-07",
    path: ["KS_FG", confirmed.customer],
    batch: id,
    operations: [],
    reservations: [],
    quotaKey: "historical",
    shipped,
    cause: "",
    feasible: true,
  });
  shipped.lines = [line("HIST", 1)];
  confirmed.lines = [line("ACCEPTED", 0)];
  saved.orders.splice(0, 2, shipped, confirmed);
  const operation = (id: string, order: string, fixed = false) =>
    ({
      id,
      batch: id,
      order,
      plant: "KS",
      item: shipped.item,
      res: "KS_PRESS",
      pool: "KS_PRESS",
      name: id,
      start: "2027-01-04T08:00",
      end: "2027-01-04T09:00",
      qty: 1,
      predecessor: "",
      input: "",
      sourceRows: "",
      setup: 0,
      rate: 1,
      fixed,
      materialDate: "2027-01-01",
    }) as Operation;
  saved.operations = [
    operation("HIST", shipped.id),
    operation("ACCEPTED", confirmed.id),
    operation("FIXED", "user-fixed", true),
    operation("PROVISIONAL", "forecast"),
  ];
  saved.reservations = [
    {
      id: "R-HIST",
      order: shipped.id,
      line: "HIST",
      loc: "KS_FG",
      item: shipped.item,
      qty: 1,
      source: "stock",
      date: "2027-01-01",
    },
    {
      id: "R-ACCEPTED",
      order: confirmed.id,
      line: "ACCEPTED",
      loc: "KS_FG",
      item: confirmed.item,
      qty: 1,
      source: "stock",
      date: "2027-01-01",
    },
  ];
  const next = calculateBusiness(d, saved);
  assert.equal(next.meta!.caseId, saved.meta!.caseId);
  assert.equal(next.config.technologyRevision, 16);
  assert.equal(next.orders.length, saved.orders.length);
  assert.deepEqual(
    next.orders.map((o) => [o.id, o.requested, o.status]),
    saved.orders.map((o) => [o.id, o.requested, o.status]),
  );
  assert.deepEqual(next.operations, saved.operations.slice(0, 3));
  assert.deepEqual(next.reservations, saved.reservations);
  assert.deepEqual(
    next.orders.find((o) => o.id === shipped.id)!.lines,
    shipped.lines,
  );
  assert.equal(next.versions.length, saved.versions.length);
  assert.equal(next.approvedCalculation, undefined);
});

test("V15: an incomplete AATP result keeps the user at the check stage", () => {
  const c = { d, w: get() } as Context;
  const o = get().orders[0];
  const html = orderWorkflow(c, o, false, {
    orderId: o.id,
    revision: o.revision,
    fingerprint: "",
    stateToken: "",
    operations: [],
    reservations: [],
    reasons: ["Нет обеспечения"],
    complete: false,
    lines: [],
  });
  assert.match(html, /aria-current="step"><span>2<\/span>/);
  assert.ok(html.includes("Нет полного обеспечения"));
  assert.ok(!html.includes('aria-current="step"><span>3</span>'));
});

test("V15: baseline teaching cases do not mark newly imported customer requests", () => {
  const original = structuredClone(get());
  original.orders.push({
    ...structuredClone(original.orders[0]),
    id: "IMPORT-JAN-FILM-1",
  });
  const next = publishPlan(d, original, original.plan!, true);
  assert.equal(next.orders.filter((o) => o.reviewReasons?.length).length, 5);
  assert.equal(
    next.orders.find((o) => o.id === "IMPORT-JAN-FILM-1")!.reviewReasons,
    undefined,
  );
});
