import { committedBusiness as initialBusiness } from "./helpers/legacy-business";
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
    next = optimizeShortage(d, {
      ...w,
      shortageSelection: w
        .plan!.demand.filter(
          (r) => r.month === "2027-01" && r.requested - r.covered > 0.05,
        )
        .slice(0, 2)
        .map((r) => r.month + "|" + r.id),
      shortageTarget: 0,
    });
  assert.equal(JSON.stringify(w), original);
  assert(next.plan!.margin >= w.plan!.margin - 0.01);
  assert.deepEqual(checkPlan(next.plan!), []);
  assert.deepEqual(
    next.orders.map((o) => o.status),
    w.orders.map((o) => o.status),
  );
  assert(
    next.shortageDecision!.every((r) => r.accepted >= 0 && r.rejected >= 0),
  );
  for (const r of next.shortageDecision!) {
    const original = w.plan!.demand.find(
      (x) => x.id === r.id && x.month === r.month,
    )!;
    assert(Math.abs(r.accepted + r.rejected - original.requested) < 0.01);
  }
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
      Math.abs(
        sum(seq.runs, (r) => r.hours) + seq.embeddedSetupHours - seq.scopedUsed,
      ) < 0.001,
    );
    assert(seq.runs.every((r) => r.qty <= seq.limit.max + 1e-6));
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
    "DEBARK",
    "BUCK",
    "PEEL",
    "DRY",
    "SPLICE",
    "EDGE",
    "REPAIR",
    "LAY",
    "PRESS",
    "TRIM",
    "SAND",
    "SORT",
    "LAM",
    "UV",
    "PACK",
    "CHIP",
    "BOARDDRY",
    "BOARDPRESS",
    "BOARDSAND",
    "BOARDLAM",
    "BIO",
  ];
  for (const [i, stage] of chain.entries()) {
    assert.equal(processGroup("KS_" + stage)[0], stage);
    assert.equal(processOrder("KS_" + stage), i);
  }
  assert.equal(processGroup("KS_FINISH")[0], "TRIM"); // legacy alias, not a merged finish stage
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

test("selected-demand optimizer requires an explicit row selection and validates nonnegative target", () => {
  assert.throws(() => optimizeShortage(d, w), /Отметьте строки/);
  const row = w.plan!.demand.find((r) => r.requested - r.covered > 0.05)!;
  assert.throws(
    () =>
      optimizeShortage(d, {
        ...w,
        shortageSelection: [row.month + "|" + row.id],
        shortageTarget: -1,
      }),
    /от 0 до 100/,
  );
});
test("a 100% incremental margin target rejects expansion and leaves unrelated demand and orders unchanged", () => {
  const row = w.plan!.demand.find(
    (r) => r.month === "2027-01" && r.requested - r.covered > 0.05,
  )!;
  const key = row.month + "|" + row.id;
  const next = optimizeShortage(d, {
    ...w,
    shortageSelection: [key],
    shortageTarget: 100,
  });
  assert.deepEqual(next.plan, w.plan);
  assert.deepEqual(next.orders, w.orders);
  assert.equal(next.shortageDecision!.length, 1);
  assert.equal(
    next.shortageDecision![0].margin,
    sum(row.allocations, (a) => a.margin),
  );
});

test("potential MD is independent of display unit and is explicitly economic, not feasible cover", async () => {
  const { demandPotential } = await import("../src/model/demand-economics");
  const { presentation } = await import("../src/model/presentation");
  const row = w.plan!.demand.find(
    (r) =>
      r.month === "2027-01" &&
      r.requested - r.covered > 0.05 &&
      demandPotential(d, w, r),
  )!;
  const native = demandPotential(d, w, row)!;
  const view = presentation(d, w, "T"),
    projected = view.w.plan!.demand.find(
      (r) => r.month === row.month && r.id === row.id,
    )!;
  const other = demandPotential(view.d, view.w, projected)!;
  assert(Math.abs(native.margin - other.margin) < 0.01);
  assert(Math.abs(native.rate - other.rate) < 1e-8);
  assert(Number.isFinite(native.incremental));
  if ("estimated" in native) assert(native.rate < 0);
});
test("new economic parameters alter real MD and a scoped discount leaves the following month price unchanged", async () => {
  const { emptyScope } = await import("../src/model/settings");
  const economics = (values: Record<string, number>) =>
    calculateBusiness(d, {
      ...w,
      config: {
        ...w.config,
        settings: {
          ...w.config.settings!,
          rules: [
            {
              ...emptyScope(),
              id: "ECON-CHECK",
              section: "sales",
              from: "2027-01",
              to: "2027-01",
              values,
            },
          ],
        },
      },
    });
  const discounted = economics({ discount: 0.05 });
  const january = (p: NonNullable<typeof w.plan>) =>
    sum(
      p.allocations.filter((a) => a.month === "2027-01"),
      (a) => a.margin,
    );
  assert(january(discounted.plan!) < january(w.plan!));
  const price = (p: NonNullable<typeof w.plan>, month: string) => {
    const a = p.allocations.find((a) => a.month === month && a.qty > 1)!;
    return (a.margin + a.cost) / a.qty;
  };
  assert(
    Math.abs(price(discounted.plan!, "2027-02") - price(w.plan!, "2027-02")) <
      0.01,
  );
  for (const values of [
    { conversionCost: 1.2 },
    { rawPrice: 1.2 },
    { energyCost: 2 },
    { holdingCost: 2 },
  ] as Record<string, number>[]) {
    const changed = economics(values);
    assert(
      january(changed.plan!) < january(w.plan!),
      JSON.stringify(values) + " must affect MD",
    );
    assert.deepEqual(checkPlan(changed.plan!), []);
  }
});

test("all-unconfirmed optimizer ignores checkboxes, caps extra acceptance by requests and preserves current-version commitments", async () => {
  const { unconfirmedShortageCaps } =
    await import("../src/model/shortage-scope");
  const row = w.plan!.demand.find(
    (r) => r.month === "2027-01" && r.requested - r.covered > 30,
  )!;
  const input = structuredClone(w);
  input.shortageScope = "unconfirmed";
  input.shortageTarget = 0;
  input.shortageSelection = [];
  input.orders.push({
    ...input.orders[0],
    id: "SCOPE-REQUEST",
    status: "REQUEST",
    lines: [],
    requested: row.month + "-20",
    customer: row.customer,
    item: row.item,
    segment: row.segment,
    qty: row.covered + 25,
  });
  const slice = { month: "2027-01", items: [row.item] },
    caps = unconfirmedShortageCaps(d, input, slice),
    before = structuredClone(input);
  assert(caps.size > 0);
  const next = optimizeShortage(d, input, slice);
  assert.deepEqual(input, before);
  assert.deepEqual(checkPlan(next.plan!), []);
  assert.deepEqual(
    next.orders.filter((o) => o.status === "CONFIRMED"),
    before.orders.filter((o) => o.status === "CONFIRMED"),
  );
  assert.equal(
    next.orders.find((o) => o.id === "SCOPE-REQUEST")!.status,
    "REQUEST",
  );
  assert.deepEqual(next.versions, before.versions);
  assert.deepEqual(next.shortageSelection, []);
  assert.equal(next.shortageScope, "unconfirmed");
  assert(next.plan!.margin >= before.plan!.margin - 0.01);
  assert.equal(next.config.demandAcceptanceCaps, undefined);
  for (const r of next.plan!.demand) {
    const b = before.plan!.demand.find(
      (b) => b.id === r.id && b.month === r.month,
    )!;
    assert(r.covered >= b.covered - 0.05);
    assert(r.covered <= (caps.get(r.month + "|" + r.id) ?? b.covered) + 0.05);
  }
  assert(next.shortageDecision!.every((r) => caps.has(r.month + "|" + r.id)));
  assert.match(next.journal.at(-1)!.detail, /все неподтверждённые заказы/);
  assert.throws(
    () => optimizeShortage(d, { ...input, orders: [] }, slice),
    /нет непокрытых неподтверждённых заказов/,
  );
});
