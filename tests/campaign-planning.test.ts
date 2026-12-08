import { committedBusiness as initialBusiness } from "./helpers/legacy-business";
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData } from "../src/model/business-data";
import { calculateBusiness } from "../src/model/business-engine";
import { buildCampaigns, moveCampaign } from "../src/model/campaigns";
import {
  formProgram,
  checkProgram,
  editProgram,
  takeAssignments,
  campaignTotals,
  bufferDiagnostics,
} from "../src/model/campaign-planning";
import {
  previewCampaignChange,
  checkSupplyFlows,
  campaignStateKey,
} from "../src/model/campaign-transaction";
import { campaignEconomics } from "../src/model/economics";
import { checkSchedule } from "../src/model/scheduler";
import { cancelOrder } from "../src/model/orders";
import { sum, type Data, type Workspace } from "../src/model/types";
const d = businessData(
  Object.fromEntries(
    readdirSync("data")
      .filter((n) => n.endsWith(".csv"))
      .map((n) => [
        n.slice(0, -4),
        parseCSV(readFileSync("data/" + n, "utf8")),
      ]),
  ) as Data,
);
let w: Workspace;
before(() => {
  w = buildCampaigns(d, initialBusiness(d), "2027-01");
});
const month = "2027-01";
const program = () => w.campaignPrograms![month];
const promises = (s: Workspace) =>
  s.orders.map((o) => [
    o.id,
    o.originalPromise,
    ...o.lines.map((l) => l.promised),
  ]);
const balance = (s: Workspace) =>
  s
    .plan!.rows.filter((r) => r.month === month)
    .map((r) => [r.plant, r.item, r.production]);
test("Release needs → grouped campaigns → lots conserve all six January plants, units and many-to-many assignments", () => {
  const p = program();
  assert.deepEqual(checkProgram(w, p), []);
  assert.deepEqual([...new Set(p.campaigns.map((c) => c.plant))].sort(), [
    "KS",
    "MN",
    "NV",
    "UI",
    "UR",
    "VS",
  ]);
  assert.ok(
    p.campaigns.some(
      (c) =>
        new Set(
          c.assignments.filter((a) => a.kind === "order").map((a) => a.orderId),
        ).size > 1,
    ),
  );
  assert.ok(
    p.campaigns.some(
      (c) =>
        c.assignments.some((a) => a.kind === "order") &&
        c.assignments.some((a) => a.kind === "forecast"),
    ),
  );
  const lineCount = new Map<string, number>();
  for (const lot of w.campaigns!)
    for (const a of lot.assignments || [])
      if (a.lineId) lineCount.set(a.lineId, (lineCount.get(a.lineId) || 0) + 1);
  assert.ok([...lineCount.values()].some((n) => n > 1));
  for (const c of p.campaigns) {
    const lots = w.campaigns!.filter((l) => l.planningId === c.id);
    assert.ok(Math.abs(sum(lots, (l) => l.qty) - c.qty) < 0.011);
    for (const l of lots)
      assert.ok(
        Math.abs(sum(l.assignments || [], (a) => a.qty) - l.qty) < 0.011,
      );
  }
  for (const unit of ["M3", "T"]) {
    const t = campaignTotals(w, month, "ALL", unit);
    assert.ok(Math.abs(t.planned - t.formed - t.unformed) < 0.011);
    assert.ok(Math.abs(t.formed - t.scheduled - t.unplaced) < 0.011);
    assert.ok(t.scheduled > 0);
  }
});
test("Quantitative BOM provenance, all dependencies, route-aware finishing and exact resource capacity", () => {
  assert.deepEqual(checkSupplyFlows(w), []);
  assert.deepEqual(checkSchedule(w.operations, w.downs), []);
  const byId = new Map(w.operations.map((o) => [o.id, o]));
  for (const l of w
    .campaigns!.filter(
      (l) => l.scheduled > 0 && ["FK", "FILM"].includes(l.item),
    )
    .slice(0, 12)) {
    const group = program().campaigns.find((c) => c.id === l.planningId)!;
    const source = d.production_version.find(
      (v) =>
        v.item === l.item &&
        v.loc === l.plant &&
        (!group.source || v.prodsource === group.source),
    )!;
    const first = w.operations.find(
      (o) => o.batch === l.id && o.item === l.item,
    )!;
    for (const comp of d.comp_req_sp.filter(
      (c) => c.prodsource === source.prodsource,
    )) {
      const got = sum(
        w.supplyFlows!.filter(
          (f) => f.to === first.id && f.item === comp.component,
        ),
        (f) => f.qty,
      );
      assert.ok(
        Math.abs(
          got - (first.qty * Number(comp.qty)) / Number(comp.qty_basis),
        ) < 0.0001,
        comp.component,
      );
    }
  }
  for (const op of w.operations.filter((o) => o.pool.endsWith("_LAM"))) {
    const lot = w.campaigns!.find((l) => l.id === op.batch)!;
    assert.notEqual(lot.item, "FK");
  }
  assert.ok(w.operations.some((o) => o.pool.endsWith("_LAM")));
  for (const f of w.supplyFlows!)
    if (f.source === "production")
      assert.ok(byId.get(f.from)!.end <= byId.get(f.to)!.start);
  assert.ok(
    bufferDiagnostics(d, w).every((r) => r.peak >= 0 && r.maxWait >= 0),
  );
});
test("Split/merge conserves every need, order and IBP; incompatibility, maximum, fixing reject atomically", () => {
  const c = program().campaigns.find((c) => c.qty >= 200)!;
  const before = JSON.stringify(w);
  const next = editProgram(
    d,
    w,
    { type: "split", id: c.id, qty: 123.4 },
    month,
  );
  const p = next.campaignPrograms![month];
  const tail = p.campaigns.find((g) => g.id.startsWith(c.id + "-S"))!;
  assert.deepEqual(checkProgram(next, p), []);
  assert.deepEqual(balance(next), balance(w));
  assert.deepEqual(promises(next), promises(w));
  const merged = editProgram(
    d,
    next,
    { type: "merge", ids: [c.id, tail.id] },
    month,
  );
  assert.deepEqual(checkProgram(merged, merged.campaignPrograms![month]), []);
  for (const a of c.assignments) {
    const original = sum(
      c.assignments.filter((x) => x.needId === a.needId),
      (x) => x.qty,
    );
    const actual = sum(
      merged
        .campaignPrograms![month].campaigns.find((x) => x.id === c.id)!
        .assignments.filter((x) => x.needId === a.needId),
      (x) => x.qty,
    );
    assert.ok(Math.abs(original - actual) < 0.00001);
  }
  const other = program().campaigns.find((x) => x.item !== c.item)!;
  assert.throws(
    () => editProgram(d, w, { type: "merge", ids: [c.id, other.id] }, month),
    /Несовместимые/,
  );
  assert.throws(() =>
    editProgram(d, w, { type: "split", id: c.id, qty: NaN }, month),
  );
  const locked = editProgram(d, w, { type: "lock", id: c.id }, month);
  assert.throws(
    () => editProgram(d, locked, { type: "split", id: c.id, qty: 100 }, month),
    /зафиксирована/,
  );
  assert.equal(JSON.stringify(w), before);
});
test("Atomic scheduling preview recomputes linked ledgers and financial delta without mutating promises or scenario", () => {
  const c = program().campaigns.find((c) => c.qty > 150)!;
  const before = campaignStateKey(w, month),
    baseMargin = w.plan!.margin;
  const next = previewCampaignChange(d, w, month, {
    type: "split",
    id: c.id,
    qty: c.qty / 2,
  });
  assert.equal(campaignStateKey(w, month), before);
  assert.equal(w.plan!.margin, baseMargin);
  assert.deepEqual(promises(next), promises(w));
  assert.deepEqual(balance(next), balance(w));
  assert.deepEqual(checkSupplyFlows(next), []);
  assert.deepEqual(checkSchedule(next.operations, next.downs), []);
  assert.ok(next.revision > w.revision);
  assert.ok(next.supplyFlows!.length > 0);
  assert.ok(next.stageCampaigns!.length > 0);
  const costs = sum(next.plan!.allocations, (a) => a.cost);
  campaignEconomics(next, month);
  assert.ok(
    Math.abs(sum(next.plan!.allocations, (a) => a.cost) - costs) < 0.01,
  );
  const extra = sum(next.plan!.allocations, (a) => a.costs?.transitions || 0);
  assert.ok(
    Math.abs(extra - sum(next.operations, (o) => o.transitionCost || 0)) < 0.01,
  );
  for (const a of next.plan!.allocations)
    assert.ok(
      Math.abs(sum(Object.values(a.costs!), (v) => v || 0) - a.cost) < 0.1,
    );
});
test("Invalid dates, routes and cross-month moves leave ledgers unchanged; transfer is an explicit IBP proposal only", () => {
  const c = program().campaigns[0];
  const state = JSON.stringify(w);
  assert.throws(() =>
    editProgram(
      d,
      w,
      {
        type: "edit",
        id: c.id,
        lotSize: 100,
        earliest: "2027-02-01",
        source: "",
      },
      month,
    ),
  );
  assert.throws(() =>
    editProgram(
      d,
      w,
      {
        type: "edit",
        id: c.id,
        lotSize: 100,
        earliest: "2027-01-01",
        source: "WRONG",
      },
      month,
    ),
  );
  const lot = w.campaigns!.find((l) => l.scheduled)!;
  assert.throws(
    () => moveCampaign(w, lot.id, 24 * 31, true, d),
    /месяца|окно|Материал/,
  );
  const proposed = previewCampaignChange(d, w, month, {
    type: "proposal",
    id: c.id,
    toMonth: "2027-02",
    toPlant: c.plant,
    reason: "Проверка IBP",
  });
  assert.equal(proposed.campaignProposals!.length, 1);
  assert.deepEqual(proposed.operations, w.operations);
  assert.deepEqual(proposed.plan, w.plan);
  assert.deepEqual(promises(proposed), promises(w));
  assert.equal(JSON.stringify(w), state);
  assert.throws(() =>
    previewCampaignChange(d, proposed, month, {
      type: "proposal",
      id: c.id,
      toMonth: "2027-02",
      toPlant: c.plant,
      reason: "Повтор",
    }),
  );
});
test("Compact monthly detail, cancellation reclaims forecast and dependent IBP edits invalidate program fingerprint", () => {
  const order = w.orders.find(
    (o) =>
      o.status === "CONFIRMED" &&
      o.lines.some((l) => l.promised.startsWith(month)),
  )!;
  const cancelled = cancelOrder(w, order.id);
  const regenerated = formProgram(d, cancelled, month);
  assert.deepEqual(checkProgram(cancelled, regenerated), []);
  assert.ok(
    !regenerated.campaigns.some((c) =>
      c.assignments.some((a) => a.orderId === order.id),
    ),
  );
  const feb = buildCampaigns(d, w, "2027-02");
  assert.ok(feb.operations.every((o) => o.start.startsWith("2027-02")));
  assert.ok(feb.supplyFlows!.every((f) => f.batch.includes("2027-02")));
  assert.ok(feb.campaignPrograms![month].summaries!.length > 0);
  assert.ok(feb.operations.length < 30000);
  assert.deepEqual(promises(feb), promises(w));
  const changed = structuredClone(w);
  changed.config.productionFactor = 0.98;
  const ibp = calculateBusiness(d, changed);
  assert.equal(ibp.campaignPrograms![month].status, "formed");
  assert.equal(ibp.supplyFlows!.length, 0);
});
test("Allocation slicing conserves fractional boundary and never duplicates consumption", () => {
  const aa = [
    {
      needId: "a",
      kind: "order" as const,
      orderId: "a",
      lineId: "a",
      qty: 10.5,
      due: "",
    },
    {
      needId: "b",
      kind: "forecast" as const,
      orderId: "",
      lineId: "",
      qty: 20.5,
      due: "",
    },
  ];
  const a = takeAssignments(aa, 0, 13.4),
    b = takeAssignments(aa, 13.4, 17.6);
  assert.ok(Math.abs(sum([...a, ...b], (a) => a.qty) - 31) < 0.000001);
  assert.equal(a[0].qty, 10.5);
  assert.ok(Math.abs(a[1].qty - 2.9) < 0.00001);
});

test("Resource/date/lot-size edits recalculate real operations; fixed intervals cannot be silently regenerated", () => {
  const small = structuredClone(w);
  small.orders = [];
  small.operations = [];
  small.reservations = [];
  small.plan!.rows = small.plan!.rows.map((r) => ({
    ...r,
    production:
      r.month === month && r.plant === "KS" && r.item === "FILM" ? 180 : 0,
  }));
  small.campaignPrograms = {};
  const baseline = buildCampaigns(d, small, month);
  const c = baseline.campaignPrograms![month].campaigns[0];
  const next = previewCampaignChange(d, baseline, month, {
    type: "edit",
    id: c.id,
    lotSize: 60,
    earliest: "2027-01-10",
    source: "KS_FILM_B",
  });
  assert.ok(next.operations.length > 0);
  assert.ok(next.operations.every((o) => o.start >= "2027-01-10"));
  assert.equal(next.campaignPrograms![month].campaigns[0].source, "KS_FILM_B");
  assert.ok(next.operations.some((o) => o.pool === "KS_PRESS"));
  assert.ok(!next.operations.some((o) => o.pool === "KS_ALT_PRESS"));
  assert.ok(next.campaigns!.every((l) => l.qty <= 60));
  assert.deepEqual(checkSupplyFlows(next), []);
  const locked = previewCampaignChange(d, next, month, {
    type: "lock",
    id: c.id,
  });
  assert.ok(locked.operations.every((o) => o.fixed));
  assert.equal(locked.campaignPrograms![month].status, "scheduled");
  assert.throws(
    () => moveCampaign(locked, locked.campaigns![0].id, 1, true, d),
    /зафиксированные/,
  );
  assert.throws(
    () =>
      previewCampaignChange(d, locked, month, { type: "regenerate", month }),
    /фиксацию/,
  );
  const changed = structuredClone(locked);
  changed.config.capacityFactor = 0.9;
  assert.throws(() => buildCampaigns(d, changed, month), /фиксированных/);
});

test("Minimum-lot rounding is an explicit unallocated output residual, not duplicate demand or reusable stock", () => {
  const small = structuredClone(w);
  delete small.config.demoRevision; // Exercise low-level rounding, not the 10-unit demo launch policy.
  small.orders = [];
  small.operations = [];
  small.reservations = [];
  small.campaignPrograms = {};
  small.plan!.rows = small.plan!.rows.map((r) => ({
    ...r,
    production:
      r.month === month && r.plant === "KS" && r.item === "FK" ? 0.1 : 0,
  }));
  const next = buildCampaigns(d, small, month);
  const outputs = next.productionOutputs!.filter((o) => o.item === "FK");
  assert.equal(
    sum(outputs, (o) => o.allocated),
    0.1,
  );
  assert.ok(sum(outputs, (o) => o.residual) > 0.8);
  assert.deepEqual(checkSupplyFlows(next), []);
  assert.equal(next.campaigns![0].scheduled, 0.1);
  assert.ok(
    !next.reservations.some((r) => r.source === "STOCK" && r.item === "FK"),
  );
});
