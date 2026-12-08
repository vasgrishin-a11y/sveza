import { buildCampaigns } from "../src/model/campaigns";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData } from "../src/model/business-data";
import {
  initialBusiness,
  calculateBusiness,
} from "../src/model/business-engine";
import { sum, type Data } from "../src/model/types";
import { metrics, resourceLoads, service } from "../src/model/analytics";
import { presentation, isApproved } from "../src/model/presentation";
import { inventoryAging } from "../src/model/inventory-analytics";
import { checkPlan } from "../src/model/ibp";
import { migrateWorkspaces } from "../src/store";
import { compareValues, csvValue } from "../src/ui/table-tools";
import { quantityFactor } from "../src/model/presentation";
import { plantSlice, plantData } from "../src/model/plant-selection";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
) as Data;
const d = businessData(raw),
  w = buildCampaigns(d, initialBusiness(d), "2027-01"),
  p = w.plan!;
test("Display units preserve the product universe, ruble economics, physical hours and service population", () => {
  const original = JSON.stringify(w);
  for (const group of ["ALL", "PLY", "CHIP", "BIO"])
    for (const plant of ["ALL", "KS"]) {
      const views = (["M3", "T"] as const).map((unit) => {
        const v = presentation(d, w, unit),
          s = {
            month: "2027-01",
            months: ["2027-01", "2027-03"],
            plant,
            group,
            unit,
          };
        return {
          m: metrics(v.d, v.w.plan!, s),
          l: resourceLoads(v.d, v.w.plan!, s),
          s: service(v.d, v.w, s),
          v,
        };
      });
      for (const key of ["revenue", "margin", "marginRate"] as const)
        assert.ok(
          Math.abs((views[0].m[key] || 0) - (views[1].m[key] || 0)) < 0.01,
          key,
        );
      assert.equal(views[0].s.total, views[1].s.total);
      assert.equal(views[0].s.good, views[1].s.good);
      assert.equal(
        sum(views[0].l, (r) => r.used),
        sum(views[1].l, (r) => r.used),
      );
      assert.equal(
        views[0].v.w.plan!.allocations.length,
        views[1].v.w.plan!.allocations.length,
      );
      assert.deepEqual(checkPlan(views[0].v.w.plan!), []);
      assert.deepEqual(checkPlan(views[1].v.w.plan!), []);
    }
  assert.equal(JSON.stringify(w), original);
});
test("Wish profile is 30%, 15%, 5% of demand and accepted commitments are a finite subset, zero after the three-month horizon", () => {
  for (let i = 1; i <= 12; i++)
    for (const unit of ["M3", "T"]) {
      const month = "2027-" + String(i).padStart(2, "0"),
        firm = sum(
          w.orders.filter(
            (o) =>
              o.id.startsWith("ЗК-") &&
              o.requested.startsWith(month) &&
              d.item.find((x) => x.item === o.item)?.baseuom === unit,
          ),
          (o) => o.qty,
        ),
        demand = sum(
          p.demand.filter((r) => r.month === month && r.unit === unit),
          (r) => r.requested,
        );
      assert.ok(
        Math.abs(firm / demand - ([0.3, 0.15, 0.05][i - 1] || 0)) < 0.001,
      );
    }
});
test("Stocks roll across months, include genuine DC buffers, vary against norms, and FIFO cohorts reconcile", () => {
  assert.deepEqual(checkPlan(p), []);
  const aging = inventoryAging(p);
  for (const r of p.materials) {
    const a = aging.find(
      (a) => a.month === r.month && a.loc === r.loc && a.item === r.item,
    )!;
    assert.ok(Math.abs(a.fresh + a.slow + a.obsolete - r.closing) < 0.003);
    assert.ok(a.obsolete >= 0);
    const prev = p.materials.find(
      (x) =>
        x.loc === r.loc &&
        x.item === r.item &&
        Number(x.month.slice(5)) === Number(r.month.slice(5)) - 1,
    );
    if (prev) assert.ok(Math.abs(prev.closing - r.opening) < 0.001);
  }
  // V15 intentionally raises physical stock above the old plant BP. Compare
  // actual buffers against their explicit normative targets, not old fixtures.
  const ratios = p.materials
    .filter((r) => d.item.find((i) => i.item === r.item)?.itemtype === "FG")
    .flatMap((r) => {
      const policy = d.inventory_policy.find(
        (q) => q.month === r.month && q.loc === r.loc && q.item === r.item,
      );
      const target = Number(policy?.norm_target_qty);
      return target > 0 ? [r.closing / target] : [];
    });
  assert.ok(ratios.some((v) => v > 1.02));
  assert.ok(ratios.some((v) => v < 0.98));
  assert.ok(ratios.every((v) => Number.isFinite(v) && v >= 0));
  const dc = p.materials.filter((r) => r.loc.startsWith("W_") && r.closing > 0);
  assert.ok(dc.length > 0);
  assert.ok(dc.some((r) => Math.abs(r.receipts - r.consumed) > 0.1));
  assert.ok(dc.every((r) => r.closing > 0));
});
test("Deficit diagnostics use physical distribution capacity or economic rejection, never customer receiving slots", () => {
  assert.ok(
    p.demand.some((r) => r.constraints?.some((c) => c.kind === "margin")),
  );
  assert.ok(
    p.demand.some((r) =>
      r.constraints?.some(
        (c) => c.kind === "logistics" && c.object.startsWith("DISPATCH_"),
      ),
    ),
  );
  assert.ok(p.demand.every((r) => !r.reason.includes("приёмки покупателя")));
  const high = structuredClone(w);
  high.config.priceFactor = 3;
  const next = calculateBusiness(d, high);
  const before = sum(
      p.demand.filter((r) => r.item === "UVLASER" && r.customer === "C012"),
      (r) => r.covered,
    ),
    after = sum(
      next.plan!.demand.filter(
        (r) => r.item === "UVLASER" && r.customer === "C012",
      ),
      (r) => r.covered,
    );
  assert.ok(after > before);
});
test("Approval belongs to one calculation and is invalidated by recalculation", () => {
  assert.equal(isApproved(w), false);
  const approved = structuredClone(w);
  approved.approvedCalculation = approved.calculatedAt;
  assert.equal(isApproved(approved), true);
  approved.config.priceFactor = 1.02;
  const next = calculateBusiness(d, approved);
  assert.equal(isApproved(next), false);
});
test("Multi-plant views retain only selected physical resources and allocations without mutating the workspace", () => {
  const slice = plantSlice(w, ["KS", "UR"], d);
  assert.ok(slice.plan!.rows.every((r) => ["KS", "UR"].includes(r.plant)));
  assert.ok(
    slice.plan!.allocations.every((r) => ["KS", "UR"].includes(r.plant)),
  );
  assert.ok(slice.operations.every((r) => ["KS", "UR"].includes(r.plant)));
  assert.ok(w.operations.some((r) => !["KS", "UR"].includes(r.plant)));
  assert.deepEqual(slice.plan!.selectedPlants, ["KS", "UR"]);
});

test("Projected campaigns, orders and monthly summaries convert quantities without touching hours, money or native state", () => {
  for (const target of ["M3", "T"] as const) {
    const v = presentation(d, w, target).w;
    for (const o of w.operations) {
      const x = v.operations.find((x) => x.id === o.id)!;
      const factor = quantityFactor(d, o.item, target);
      assert.ok(Math.abs(x.qty - o.qty * factor) < 0.0001);
      assert.equal(x.setup, o.setup);
      assert.equal(x.end, o.end);
      assert.ok(Math.abs(x.qty / x.rate - o.qty / o.rate) < 0.0001);
    }
    for (const c of w.campaigns || []) {
      const x = v.campaigns!.find((x) => x.id === c.id)!;
      assert.ok(
        Math.abs(
          x.scheduled - c.scheduled * quantityFactor(d, c.item, target),
        ) < 0.0001,
      );
    }
    for (const [month, program] of Object.entries(w.campaignPrograms || {})) {
      assert.equal(
        sum(
          v.campaignPrograms![month].summaries || [],
          (s) => s.setupCost || 0,
        ),
        sum(program.summaries || [], (s) => s.setupCost || 0),
      );
    }
  }
});
test("Plant subsets own an additive, continuous share of pooled DC stock and safety policy; money remains unit-invariant", () => {
  const plants = d.loc.filter((l) => l.loc_type === "PLANT").map((l) => l.loc);
  const slices = plants.map((plant) => plantSlice(w, [plant], d).plan!);
  for (const r of p.materials.filter(
    (r) =>
      r.loc.startsWith("W_") &&
      p.allocations.some((a) => a.item === r.item && a.path.includes(r.loc)),
  )) {
    const parts = slices.map(
      (plan) =>
        plan.materials.find(
          (x) => x.loc === r.loc && x.item === r.item && x.month === r.month,
        )!,
    );
    for (const key of [
      "opening",
      "receipts",
      "produced",
      "consumed",
      "closing",
    ] as const)
      assert.ok(Math.abs(sum(parts, (x) => x[key]) - r[key]) < 0.001);
  }
  const selected = ["KS", "UR"],
    slice = plantSlice(w, selected, d),
    viewData = plantData(d, p, selected);
  assert.deepEqual(checkPlan(slice.plan!), []);
  const values = (["M3", "T"] as const).map((unit) => {
    const v = presentation(viewData, slice, unit);
    return metrics(v.d, v.w.plan!, {
      month: "2027-01",
      plant: "ALL",
      group: "ALL",
      unit,
    });
  });
  assert.equal(values[0].revenue, values[1].revenue);
});
test("Legacy workspace migration preserves version IDs, parameters, approvals history and immutable promises; approval is not current", () => {
  const original = JSON.stringify(w),
    old = { "CASE-A": w, "CASE-B": structuredClone(w) },
    migrated = migrateWorkspaces(old);
  assert.deepEqual(Object.keys(migrated), Object.keys(old));
  for (const id of Object.keys(old) as (keyof typeof old)[]) {
    assert.deepEqual(migrated[id].orders, old[id].orders);
    assert.deepEqual(migrated[id].config, old[id].config);
    assert.deepEqual(migrated[id].versions, old[id].versions);
    assert.equal(migrated[id].meta!.caseId, id);
    assert.ok(migrated[id].needsRecalculation);
    assert.ok(!isApproved(migrated[id]));
  }
  assert.equal(JSON.stringify(w), original);
});
test("Analytical table sorting uses typed numbers and dates, and CSV escapes spreadsheet formulas", () => {
  assert.ok(compareValues("1 200,5", "95,3") > 0);
  assert.ok(compareValues("10.01.2027", "02.02.2027") < 0);
  assert.ok(compareValues("Декабрь 2027", "Январь 2027") > 0);
  assert.ok(compareValues("Ресурс 2", "Ресурс 10") < 0);
  assert.equal(csvValue("=1+1"), '"\'=1+1"');
  assert.equal(csvValue("-12,5"), '"-12,5"');
});
