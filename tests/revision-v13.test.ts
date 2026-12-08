import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeResourceRuns,
  type ResourcePart,
} from "../src/model/resource-campaigns";
import { operationSelection } from "../src/model/gantt-selection";
import type { Operation } from "../src/model/types";
const part = (
  id: string,
  qty: number,
  key = "A",
  locked = false,
): ResourcePart => ({
  id,
  blockId: id,
  item: "WET",
  finalItem: id,
  qty,
  hours: qty / 10,
  recipe: { key, label: key },
  locked,
  setupBase: 0.2,
  assignments: [
    {
      needId: id,
      kind: "order",
      orderId: id,
      lineId: id,
      qty: qty / 2,
      due: "2027-01-31",
    },
  ],
});
test("V13: adjacent compatible cross-SKU runs merge, split at resource maximum, conserve original allocations and never reorder", () => {
  const input = [
    part("SKU1", 80),
    part("SKU2", 70),
    part("SKU3", 10, "B"),
    part("SKU4", 20),
  ];
  const before = structuredClone(input),
    runs = mergeResourceRuns(input, 100, 0.1, 0.3);
  assert.deepEqual(
    runs.map((r) => r.qty),
    [100, 50, 10, 20],
  );
  assert.deepEqual(
    runs.map((r) => r.reason),
    ["start", "limit", "change", "change"],
  );
  assert.deepEqual(
    runs.flatMap((r) => r.parts.map((p) => p.id)),
    ["SKU1", "SKU2", "SKU2", "SKU3", "SKU4"],
  );
  assert.equal(runs[0].parts.length, 2);
  for (const p of input) {
    const parts = runs.flatMap((r) => r.parts).filter((x) => x.id === p.id);
    assert.ok(Math.abs(parts.reduce((s, x) => s + x.qty, 0) - p.qty) < 1e-8);
    assert.ok(
      Math.abs(parts.reduce((s, x) => s + x.hours, 0) - p.hours) < 1e-8,
    );
    assert.ok(
      Math.abs(
        parts.reduce((s, x) => s + x.assignments[0].qty, 0) -
          p.assignments[0].qty,
      ) < 1e-8,
    );
  }
  assert.deepEqual(input, before);
  assert.ok(Math.abs(runs[0].setupHours - 0.3) < 1e-8);
  assert.equal(runs[1].setupHours, 0.5);
});
test("V13: locked boundaries do not reset max-volume counter or add fictitious recipe changes", () => {
  const runs = mergeResourceRuns(
    [part("a", 80, "A", true), part("b", 70)],
    100,
  );
  assert.deepEqual(
    runs.map((r) => r.qty),
    [80, 20, 50],
  );
  assert.deepEqual(
    runs.map((r) => r.reason),
    ["start", "boundary", "limit"],
  );
  assert.equal(runs[1].setupHours, 0);
  assert.throws(() => mergeResourceRuns([part("a", 1)], 0));
});
test("V13: order highlighting includes every dependency and downstream operation without fanning out through shared ancestors", () => {
  const op = (id: string, dependencies: string[] = [], predecessor = "") =>
    ({ id, dependencies, predecessor }) as Operation;
  const ops = [
    op("raw"),
    op("shared", ["raw"]),
    op("sibling", ["shared"]),
    op("other"),
    op("selected", ["shared", "other"]),
    op("pack", [], "selected"),
  ];
  assert.deepEqual(
    [...operationSelection(ops, (o) => o.id === "selected")].sort(),
    ["other", "pack", "raw", "selected", "shared"],
  );
  assert.equal(operationSelection(ops, () => false).size, 0);
});
