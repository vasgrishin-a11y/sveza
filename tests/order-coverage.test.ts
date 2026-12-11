import { test } from "node:test";
import assert from "node:assert/strict";
import { placedOrderCoverage } from "../src/model/analytics";
import { calculatedOrderCoverage } from "../src/model/order-coverage";
import { unconfirmedShortageCaps } from "../src/model/shortage-scope";
import { presentation } from "../src/model/presentation";
import {
  defaults,
  type Allocation,
  type Data,
  type DemandResult,
  type Order,
  type Workspace,
} from "../src/model/types";

const d: Data = {
  production_cost_input: [],
  purchase_price_input: [],
  comp_req_sp: [],
  sales_price_input: [],
  transport_cost_input: [],
  item: [{ item: "SKU", itemgroup: "PLY", baseuom: "M3" }],
  product_hierarchy: [{ item: "SKU", tonnes_per_m3: "0.5" }],
};
const slice = {
  month: "2027-01",
  plant: "ALL",
  group: "ALL",
  unit: "M3" as const,
};
const allocation = (
  qty: number,
  patch: Partial<Allocation> = {},
): Allocation => ({
  qty,
  month: "2027-01",
  item: "SKU",
  customer: "C",
  segment: "S",
  plant: "KS",
  source: "",
  path: [],
  cost: qty * 5,
  margin: qty * 5,
  ...patch,
});
const order = (id: string, qty: number, patch: Partial<Order> = {}): Order => ({
  id,
  qty,
  requested: "2027-01-20",
  item: "SKU",
  customer: "C",
  segment: "S",
  status: "REQUEST",
  lines: [],
  revision: 0,
  split: true,
  multiplant: true,
  forecastConsumption: false,
  startFrom: "veneer",
  ...patch,
});
const demand = (
  id: string,
  requested: number,
  covered: number,
  patch: Partial<DemandResult> = {},
): DemandResult => ({
  id,
  requested,
  covered,
  month: "2027-01",
  item: "SKU",
  customer: "C",
  segment: "S",
  unit: "M3",
  allocations: covered ? [allocation(covered)] : [],
  reason: "",
  ...patch,
});
function workspace(): Workspace {
  const config = { ...defaults("BASE"), month: "2027-01" };
  return {
    mode: "network",
    scenario: "BASE",
    config,
    versions: [],
    orders: [order("R1", 80), order("R2", 60)],
    operations: [],
    reservations: [],
    downs: [],
    journal: [],
    revision: 0,
    plan: {
      id: "p",
      config,
      allocations: [allocation(100)],
      demand: [demand("D", 300, 100)],
      rows: [],
      materials: [],
      loads: [],
      warnings: [],
      margin: 500,
      revenue: 1000,
    },
  };
}

test("unapproved requests use calculated allocations once, independent of saved coverage and promises", () => {
  const w = workspace(),
    before = structuredClone(w);
  assert.deepEqual(placedOrderCoverage(d, w, slice), {
    requested: 140,
    covered: 100,
    rate: (100 / 140) * 100,
  });
  const rows = calculatedOrderCoverage(w.plan, w.orders);
  assert.deepEqual(
    rows.map((r) => r.covered),
    [80, 20],
  );
  assert.deepEqual(w, before);
  const alternative = structuredClone(w);
  alternative.plan!.allocations = [allocation(30)];
  assert.equal(placedOrderCoverage(d, alternative, slice).covered, 30);
  assert.equal(placedOrderCoverage(d, alternative, slice).requested, 140);
  alternative.orders.forEach((o) => {
    o.status = "CONFIRMED";
    o.ibpCoverage = [{ plant: "KS", month: "2027-01", qty: 999 }];
  });
  assert.equal(placedOrderCoverage(d, alternative, slice).covered, 30);
});

test("cancelled/shipped excluded; month, customer, SKU, segment, group and supply site are respected", () => {
  const w = workspace();
  w.orders.push(
    order("X", 999, { status: "CANCELLED" }),
    order("Y", 999, { status: "SHIPPED" }),
    order("FEB", 20, { requested: "2027-02-01" }),
  );
  w.plan!.allocations.push(
    allocation(999, { segment: "OTHER" }),
    allocation(999, { customer: "OTHER" }),
    allocation(999, { item: "OTHER" }),
    allocation(20, { month: "2027-02" }),
  );
  assert.equal(placedOrderCoverage(d, w, slice).covered, 100);
  assert.equal(placedOrderCoverage(d, w, slice).requested, 140);
  assert.deepEqual(placedOrderCoverage(d, w, { ...slice, plant: "UR" }), {
    requested: 140,
    covered: 0,
    rate: 0,
  });
  assert.equal(
    placedOrderCoverage(d, w, { ...slice, months: ["2027-01", "2027-02"] })
      .covered,
    120,
  );
  assert.equal(
    placedOrderCoverage(d, w, { ...slice, group: "BIO" }).rate,
    null,
  );
  delete w.plan;
  assert.equal(placedOrderCoverage(d, w, slice).covered, 0);
});

test("plant contribution retains network denominator and supports presentation unit conversion", () => {
  const w = workspace();
  w.plan!.allocations = [allocation(40), allocation(60, { plant: "UR" })];
  assert.equal(
    placedOrderCoverage(d, w, { ...slice, plant: "KS" }).covered,
    40,
  );
  assert.equal(
    placedOrderCoverage(d, w, { ...slice, plant: "UR" }).covered,
    60,
  );
  // Presentation needs only model tables present in this deliberately minimal fixture.
  const view = presentation(d, w, "T");
  const result = placedOrderCoverage(view.d, view.w, { ...slice, unit: "T" });
  assert.equal(result.requested, 70);
  assert.equal(result.covered, 50);
});

test("all-unconfirmed caps only unfilled request volume; commitments first; duplicate demand rows never multiply it", () => {
  const w = workspace();
  w.orders = [
    order("R", 80),
    order("COMMIT", 60, { status: "CONFIRMED" }),
    order("CANCEL", 999, { status: "CANCELLED" }),
    order("SHIPPED", 999, { status: "SHIPPED" }),
  ];
  w.plan!.demand = [
    demand("D1", 125, 100),
    demand("D2", 100, 0),
    demand("FORECAST", 500, 0, { segment: "FREE" }),
  ];
  assert.deepEqual(
    calculatedOrderCoverage(w.plan, w.orders).map((r) => [
      r.order.id,
      r.covered,
    ]),
    [
      ["COMMIT", 60],
      ["R", 40],
    ],
  );
  assert.deepEqual(
    [...unconfirmedShortageCaps(d, w, slice)],
    [
      ["2027-01|D1", 125],
      ["2027-01|D2", 15],
    ],
  );
  // Checkboxes deliberately point elsewhere: this mode must not depend on them.
  w.shortageSelection = ["2027-01|FORECAST"];
  assert.equal(unconfirmedShortageCaps(d, w, slice).size, 2);
  assert.equal(
    unconfirmedShortageCaps(d, w, { ...slice, month: "2027-02" }).size,
    0,
  );
  assert.equal(
    unconfirmedShortageCaps(d, w, { ...slice, group: "BIO" }).size,
    0,
  );
  assert.equal(
    unconfirmedShortageCaps(d, w, { ...slice, items: ["OTHER"] }).size,
    0,
  );
  w.plan!.demand.forEach((r) => {
    r.constraints = [
      {
        kind: "capacity",
        object: "R",
        plant: "KS",
        required: 1,
        available: 0,
        unit: "h",
      },
    ];
  });
  assert.equal(
    unconfirmedShortageCaps(d, w, { ...slice, plant: "UR" }).size,
    0,
  );
  w.orders = w.orders.filter((o) => o.status !== "REQUEST");
  assert.equal(unconfirmedShortageCaps(d, w, slice).size, 0);
});
