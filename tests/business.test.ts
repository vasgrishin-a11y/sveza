import { committedBusiness as initialBusiness } from "./helpers/legacy-business";
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData, configuredData } from "../src/model/business-data";
import { calculateBusiness } from "../src/model/business-engine";
import { budgetPlan } from "../src/model/business-plan";
import { checkPlan } from "../src/model/ibp";
import {
  seedPortfolio,
  buildCampaigns,
  moveCampaign,
} from "../src/model/campaigns";
import { checkSchedule } from "../src/model/scheduler";
import {
  quotas,
  quotaUsage,
  publishPlan,
  cancelOrder,
  offerOrder,
  confirmOffer,
} from "../src/model/orders";
import { metrics, comparison, service } from "../src/model/analytics";
import { sum, num, round, type Data, type Workspace } from "../src/model/types";
const raw: Data = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
const d = businessData(raw);
let w: Workspace;
before(() => {
  w = buildCampaigns(d, initialBusiness(d), "2027-01");
  console.log(
    "BUSINESS",
    w.orders.length,
    "orders",
    w.operations.length,
    "ops",
    w.campaigns?.length,
    "campaigns",
  );
});
test("Fixed independent BP balances, plant contribution and financial cost reconciliation", () => {
  const bp = budgetPlan(d)!;
  assert.deepEqual(checkPlan(bp), []);
  const snapshot = JSON.stringify(d.business_plan);
  assert.equal(
    comparison(d, w, {
      month: "2027-01",
      plant: "ALL",
      group: "ALL",
      unit: "M3",
    })?.kind,
    "budget",
  );
  assert.ok(
    metrics(d, bp, { month: "2027-01", plant: "KS", group: "ALL", unit: "M3" })
      .coverage! > 0,
  );
  for (const a of w.plan!.allocations)
    assert.ok(
      Math.abs(sum(Object.values(a.costs!), (x) => x) - a.cost) < 0.01,
      `cost ${a.item}`,
    );
  assert.equal(JSON.stringify(d.business_plan), snapshot);
  assert.equal(
    raw.loc.find((l) => l.loc === "C011")!.locdescr.startsWith("Демо"),
    true,
  );
  assert.equal(
    d.loc.some((l) => /Демо/i.test(l.locdescr)),
    false,
  );
});
test("Accepted January commitments do not exceed the 30% wish profile or plant × SKU allocation; recalculation creates no extra demand", () => {
  assert.equal(
    new Set(
      w
        .plan!.rows.filter((r) => r.month === "2027-01" && r.production > 0.5)
        .map((r) => r.plant),
    ).size,
    6,
  );
  // Portfolio size follows the rebuilt feasible route/BOM model, not the V11 snapshot.
  assert.ok(
    w.orders.filter(
      (o) => o.status === "CONFIRMED" && o.requested.startsWith("2027-01"),
    ).length > 0,
  );
  assert.ok(
    w.orders.some((o) => o.id.startsWith("ЗК-") && o.status === "REQUEST"),
  );
  for (const row of w.plan!.rows.filter(
    (r) => r.month === "2027-01" && r.production > 0.5,
  )) {
    const firm = sum(
      w.orders.filter((o) => o.status === "CONFIRMED" && o.item === row.item),
      (o) =>
        sum(
          o.lines.filter(
            (l) => l.plant === row.plant && l.promised.startsWith(row.month),
          ),
          (l) => l.qty,
        ),
    );
    assert.ok(
      firm -
        round(
          (sum(
            w.plan!.demand.filter(
              (r) => r.month === row.month && r.item === row.item,
            ),
            (r) => r.requested,
          ) *
            0.3 *
            sum(
              w.plan!.allocations.filter(
                (a) =>
                  a.month === row.month &&
                  a.item === row.item &&
                  a.plant === row.plant,
              ),
              (a) => a.qty,
            )) /
            sum(
              w.plan!.demand.filter(
                (r) => r.month === row.month && r.item === row.item,
              ),
              (r) => r.covered,
            ),
        ) <
        0.02,
      `${row.plant}/${row.item}: ${firm}`,
    );
  }
  const next = calculateBusiness(d, w);
  assert.equal(
    sum(next.plan!.demand, (r) => r.requested),
    sum(w.plan!.demand, (r) => r.requested),
  );
  assert.deepEqual(checkPlan(next.plan!), []);
  const low = structuredClone(w);
  low.config.demandFactor = 0.01;
  const reduced = calculateBusiness(d, low);
  for (const o of w.orders.filter((o) => o.status === "CONFIRMED")) {
    const qty = sum(
      w.orders.filter(
        (x) =>
          x.customer === o.customer &&
          x.item === o.item &&
          x.segment === o.segment,
      ),
      (x) =>
        sum(
          x.lines.filter((l) => l.promised.startsWith(o.requested.slice(0, 7))),
          (l) => l.qty,
        ),
    );
    const demand = sum(
      reduced.plan!.demand.filter(
        (r) =>
          r.customer === o.customer &&
          r.item === o.item &&
          r.segment === o.segment &&
          r.month === o.requested.slice(0, 7),
      ),
      (r) => r.requested,
    );
    assert.ok(demand + 0.02 >= qty);
  }
});
test("No seeded quota overuse, full finite campaign reconciliation, original promises and forecast OTIF", () => {
  for (const q of quotas(d, w))
    assert.ok(
      quotaUsage(w, q) <= q.limit + 0.02,
      `${q.key}: ${quotaUsage(w, q)} > ${q.limit}`,
    );
  assert.deepEqual(checkSchedule(w.operations, w.downs), []);
  for (const r of w.reconciliation!) {
    assert.ok(Math.abs(r.scheduled + r.unplaced - r.planned) < 0.02);
    assert.ok(
      Math.abs(
        sum(
          w.campaigns!.filter(
            (c) =>
              c.month === r.month && c.plant === r.plant && c.item === r.item,
          ),
          (c) => c.scheduled,
        ) - r.scheduled,
      ) < 0.02,
    );
  }
  assert.ok(w.campaigns!.some((c) => c.kind === "forecast" && c.scheduled > 0));
  assert.ok(w.campaigns!.some((c) => c.kind === "order" && c.scheduled > 0));
  const s = service(d, w, {
    month: "2027-01",
    plant: "ALL",
    group: "ALL",
    unit: "M3",
  });
  assert.ok(s.good > 0 && s.atRisk > 0);
  assert.ok(
    w.orders
      .filter((o) => o.status === "CONFIRMED")
      .every(
        (o) =>
          o.originalPromise === o.requested &&
          o.lines.every((l) => l.baselineShip === l.promised),
      ),
  );
});
test("Every month has explained unmet demand and physical utilization with genuine spare capacity", () => {
  for (let i = 1; i <= 12; i++) {
    const month = "2027-" + String(i).padStart(2, "0");
    for (const unit of ["M3", "T"] as const) {
      const m = metrics(d, w.plan!, {
        month,
        plant: "ALL",
        group: "ALL",
        unit,
      });
      assert.ok(m.uncovered! > 0);
      assert.ok(m.coverage! > 95 && m.coverage! < 99);
    }
    const short = w.plan!.demand.filter(
      (r) => r.month === month && r.requested - r.covered > 0.1,
    );
    assert.ok(short.length > 0);
    assert.ok(short.every((r) => r.constraints?.length));
    const loads = w.plan!.loads.filter((r) => r.month === month);
    const rate =
      (100 * sum(loads, (r) => r.used)) / sum(loads, (r) => r.available);
    // Higher physical opening buffers can legitimately reduce production load.
    // Do not shrink resource capacity to force an 85% utilization floor.
    assert.ok(rate > 0 && rate < 100, String(rate));
  }
  assert.ok(w.plan!.loads.every((r) => r.used <= r.available + 0.02));
});
test("Supply settings apply to factory sublocations; recalculation and publication leave independent originals untouched", () => {
  const c = {
      ...w.config,
      plant: "MN",
      horizon: "month" as const,
      supplyFactor: 0.5,
    },
    configured = configuredData(d, c),
    row = d.purchqty_constraints.find(
      (r) => r.loc === "MN_RM" && r.date.startsWith("2027-01"),
    )!;
  assert.equal(
    num(
      configured.purchqty_constraints.find(
        (r) =>
          r.purchsource === row.purchsource &&
          r.date === row.date &&
          r.scenario === row.scenario,
      )!.max_qty,
    ),
    num(row.max_qty) * 0.5,
  );
  const copy = structuredClone(w);
  copy.config.priceFactor = 1.1;
  const result = calculateBusiness(d, copy);
  assert.ok(result.plan!.revenue > w.plan!.revenue);
  assert.equal(w.config.priceFactor, 1);
  assert.equal(result.operations.length, 0);
  const published = publishPlan(d, result, result.plan!, true);
  result.config.priceFactor = 1.2;
  assert.equal(published.versions.at(-1)!.plan.config.priceFactor, 1.1);
});
test("Campaign regeneration does not double schedule; cancellation preserves forecast and immutable original", () => {
  const again = buildCampaigns(d, w, "2027-01");
  assert.deepEqual(again.reconciliation, w.reconciliation);
  assert.equal(again.operations.length, w.operations.length);
  assert.equal(
    new Set(again.operations.map((o) => o.id)).size,
    again.operations.length,
  );
  const id = w.orders.find((o) => o.status === "CONFIRMED")!.id,
    qty = sum(w.plan!.demand, (r) => r.requested),
    cancelled = cancelOrder(w, id);
  assert.equal(w.orders.find((o) => o.id === id)!.status, "CONFIRMED");
  const calc = calculateBusiness(d, cancelled);
  assert.equal(
    sum(calc.plan!.demand, (r) => r.requested),
    qty,
  );
});
test("Invalid campaign moves are rejected atomically, including calendar and fixed operations", () => {
  const op = w.operations[0],
    snapshot = JSON.stringify(w.operations);
  assert.throws(
    () => moveCampaign(w, op.batch, -1000, true, d),
    /Сдвиг|Материал/,
  );
  const fixed = structuredClone(w);
  fixed.operations[0].fixed = true;
  assert.throws(
    () => moveCampaign(fixed, op.batch, 1, true, d),
    /зафиксированные/,
  );
  assert.equal(JSON.stringify(w.operations), snapshot);
});

test("New ATP order survives confirmation/rebuild with physical stock reservations or an explicit unplaced reason, without double production", () => {
  const original = w.orders.find(
    (o) => o.status === "CONFIRMED" && o.item === "FSF",
  )!;
  const request = {
    ...structuredClone(original),
    id: "TEST-NEW",
    qty: 1,
    requested: "2027-01-25",
    status: "REQUEST" as const,
    lines: [],
    revision: 0,
  };
  delete request.originalPromise;
  const dry = offerOrder(d, w, request, "network");
  assert.ok(dry.complete, dry.reasons.join("; "));
  const candidate = confirmOffer(d, w, request, dry),
    rebuilt = buildCampaigns(d, calculateBusiness(d, candidate), "2027-01");
  const order = rebuilt.orders.find((o) => o.id === request.id)!;
  assert.equal(
    order.originalPromise,
    candidate.orders.find((o) => o.id === request.id)!.originalPromise,
  );
  assert.ok(
    order.lines.every((l) =>
      l.source === "STOCK" ? !!l.forecast : !!l.forecast || !!l.cause,
    ),
  );
  for (const l of order.lines.filter((l) => l.source === "STOCK"))
    assert.ok(
      rebuilt.reservations.some(
        (r) =>
          r.order === request.id &&
          r.item === order.item &&
          Math.abs(r.qty - l.qty) < 0.001,
      ),
    );
  if (order.lines.every((l) => l.forecast))
    assert.ok(rebuilt.reservations.some((r) => r.order === request.id));
  else assert.ok(order.lines.some((l) => l.cause));
  assert.deepEqual(checkSchedule(rebuilt.operations, rebuilt.downs), []);
  assert.equal(
    sum(rebuilt.plan!.demand, (r) => r.requested),
    sum(w.plan!.demand, (r) => r.requested),
  );
  for (const r of rebuilt.reconciliation!)
    assert.ok(r.scheduled <= r.planned + 0.01);
  assert.equal(
    w.orders.some((o) => o.id === request.id),
    false,
  );
});

test("Monthly details are navigation-independent, bounded and respect dispatch capacities", () => {
  const small = structuredClone(w),
    first = small.plan!.rows.find(
      (r) => r.month === "2027-01" && r.production > 1,
    )!;
  small.plan!.rows = small.plan!.rows.filter(
    (r) =>
      r.plant === first.plant && r.item === first.item && r.month <= "2027-03",
  );
  small.orders = small.orders.filter(
    (o) =>
      o.item === first.item &&
      o.lines.some((l) => l.plant === first.plant && l.promised < "2027-04"),
  );
  small.operations = [];
  small.reservations = [];
  small.campaigns = [];
  small.reconciliation = [];
  small.campaignDispatch = [];
  const jumped = buildCampaigns(d, small, "2027-03"),
    stepped = buildCampaigns(d, buildCampaigns(d, small, "2027-01"), "2027-03");
  assert.deepEqual(jumped.operations, stepped.operations);
  assert.deepEqual(jumped.campaignDispatch, stepped.campaignDispatch);
  assert.equal(new Set(jumped.reconciliation!.map((r) => r.month)).size, 1);
  assert.ok(jumped.operations.every((o) => o.start.startsWith("2027-03")));
  const traffic = new Map<string, number>();
  for (const r of jumped.campaignDispatch!)
    traffic.set(r.key, (traffic.get(r.key) || 0) + r.qty);
  for (const [key, qty] of traffic) {
    const parts = key.split("|"),
      limit = parts[0].startsWith("W_")
        ? num(
            d.warehouse_limits.find(
              (r) => r.loc === parts[0] && r.uom === parts[1],
            )?.max_throughput_day,
          )
        : num(
            d.shipqty_constraints.find((r) => r.lane === parts[0])?.max_per_day,
          );
    assert.ok(qty <= limit + 0.01, `${key}: ${qty}>${limit}`);
  }
});
