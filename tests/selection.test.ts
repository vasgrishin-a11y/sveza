import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData } from "../src/model/business-data";
import { calculateBusiness } from "../src/model/business-engine";
import { createWorkspace } from "../src/model/orders";
import { defaults, type Data, sum } from "../src/model/types";
import { metrics, resourceLoads, service } from "../src/model/analytics";
import {
  selectedMonths,
  MONTHS,
  inPeriod,
  closingStock,
} from "../src/model/selection";
import { networkFlows } from "../src/model/network";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
) as Data;
const d = businessData(raw);
const w = createWorkspace(d, "BASE");
w.orders = [];
w.config = { ...defaults("BASE"), month: "2027-01", horizon: "year" };
const p = calculateBusiness(d, w).plan!;
test("Multi-period metrics are additive for flows and finance, closing inventory is only the last selected snapshot", () => {
  const s = {
    month: "2027-01",
    plant: "ALL",
    group: "ALL",
    unit: "M3" as const,
  };
  const jan = metrics(d, p, s),
    mar = metrics(d, p, { ...s, month: "2027-03" }),
    both = metrics(d, p, { ...s, months: ["2027-03", "2027-01", "2027-01"] });
  for (const k of [
    "production",
    "shipments",
    "requested",
    "covered",
    "revenue",
    "margin",
  ] as const)
    assert.ok(Math.abs(both[k] - jan[k] - mar[k]) < 0.001, k);
  assert.equal(both.stock, mar.stock);
  assert.ok(
    Math.abs(both.coverage! - (100 * both.covered) / both.requested) < 0.001,
  );
  assert.deepEqual(
    selectedMonths({ ...s, months: ["BAD", "2027-03", "2027-01", "2027-03"] }),
    ["2027-01", "2027-03"],
  );
  assert.equal(selectedMonths({ ...s, months: MONTHS }).length, 12);
  assert.equal(
    closingStock(
      [
        { month: "2027-01", closing: 10 },
        { month: "2027-03", closing: 5 },
      ],
      { month: s.month, months: ["2027-01", "2027-03"] },
    ),
    5,
  );
});
test("Schematic route quantities reconcile to filtered allocations, including direct flows and every DC edge", () => {
  for (const group of ["ALL", "PLY", "BIO"])
    for (const plant of ["ALL", "KS", "UR"])
      for (const analyticsUnit of ["M3", "T"] as const) {
        const s = {
          month: "2027-01",
          months: ["2027-01", "2027-03"],
          plant,
          group,
          analyticsUnit,
        };
        const graph = networkFlows(d, p, s);
        const aa = p.allocations.filter(
          (a) =>
            inPeriod(a.month, s) &&
            (plant === "ALL" || a.plant === plant) &&
            d.item.find((i) => i.item === a.item)?.baseuom === analyticsUnit &&
            (group === "ALL" ||
              d.item.find((i) => i.item === a.item)?.itemgroup === group),
        );
        assert.ok(Math.abs(graph.total - sum(aa, (a) => a.qty)) < 0.0001);
        assert.ok(
          Math.abs(graph.total - sum(graph.routes, (r) => r.qty)) < 0.0001,
        );
        for (const edge of graph.edges) {
          const expected = sum(
            graph.routes.filter((r) =>
              r.path.some(
                (id, i) => id === edge.from && r.path[i + 1] === edge.to,
              ),
            ),
            (r) => r.qty,
          );
          const replenished = sum(
            p.replenishments?.filter(
              (r) =>
                inPeriod(r.month, s) &&
                (plant === "ALL" || r.plant === plant) &&
                r.from.replace(/_FG$/, "") === edge.from &&
                r.to === edge.to &&
                d.item.find((i) => i.item === r.item)?.baseuom ===
                  analyticsUnit &&
                (group === "ALL" ||
                  d.item.find((i) => i.item === r.item)?.itemgroup === group),
            ) || [],
            (r) => r.qty,
          );
          assert.ok(Math.abs(edge.qty - expected - replenished) < 0.0001);
        }
        if (plant === "ALL")
          for (const node of graph.nodes.filter((n) => n.type === "3PL")) {
            const change = sum(
              p.materials.filter(
                (r) =>
                  inPeriod(r.month, s) &&
                  r.loc === node.id &&
                  r.unit === analyticsUnit &&
                  (group === "ALL" ||
                    d.item.find((i) => i.item === r.item)?.itemgroup === group),
              ),
              (r) => r.closing - r.opening,
            );
            assert.ok(Math.abs(node.incoming - node.outgoing - change) < 0.005);
          }
      }
});
test("Physical workload filters select relevant pools but do not relabel other products hours as the selected contribution", () => {
  const full = resourceLoads(d, p, { month: "2027-01", plant: "ALL" }),
    bio = resourceLoads(d, p, {
      month: "2027-01",
      months: ["2027-01", "2027-02"],
      plant: "ALL",
      group: "BIO",
      unit: "T",
    });
  assert.ok(bio.length > 0);
  assert.ok(bio.every((r) => r.selectedUsed <= r.used + 0.001));
  assert.ok(bio.some((r) => r.selectedUsed < r.used - 0.1));
  assert.ok(full.every((r) => r.used <= r.available + 0.001));
  const details = sum(
    p.loadDetails!.filter((r) => r.month === "2027-01"),
    (r) => r.used,
  );
  assert.ok(Math.abs(details - sum(full, (r) => r.used)) < 0.02);
});
test("Distribution fleet capacities are hard constraints: loosening them changes actual covered demand and allocations, not a presentation percentage", () => {
  const raw2 = structuredClone(raw);
  raw2.distribution_capacity = raw2.distribution_capacity.map((r) => ({
    ...r,
    available_qty: String(Number(r.available_qty) * 2),
  }));
  const d2 = businessData(raw2),
    p2 = calculateBusiness(d2, w).plan!;
  const before = metrics(d, p, {
      month: "2027-01",
      plant: "ALL",
      group: "BIO",
      unit: "T",
    }),
    after = metrics(d2, p2, {
      month: "2027-01",
      plant: "ALL",
      group: "BIO",
      unit: "T",
    });
  assert.ok(after.covered > before.covered);
  for (const r of d.distribution_capacity) {
    const qty = sum(
      p.allocations.filter((a) => a.month === r.month && a.item === r.item),
      (a) => a.qty,
    );
    assert.ok(qty <= Number(r.available_qty) + 0.001);
  }
});
test("Monthly and daily calendars agree for every resource and scenario and never exceed physical line-day capacity", () => {
  const daily = new Map<string, number>();
  for (const r of d.daily_calendar) {
    const key = [r.scenario, r.date.slice(0, 7), r.res].join("|");
    daily.set(key, (daily.get(key) || 0) + Number(r.available_hours));
    const n = Math.max(
      1,
      Number(
        d.capacity_model_notes.find((n) => n.res === r.res)
          ?.equivalent_parallel_units,
      ) || 1,
    );
    assert.ok(Number(r.available_hours) <= 24 * n + 0.001);
  }
  for (const r of d.rescapacity) {
    const k = [r.scenario, r.date.slice(0, 7), r.res].join("|");
    assert.ok(
      Math.abs((daily.get(k) || 0) - Number(r.netavailbucketcapacity)) < 0.001,
      k,
    );
  }
});

test("Scenario maintenance deltas survive calibrated source capacities", () => {
  const cap = (scenario: string, month: string, res: string) =>
    Number(
      d.rescapacity.find(
        (r) =>
          r.scenario === scenario && r.date.startsWith(month) && r.res === res,
      )!.netavailbucketcapacity,
    );
  const original = (scenario: string) =>
    Number(
      raw.rescapacity.find(
        (r) =>
          r.scenario === scenario &&
          r.date.startsWith("2027-04") &&
          r.res === "KS_LAM",
      )!.netavailbucketcapacity,
    );
  assert.ok(
    cap("LAM_OUTAGE", "2027-04", "KS_LAM") < cap("BASE", "2027-04", "KS_LAM"),
  );
  assert.ok(
    Math.abs(
      cap("LAM_OUTAGE", "2027-04", "KS_LAM") /
        cap("BASE", "2027-04", "KS_LAM") -
        original("LAM_OUTAGE") / original("BASE"),
    ) < 0.00001,
  );
});
