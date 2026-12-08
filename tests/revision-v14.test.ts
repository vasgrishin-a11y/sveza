import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData } from "../src/model/business-data";
import { initialBusiness, coverAllDemand } from "../src/model/business-engine";
import { monthlyOrderCoverage } from "../src/model/ibp-confirmation";
import {
  resetConfirmations,
  runPortfolioAATP,
} from "../src/model/portfolio-aatp";
import { inventoryAging } from "../src/model/inventory-analytics";
import { inventoryMetrics } from "../src/model/inventory-metrics";
import { stockProgram } from "../src/model/stock-program";
import { publishPlan } from "../src/model/orders";
import { checkPlan } from "../src/model/ibp";
import {
  sum,
  type Data,
  type Plan,
  type Order,
  type Material,
  type Workspace,
} from "../src/model/types";
const raw: Data = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
const d = businessData(raw);
let base: Workspace;
const get = () => (base ??= initialBusiness(d));
test("V14: initial portfolio is requests; recovery movements conserve balances, stock continuity and eliminate >180 days by April", () => {
  const w = get();
  assert.ok(w.orders.length > 100);
  assert.ok(w.orders.every((o) => o.status === "REQUEST" && !o.lines.length));
  assert.equal(w.approvedCalculation, undefined);
  assert.deepEqual(checkPlan(w.plan!), []);
  assert.ok(w.plan!.stockActions!.some((a) => a.writtenOff > 0));
  const aged = inventoryAging(w.plan!);
  assert.ok(
    aged.filter((a) => a.month >= "2027-04").every((a) => a.obsolete < 0.01),
  );
  for (const r of w.plan!.materials.filter((r) => r.month > "2027-01")) {
    const prior = w.plan!.materials.find(
      (x) =>
        x.item === r.item &&
        x.loc === r.loc &&
        Number(x.month.slice(5)) === Number(r.month.slice(5)) - 1,
    );
    if (prior) assert.ok(Math.abs(prior.closing - r.opening) < 0.001);
  }
});
test("V14: monthly IBP coverage consumes customer/SKU/month buckets only once, not every order against the same bucket", () => {
  const p = {
    allocations: [
      { month: "2027-01", plant: "KS", item: "FK", customer: "C1", qty: 10 },
    ],
  } as Plan;
  const orders = [
    {
      id: "1",
      status: "REQUEST",
      qty: 7,
      item: "FK",
      customer: "C1",
      requested: "2027-01-10",
    },
    {
      id: "2",
      status: "REQUEST",
      qty: 7,
      item: "FK",
      customer: "C1",
      requested: "2027-01-11",
    },
    {
      id: "3",
      status: "REQUEST",
      qty: 2,
      item: "FK",
      customer: "C2",
      requested: "2027-01-11",
    },
  ] as Order[];
  const result = monthlyOrderCoverage(p, orders);
  assert.equal(
    sum(result.get("1")!, (x) => x.qty),
    7,
  );
  assert.equal(
    sum(result.get("2")!, (x) => x.qty),
    3,
  );
  assert.deepEqual(result.get("3"), []);
});
test("V14: monthly metrics count external network flow once and use object consumption when narrowed", () => {
  const rows = [
    {
      month: "2027-01",
      opening: 100,
      closing: 100,
      consumed: 200,
      item: "FK",
      loc: "KS_FG",
    },
    {
      month: "2027-01",
      opening: 50,
      closing: 50,
      consumed: 100,
      item: "FK",
      loc: "W_C",
    },
  ] as Material[];
  const p = {
    allocations: [{ month: "2027-01", item: "FK", qty: 100 }],
  } as Plan;
  assert.equal(inventoryMetrics(p, rows, ["2027-01"], true).dio, 46.5);
  assert.equal(
    inventoryMetrics(p, rows.slice(1), ["2027-01"], false).dio,
    15.5,
  );
});
test("V14: recovery never resets age; liquidation and replenishment are explicit quantities", () => {
  const row = {
    month: "2027-04",
    loc: "KS_FG",
    item: "FK",
    unit: "M3",
    opening: 100,
    receipts: 0,
    produced: 0,
    consumed: 0,
    closing: 100,
  };
  const data = {
    inventory_policy: [
      { month: row.month, loc: row.loc, item: row.item, target_qty: "20" },
    ],
    sales_price_input: [{ item: "FK", price_rub_uom: "100" }],
  } as Data;
  const result = stockProgram(data, row, [{ age: 190, qty: 100 }]);
  assert.equal(result.action!.qty, 100);
  assert.equal(result.action!.receipt, 20);
  assert.equal(
    sum(result.cohorts, (c) => c.qty),
    20,
  );
  assert.equal(result.action!.sold + result.action!.writtenOff, 100);
});
test("V14: full coverage changes only current clone, retains technology and covers all demand with accounted external receipts if needed", () => {
  const w = get(),
    old = structuredClone(w.config),
    next = coverAllDemand(d, w);
  assert.deepEqual(w.config, old);
  assert.ok(next.config.fullDemand);
  assert.ok(next.plan!.demand.every((r) => r.requested - r.covered < 0.001));
  assert.deepEqual(checkPlan(next.plan!), []);
  assert.equal(next.meta!.caseId, w.meta!.caseId);
  assert.equal(next.approvedCalculation, undefined);
  assert.equal(d.res.length, businessData(raw).res.length);
});
test("V14: IBP approval alone never confirms calendar orders; AATP requires current approval; review creates no reservations", () => {
  const w = structuredClone(get());
  assert.throws(() => runPortfolioAATP(d, w), /утвердите/);
  const approved = publishPlan(d, w, w.plan!, true);
  assert.ok(approved.orders.every((o) => o.status === "REQUEST"));
  assert.ok(approved.orders.some((o) => o.ibpCoverage?.length));
  assert.ok(
    approved.orders
      .flatMap((o) => o.ibpCoverage || [])
      .every((l) => l.planVersion === approved.versions.at(-1)!.id),
  );
  const noCover = approved.orders[0];
  noCover.ibpCoverage = [];
  approved.orders = [noCover];
  const next = runPortfolioAATP(d, approved);
  assert.equal(next.orders[0].status, "REQUEST");
  assert.ok(next.orders[0].reviewReasons!.length);
  assert.equal(next.reservations.length, 0);
});
test("V14: separate reset commands keep approval/history or revoke it explicitly and never remove orders", () => {
  const w = publishPlan(d, structuredClone(get()), get().plan!, true),
    o = w.orders[0];
  o.status = "CONFIRMED";
  const versions = w.versions.length;
  const next = resetConfirmations(w);
  assert.equal(next.orders.length, w.orders.length);
  assert.equal(next.orders[0].status, "REQUEST");
  assert.equal(next.approvedCalculation, w.approvedCalculation);
  assert.ok(next.orders[0].ibpCoverage);
  const all = resetConfirmations(w, true);
  assert.equal(all.approvedCalculation, undefined);
  assert.equal(all.confirmationsRevoked, true);
  assert.equal(all.versions.length, versions);
  assert.ok(all.orders.every((o) => !o.ibpCoverage));
  assert.equal(w.orders[0].status, "CONFIRMED");
});

test("V14: a fully assured feasible order auto-confirms once, rerun reserves nothing twice, and partial shipment rollback preserves history", () => {
  const original = structuredClone(get());
  const order = original.orders.find((o) => o.id === "ЗК-01-0028")!;
  assert.ok(order);
  order.qty = 5;
  original.orders = [order];
  const approved = publishPlan(d, original, original.plan!, true);
  const next = runPortfolioAATP(d, approved);
  assert.equal(
    next.orders[0].status,
    "CONFIRMED",
    JSON.stringify(next.orders[0].reviewReasons),
  );
  assert.equal(
    sum(next.orders[0].lines, (l) => l.qty),
    5,
  );
  assert.ok(next.reservations.length > 0);
  const repeated = runPortfolioAATP(d, next);
  assert.deepEqual(repeated.operations, next.operations);
  assert.deepEqual(repeated.reservations, next.reservations);
  assert.deepEqual(repeated.orders, next.orders);
  const shipped = structuredClone(next);
  shipped.orders[0].lines[0].shipped = 2;
  const reset = resetConfirmations(shipped);
  const history = reset.orders.find((o) => o.id === order.id)!;
  const remainder = reset.orders.find((o) => o.id !== order.id)!;
  assert.equal(history.status, "SHIPPED");
  assert.equal(history.qty, 2);
  assert.equal(remainder.status, "REQUEST");
  assert.equal(remainder.qty, 3);
  assert.equal(
    sum(reset.orders, (o) => o.qty),
    5,
  );
  assert.ok(
    Math.abs(
      sum(reset.orders, (o) => sum(o.ibpCoverage || [], (l) => l.qty)) - 5,
    ) < 0.0001,
  );
  assert.deepEqual(reset.operations, shipped.operations);
  assert.deepEqual(resetConfirmations(reset).orders, reset.orders);
  const all = resetConfirmations(shipped, true);
  assert.equal(all.orders.find((o) => o.id === order.id)!.lines[0].shipped, 2);
  assert.equal(all.approvedCalculation, undefined);
});
