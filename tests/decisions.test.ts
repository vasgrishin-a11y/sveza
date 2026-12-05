import { metrics } from "../src/model/analytics";
import { plantSlice } from "../src/model/plant-selection";
import { processOrder, processGroup } from "../src/model/processes";
import { placedOrderCoverage } from "../src/model/analytics";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData, configuredData } from "../src/model/business-data";
import {
  initialBusiness,
  calculateBusiness,
  optimizeShortage,
} from "../src/model/business-engine";
import {
  refreshPortfolio,
  rollbackApproval,
  shortageProposals,
  applyShortageActions,
  recordShortageDecision,
} from "../src/model/decisions";
import { quantityFactor, isApproved } from "../src/model/presentation";
import { publishPlan } from "../src/model/orders";
import { checkPlan } from "../src/model/ibp";
import { campaignSequence } from "../src/model/campaign-sequence";
import { sum, type Data } from "../src/model/types";
import { monthlyChart } from "../src/ui/charts";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
) as Data;
const d = businessData(raw),
  w = initialBusiness(d);
test("portfolio import adds exactly five January requests totaling 4000 tonnes, idempotently and without consuming forecast", () => {
  const next = structuredClone(w),
    before = JSON.stringify(next.plan);
  assert.equal(refreshPortfolio(d, next), 5);
  const imported = next.orders.filter((o) =>
    o.id.startsWith("IMPORT-JAN-FILM-"),
  );
  assert.equal(imported.length, 5);
  assert.equal(
    sum(imported, (o) => o.qty * quantityFactor(d, o.item, "T")),
    4000,
  );
  assert(
    imported.every(
      (o) =>
        o.item === "FILM" &&
        o.requested.startsWith("2027-01") &&
        o.status === "REQUEST" &&
        !o.lines.length,
    ),
  );
  assert.equal(refreshPortfolio(d, next), 0);
  assert.equal(JSON.stringify(next.plan), before);
  const confirmed = publishPlan(d, next, next.plan!, true);
  assert(
    confirmed.orders
      .filter((o) => o.id.startsWith("IMPORT-JAN-FILM-"))
      .every((o) => o.status === "REQUEST"),
  );
});
test("approval rollback restores previous quotas without altering promises or calculated plan", () => {
  const approved = publishPlan(d, w, w.plan!, true),
    orders = JSON.stringify(approved.orders),
    plan = JSON.stringify(approved.plan);
  assert(isApproved(approved));
  assert.equal(approved.versions.length, w.versions.length + 1);
  rollbackApproval(approved);
  assert(!isApproved(approved));
  assert.deepEqual(approved.versions, w.versions);
  assert.equal(JSON.stringify(approved.orders), orders);
  assert.equal(JSON.stringify(approved.plan), plan);
  assert.throws(() => rollbackApproval(approved), /Нет действующего/);
});
test("selected deficit actions produce deduplicated resource-scoped inputs, not cosmetic coverage", () => {
  const next = structuredClone(w),
    rows = next.plan!.demand.filter(
      (r) =>
        r.month === "2027-01" &&
        r.constraints?.some((c) => c.kind === "capacity"),
    );
  assert(rows.length > 0);
  next.shortageActions = rows.flatMap((r) =>
    shortageProposals(r)
      .filter((a) => a.kind === "capacity")
      .map((a) => a.id),
  );
  const configured = applyShortageActions(d, next),
    again = applyShortageActions(d, configured);
  assert.deepEqual(configured.config, again.config);
  assert.deepEqual(configured.plan, w.plan);
  const rules = configured.config.settings!.rules.filter((r) =>
    r.id.startsWith("SHORTAGE-"),
  );
  assert(
    rules.length > 0 &&
      rules.every(
        (r) =>
          r.from === "2027-01" && r.to === "2027-01" && r.values.hours === 1.02,
      ),
  );
  assert.equal(rules.length, new Set(rules.map((r) => r.id)).size);
  const input = configuredData(d, configured.config),
    before = configuredData(d, w.config);
  for (const rule of rules) {
    const a = input.rescapacity.find(
      (r) => r.res === rule.resources[0] && r.date.startsWith("2027-01"),
    )!;
    const b = before.rescapacity.find(
      (r) => r.res === rule.resources[0] && r.date === a.date,
    )!;
    assert(
      Math.abs(
        Number(a.netavailbucketcapacity) -
          Number(b.netavailbucketcapacity) * 1.02,
      ) < 0.001,
    );
  }
  const calculated = calculateBusiness(d, configured);
  assert.deepEqual(checkPlan(calculated.plan!), []);
  recordShortageDecision(calculated);
  for (const r of calculated.plan!.demand) {
    const result = calculated.shortageDecision!.find(
      (x) => x.id === r.id && x.month === r.month,
    )!;
    assert(Math.abs(result.accepted + result.rejected - r.requested) < 0.001);
    assert.equal(result.accepted, r.covered);
  }
});
test("margin auto-selection is feasible, preserves requests and cannot reduce total model MD", () => {
  const original = JSON.stringify(w),
    next = optimizeShortage(d, w);
  assert.equal(JSON.stringify(w), original);
  assert(next.plan!.margin >= w.plan!.margin - 0.01);
  assert.deepEqual(checkPlan(next.plan!), []);
  assert.deepEqual(
    next.orders.map((o) => o.status),
    w.orders.map((o) => o.status),
  );
  assert(next.shortageDecision!.some((r) => r.rejected > 0));
});
test("annual chart retains all months and dims unselected marks; normal chart retains sliced behavior", () => {
  const series = [
    {
      name: "Выпуск",
      color: "#4769ff",
      values: Array.from({ length: 12 }, (_, i) => i + 1),
    },
  ];
  const annual = monthlyChart("test", "Год", "т", series, ["2027-01"], true);
  assert.equal((annual.match(/class="context-month"/g) || []).length, 11);
  assert.equal((annual.match(/<rect opacity="0.22"/g) || []).length, 11);
  assert(annual.includes('data-id="2027-12"'));
  assert(
    !monthlyChart("test", "Период", "т", series, ["2027-01"]).includes(
      'data-id="2027-12"',
    ),
  );
});
test("route-linked campaign blocks reconcile to IBP pool load, keep real campaign IDs and preserve sequence", () => {
  let count = 0;
  for (const l of w.plan!.loads.filter(
    (l) => l.month === "2027-01" && l.plant === "KS",
  )) {
    const seq = campaignSequence(d, w, l.month, l.res);
    if (!seq.blocks.length) continue;
    count++;
    assert(Math.abs(sum(seq.blocks, (b) => b.hours) - l.used) < 0.001);
    assert(
      seq.blocks.every((b) =>
        w.campaignPrograms![l.month].campaigns.some((g) => g.id === b.id),
      ),
    );
    assert(
      seq.blocks.every(
        (b, i) => i === 0 || b.sequence >= seq.blocks[i - 1].sequence,
      ),
    );
  }
  assert(count >= 3);
});

test("order coverage uses feasible allocations, never tautological promise coverage", () => {
  const slice = {
    month: "2027-01",
    plant: "ALL",
    group: "ALL",
    unit: "M3" as const,
  };
  const base = placedOrderCoverage(d, w, slice);
  assert(base.requested > 0 && base.covered > 0);
  const noSupply = structuredClone(w);
  noSupply.plan!.allocations = [];
  const empty = placedOrderCoverage(d, noSupply, slice);
  assert.equal(empty.requested, base.requested);
  assert.equal(empty.covered, 0);
  assert.equal(empty.rate, 0);
  assert.deepEqual(noSupply.orders, w.orders);
});
test("resolved constraints retain explicitly selected assumptions until deselected", () => {
  const next = structuredClone(w),
    r = next.plan!.demand.find((r) =>
      r.constraints?.some((c) => c.kind === "capacity"),
    )!;
  const choice = shortageProposals(r).find((a) => a.kind === "capacity")!;
  next.shortageActions = [choice.id];
  r.constraints = [];
  assert(
    shortageProposals(r, next.shortageActions).some((a) => a.id === choice.id),
  );
  assert(
    applyShortageActions(d, next).config.settings!.rules.some(
      (r) => r.values.hours === 1.02,
    ),
  );
  next.shortageActions = [];
  assert(
    !applyShortageActions(d, next).config.settings!.rules.some((r) =>
      r.id.startsWith("SHORTAGE-"),
    ),
  );
});

test("canonical key-operation pools sort in technological order, not as unknown prefixes", () => {
  const chain = [
    "PREP",
    "PEEL",
    "CHIP",
    "BOARDDRY",
    "DRY",
    "BOARDPRESS",
    "PRESS",
    "FINISH",
    "BOARDLAM",
    "LAM",
    "UV",
    "BIO",
    "PACK",
  ];
  for (const [i, stage] of chain.entries()) {
    assert.equal(processGroup("KS_" + stage)[0], stage);
    assert.equal(processOrder("KS_" + stage), i);
  }
  assert(processOrder("KS_UNKNOWN") > processOrder("KS_PACK"));
});

test("plant contribution never inflates residual network demand", () => {
  const s = {
      month: "2027-01",
      plant: "ALL",
      group: "ALL",
      unit: "M3" as const,
    },
    network = metrics(d, w.plan!, s);
  const plant = metrics(d, plantSlice(w, ["KS"], d).plan!, {
    ...s,
    plant: "KS",
  });
  assert(plant.covered < network.covered);
  assert.equal(plant.networkUncovered, network.networkUncovered);
  assert(plant.requested - plant.covered > plant.networkUncovered);
});
