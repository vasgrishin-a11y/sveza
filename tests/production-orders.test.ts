import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createProductionOrder,
  productionSignature,
} from "../src/model/production-orders";
import { type Workspace, type Operation, type Data } from "../src/model/types";
const d = {
  item: [
    { item: "VENEER", baseuom: "M3" },
    { item: "PLY", baseuom: "M3" },
  ],
} as Data;
const op = (id: string, item: string, qty: number, predecessor = "") =>
  ({
    id,
    item,
    qty,
    predecessor,
    dependencies: predecessor ? [predecessor] : [],
    plant: "KS",
    res: id,
    pool: id,
    start: "2027-01-02T01:00",
    end: "2027-01-02T02:00",
    batch: "B",
    order: "C",
    name: id,
    setup: 0,
    rate: 1,
    fixed: false,
    input: "",
    sourceRows: "test",
    materialDate: "2027-01-01T00:00",
  }) as Operation;
function fixture() {
  return {
    operations: [op("V", "VENEER", 50), op("P", "PLY", 100, "V")],
    supplyFlows: [
      {
        id: "raw",
        from: "KS_RM",
        to: "V",
        source: "stock",
        item: "LOG",
        loc: "KS_RM",
        qty: 150,
        unit: "M3",
        available: "2027-01-01T00:00",
        needed: "2027-01-02T01:00",
      },
      {
        id: "semi",
        from: "V",
        to: "P",
        source: "production",
        item: "VENEER",
        loc: "KS_WIP",
        qty: 50,
        unit: "M3",
        available: "2027-01-02T02:00",
        needed: "2027-01-02T02:00",
      },
    ],
    productionOrders: [],
    journal: [],
    revision: 0,
  } as unknown as Workspace;
}
test("release from a downstream stage preserves ratios, upstream chain and raw linkage without changing production", () => {
  const w = fixture(),
    snapshot = JSON.stringify(w),
    next = createProductionOrder(d, w, "P", 40),
    p = next.productionOrders![0];
  assert.equal(p.qty, 40);
  assert.deepEqual(p.requirements, [
    { operationId: "P", qty: 40 },
    { operationId: "V", qty: 20 },
  ]);
  assert.equal(p.materials[0].qty, 60);
  assert.deepEqual(next.operations, w.operations);
  assert.deepEqual(next.supplyFlows, w.supplyFlows);
  assert.equal(JSON.stringify(w), snapshot);
});
test("previously released upstream production is linked, not released or reserved twice", () => {
  const first = createProductionOrder(d, fixture(), "V", 50),
    second = createProductionOrder(d, first, "P", 100),
    p = second.productionOrders![1];
  assert.deepEqual(p.operations, [{ operationId: "P", qty: 100 }]);
  assert.equal(p.materials.length, 0);
  assert.deepEqual(p.linkedOrders, [first.productionOrders![0].id]);
  assert.equal(p.requirements.find((r) => r.operationId === "V")!.qty, 50);
  assert.throws(() => createProductionOrder(d, second, "P", 1), /уже включён/);
});
test("release rejects bad quantities, cycles and conflicted what-if schedules; source/material edits invalidate the signature", () => {
  const w = fixture(),
    signature = productionSignature(w, ["P", "V"]);
  for (const qty of [0, -1, NaN, Infinity, 101])
    assert.throws(() => createProductionOrder(d, w, "P", qty));
  assert.throws(() => createProductionOrder(d, w, "missing", 1), /не найдена/);
  w.planningIssues = ["overlap"];
  assert.throws(() => createProductionOrder(d, w, "P", 1), /конфликты/);
  delete w.planningIssues;
  w.supplyFlows![0].qty += 1;
  assert.notEqual(productionSignature(w, ["P", "V"]), signature);
  w.operations[0].predecessor = "P";
  assert.throws(() => createProductionOrder(d, w, "P", 1), /Цикл/);
});
