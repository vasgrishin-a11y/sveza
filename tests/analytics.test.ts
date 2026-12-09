import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { createWorkspace, checkWorkspace } from "../src/model/orders";
import { loadDemoPortfolio } from "../src/model/demo-portfolio";
import {
  metrics,
  comparison,
  service,
  resourceLoads,
  dailyWorkload,
  type Slice,
} from "../src/model/analytics";
import { defaults, type Data, type Plan, type Order } from "../src/model/types";
const d: Data = {
  item: [
    { item: "PLY", itemgroup: "PLY" },
    { item: "BIO", itemgroup: "BIO" },
  ],
  res: [],
  loc: [],
};
const s: Slice = { month: "2027-04", plant: "ALL", group: "ALL", unit: "M3" };
function plan(): Plan {
  return {
    id: "test",
    config: defaults("BASE"),
    rows: [
      {
        month: s.month,
        plant: "KS",
        item: "PLY",
        group: "PLY",
        unit: "M3",
        opening: 0,
        production: 80,
        shipments: 80,
        closing: 0,
        reference: 100,
      },
      {
        month: s.month,
        plant: "MN",
        item: "PLY",
        group: "PLY",
        unit: "M3",
        opening: 0,
        production: 10,
        shipments: 10,
        closing: 0,
        reference: 20,
      },
      {
        month: s.month,
        plant: "KS",
        item: "BIO",
        group: "BIO",
        unit: "T",
        opening: 0,
        production: 1000,
        shipments: 1000,
        closing: 0,
        reference: 1200,
      },
    ],
    demand: [
      {
        id: "d",
        month: s.month,
        item: "PLY",
        customer: "C",
        segment: "DIST",
        unit: "M3",
        requested: 100,
        covered: 90,
        reason: "",
        allocations: [
          { plant: "KS", qty: 80 },
          { plant: "MN", qty: 10 },
        ] as Plan["allocations"],
      },
    ],
    allocations: [
      {
        plant: "KS",
        qty: 80,
        source: "",
        path: [],
        cost: 800,
        margin: 200,
        segment: "DIST",
        item: "PLY",
        month: s.month,
        customer: "C",
      },
      {
        plant: "KS",
        qty: 1000,
        source: "",
        path: [],
        cost: 300,
        margin: 100,
        segment: "DIST",
        item: "BIO",
        month: s.month,
        customer: "C",
      },
    ],
    loads: [],
    materials: [],
    margin: 300,
    revenue: 1400,
    warnings: [],
  };
}
function order(id = "O"): Order {
  return {
    id,
    customer: "C",
    segment: "DIST",
    item: "PLY",
    qty: 100,
    requested: "2027-04-20",
    split: true,
    multiplant: true,
    status: "CONFIRMED",
    revision: 1,
    forecastConsumption: true,
    startFrom: "veneer",
    lines: [
      {
        id: id + "L1",
        plant: "KS",
        qty: 60,
        baselineShip: "2027-04-20",
        promised: "2027-04-20",
        forecast: "2027-04-20",
        ready: "",
        source: "",
        batch: "",
        quotaKey: "",
        path: [],
        shipped: 0,
        cause: "",
      },
      {
        id: id + "L2",
        plant: "MN",
        qty: 40,
        baselineShip: "2027-04-21",
        promised: "2027-04-21",
        forecast: "2027-04-21",
        ready: "",
        source: "",
        batch: "",
        quotaKey: "",
        path: [],
        shipped: 0,
        cause: "",
      },
    ],
  };
}
test("Volume never adds tonnes and cubic metres; finance deliberately includes both units in scope", () => {
  const p = plan();
  assert.equal(metrics(d, p, s).production, 90);
  assert.equal(metrics(d, p, { ...s, unit: "T" }).production, 1000);
  assert.equal(metrics(d, p, s).revenue, 1400);
  assert.equal(metrics(d, p, { ...s, group: "PLY" }).revenue, 1000);
  assert.equal(metrics(d, p, { ...s, plant: "MN" }).revenue, 0);
});
test("A plant contribution uses the network denominator and never invents plant unmet demand", () => {
  assert.equal(metrics(d, plan(), s).coverage, 90);
  const plant = metrics(d, plan(), { ...s, plant: "KS" });
  assert.equal(plant.coverage, 80);
  assert.equal(plant.uncovered, null);
  assert.equal(metrics(d, plan(), { ...s, group: "BIO" }).coverage, null);
});
test("KPI comparison prefers immutable same-month published snapshot, otherwise previous month with no January fiction", () => {
  const w = createWorkspace({ salesord_h: [], salesord_p: [] }, "BASE");
  w.plan = plan();
  assert.equal(comparison(d, w, s), null);
  w.plan.rows.push({ ...w.plan.rows[0], month: "2027-03", production: 45 });
  assert.equal(comparison(d, w, s)?.metrics.production, 45);
  assert.equal(comparison(d, w, { ...s, month: "2027-01" }), null);
  w.versions.push({
    id: "V1",
    name: "approved",
    plan: structuredClone(w.plan),
    quotas: [],
    approvedAt: "",
    overrides: [],
  });
  w.plan.rows[0].production = 1;
  assert.equal(comparison(d, w, s)?.metrics.production, 90);
  assert.equal(comparison(d, w, s)?.kind, "published");
});
test("OTIF is by complete order, not line or volume, with requested-delivery ±7-day window after repromise", () => {
  const w = createWorkspace({ salesord_h: [], salesord_p: [] }, "BASE");
  const good = order("GOOD"),
    late = order("LATE");
  late.lines[1].forecast = "2027-04-28";
  late.lines[1].promised = "2027-05-01";
  w.orders = [
    good,
    late,
    { ...order("REQUEST"), status: "REQUEST" },
    { ...order("CANCEL"), status: "CANCELLED" },
    { ...order("SHIPPED"), status: "SHIPPED" },
  ];
  const result = service(d, w, s);
  assert.equal(result.total, 2);
  assert.equal(result.good, 1);
  assert.equal(result.rate, 50);
  assert.equal(
    service(d, w, { ...s, plant: "KS" }).rate,
    50,
    "The late MN line must fail the whole KS-linked order",
  );
  assert.equal(
    service(d, w, { ...s, month: "2027-05" }).total,
    0,
    "Re-promise must not move the original KPI cohort",
  );
});
test("Missing forecasts, partial fulfillment and zero denominator cannot be green 100%", () => {
  const w = createWorkspace({ salesord_h: [], salesord_p: [] }, "BASE");
  assert.equal(service(d, w, s).rate, null);
  const partial = order("PART");
  partial.lines.pop();
  const missing = order("MISSING");
  missing.lines[1].forecast = "";
  w.orders = [partial, missing];
  const result = service(d, w, s);
  assert.equal(result.good, 0);
  assert.equal(result.rate, 0);
  assert.equal(result.rows[0].incomplete, true);
  assert.equal(result.rows[1].missing, true);
});
test("Resource zero capacity and overload are explicit; daily hours clip at midnight/month boundary", () => {
  const p = plan();
  p.loads = [
    { month: s.month, plant: "KS", res: "KS_PRESS", used: 120, available: 100 },
    { month: s.month, plant: "KS", res: "KS_IDLE", used: 0, available: 0 },
  ];
  const loads = resourceLoads(d, p, s);
  assert.equal(loads[0].status, "Перегрузка");
  assert.equal(loads[1].rate, null);
  assert.equal(loads[1].status, "Нет доступных часов");
  const w = createWorkspace({ salesord_h: [], salesord_p: [] }, "BASE");
  w.operations = [
    {
      plant: "KS",
      start: "2027-03-31T23:00",
      end: "2027-04-01T02:00",
    } as (typeof w.operations)[number],
  ];
  assert.deepEqual(dailyWorkload(w, s), [{ day: "2027-04-01", hours: 2 }]);
  assert.deepEqual(dailyWorkload(w, { ...s, plant: "MN" }), []);
});
const network: Data = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
test("Live demo uses real constraints, preserves D104 and cannot double reserve; service is calculated not seeded", () => {
  const original = createWorkspace(network, "BASE"),
    before = structuredClone(original);
  const w = loadDemoPortfolio(network, original);
  assert.deepEqual(original, before);
  assert.equal(w.orders.filter((o) => o.id.startsWith("DEMO-")).length, 7);
  assert.equal(w.orders.find((o) => o.id === "D-104")?.status, "REQUEST");
  assert.ok(w.operations.length > 50);
  assert.deepEqual(checkWorkspace(network, w, "network"), []);
  const score = service(network, w, s);
  assert.equal(score.total, 7);
  assert.equal(
    score.good,
    score.rows.filter(
      (r) =>
        r.order.lines.length &&
        r.order.lines.every(
          (l) =>
            l.forecast &&
            Math.abs(Date.parse(l.forecast) - Date.parse(r.order.requested)) <=
              7 * 86400000,
        ),
    ).length,
  );
  assert.equal(score.atRisk, score.total - score.good);
  assert.ok(Math.abs(score.rate! - (score.good / 7) * 100) < 1e-8);
  const frozen = structuredClone(w);
  assert.throws(() => loadDemoPortfolio(network, w), /уже загружен/);
  assert.deepEqual(w, frozen);
});
test("Failed demo loading is atomic and scenarios are explicitly isolated", () => {
  const original = createWorkspace(network, "BASE"),
    before = structuredClone(original);
  const noQuota = { ...network, published_quotas: [] };
  assert.throws(() => loadDemoPortfolio(noQuota, original), /не загружен/);
  assert.deepEqual(original, before);
  assert.throws(
    () => loadDemoPortfolio(network, createWorkspace(network, "TM_RESTART")),
    /базовым профилем мощностей/,
  );
});

test("Active-portfolio OTIF includes proposals and unchecked requests without falsifying commitment status", () => {
  const w = createWorkspace({ salesord_h: [], salesord_p: [] }, "BASE");
  const request = {
    ...order("PROPOSAL"),
    status: "REQUEST" as const,
    lines: [],
    aatpProposal: { lines: order("P").lines } as any,
  };
  w.orders = [
    order("ACCEPTED"),
    request,
    { ...request, id: "UNCHECKED", aatpProposal: undefined },
  ];
  const active = service(d, w, s, "active");
  assert.equal(active.total, 3);
  assert.equal(active.good, 2);
  assert.equal(active.unchecked, 1);
  assert.ok(Math.abs(active.rate! - 200 / 3) < 1e-10);
  assert.equal(
    active.rows.find((r) => r.order.id === "PROPOSAL")!.order.status,
    "REQUEST",
  );
  assert.equal(service(d, w, s).total, 1);
});
