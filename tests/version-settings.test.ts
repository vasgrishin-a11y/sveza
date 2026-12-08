import { committedBusiness as initialBusiness } from "./helpers/legacy-business";
import { networkFlows } from "../src/model/network";
import { createProductionOrder } from "../src/model/production-orders";
import {
  forecastSignature,
  applyReferenceForecast,
} from "../src/model/reference-forecast";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import {
  businessData,
  configuredData,
  monthlySchedulingData,
} from "../src/model/business-data";
import { calculateBusiness } from "../src/model/business-engine";
import {
  defaultSettings,
  emptyScope,
  settingValue,
  type ParameterRule,
} from "../src/model/settings";
import { orderOTIF, transitDays } from "../src/model/order-service";
import { buildCampaigns, moveCampaign } from "../src/model/campaigns";
import { checkSupplyFlows } from "../src/model/campaign-transaction";
import { service } from "../src/model/analytics";
import {
  sum,
  num,
  addDays,
  type Data,
  type Workspace,
  type Order,
} from "../src/model/types";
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
  w = initialBusiness(d);
});
function rule(
  values: Record<string, number>,
  scope: Partial<ParameterRule> = {},
): ParameterRule {
  return {
    ...emptyScope(),
    id: "test",
    section: "production",
    values,
    ...scope,
  };
}
test("baseline forms every month without committing a finite schedule; residuals are conserved and genuinely below launch quantum", () => {
  assert.equal(w.meta?.caseName, "Базовая");
  assert.equal(w.operations.length, 0);
  assert.deepEqual(w.config.settings?.disabledPlants, ["TM"]);
  for (const [month, p] of Object.entries(w.campaignPrograms!)) {
    assert.equal(p.status, "formed");
    let left = 0;
    for (const r of w.plan!.rows.filter((r) => r.month === month)) {
      const formed = sum(
        p.campaigns.filter((g) => g.plant === r.plant && g.item === r.item),
        (g) => g.qty,
      );
      assert.ok(formed <= r.production + 0.011);
      left += r.production - formed;
      assert.ok(r.production - formed < 10.02);
    }
    assert.ok(left > 0);
    assert.ok(
      left <
        sum(
          w.plan!.rows.filter((r) => r.month === month),
          (r) => r.production,
        ) *
          0.02,
    );
  }
});
test("OTIF inclusive requested delivery ±7 days, full quantity, all lines; repromising does not redefine the window", () => {
  const o = structuredClone(
    w.orders.find((o) => o.status === "CONFIRMED")!,
  ) as Order;
  o.requested = "2027-01-15";
  o.qty = 100;
  o.lines = [
    { ...o.lines[0], qty: 50, forecast: "2027-01-08", delivery: "2027-01-08" },
    {
      ...o.lines[0],
      id: "second",
      qty: 50,
      forecast: "2027-01-22",
      delivery: "2027-01-22",
    },
  ];
  assert.equal(orderOTIF(d, o).good, true);
  o.lines[0].delivery = "2027-01-07";
  assert.equal(orderOTIF(d, o).good, false);
  o.lines[0].promised = "2027-01-30";
  assert.equal(orderOTIF(d, o).good, false);
  o.lines[0].delivery = "2027-01-08";
  o.lines[0].forecast = "";
  assert.equal(orderOTIF(d, o).good, false);
  o.lines[0].forecast = "2027-01-08";
  o.lines[1].qty = 49;
  assert.equal(orderOTIF(d, o).good, false);
});
test("rule scope is an intersection, later matching rule overrides, period is independent", () => {
  const c = structuredClone(w.config);
  c.settings!.rules = [
    rule(
      { speed: 0.8 },
      {
        plants: ["KS"],
        resources: ["KS_PRESS"],
        from: "2027-02",
        to: "2027-03",
      },
    ),
    rule(
      { speed: 1.2 },
      {
        plants: ["KS"],
        resources: ["KS_PRESS"],
        from: "2027-03",
        to: "2027-03",
      },
    ),
  ];
  assert.equal(
    settingValue(d, c, "speed", {
      plant: "KS",
      res: "KS_PRESS",
      month: "2027-01",
    }),
    1,
  );
  assert.equal(
    settingValue(d, c, "speed", {
      plant: "KS",
      res: "KS_PRESS",
      month: "2027-02",
    }),
    0.8,
  );
  assert.equal(
    settingValue(d, c, "speed", {
      plant: "KS",
      res: "KS_PRESS",
      month: "2027-03",
    }),
    1.2,
  );
  assert.equal(
    settingValue(d, c, "speed", {
      plant: "MN",
      res: "MN_PRESS",
      month: "2027-03",
    }),
    1,
  );
});
test("plant/resource availability changes physical monthly and daily capacities, Tyumen can actually be enabled", () => {
  const off = configuredData(d, w.config);
  assert.ok(
    off.rescapacity
      .filter((r) => r.res.startsWith("TM_"))
      .every((r) => num(r.netavailbucketcapacity) === 0),
  );
  const c = structuredClone(w.config);
  c.settings!.disabledPlants = [];
  c.settings!.disabledResources = ["KS_PRESS"];
  const on = configuredData(d, c);
  assert.ok(
    on.rescapacity.some(
      (r) => r.res.startsWith("TM_") && num(r.netavailbucketcapacity) > 0,
    ),
  );
  assert.ok(
    on.rescapacity
      .filter((r) => r.res === "KS_PRESS")
      .every((r) => num(r.netavailbucketcapacity) === 0),
  );
  assert.ok(
    on.daily_calendar
      .filter((r) => r.res === "KS_PRESS")
      .every((r) => num(r.available_hours) === 0),
  );
});
test("scoped hours and demand change source inputs only in the selected period and do not mutate baseline", () => {
  const c = structuredClone(w.config),
    before = JSON.stringify(d.rescapacity);
  c.settings!.rules = [
    rule(
      { hours: 0.8 },
      {
        plants: ["KS"],
        resources: ["KS_PRESS"],
        from: "2027-02",
        to: "2027-02",
      },
    ),
    rule(
      { demand: 1.3 },
      { section: "sales", from: "2027-03", to: "2027-03", items: ["FSF"] },
    ),
  ];
  const next = configuredData(d, c);
  for (const month of ["2027-01", "2027-02"]) {
    const row = next.rescapacity.find(
        (r) =>
          r.res === "KS_PRESS" &&
          r.scenario === c.scenario &&
          r.date.startsWith(month),
      )!,
      base = d.rescapacity.find(
        (r) =>
          r.res === row.res &&
          r.scenario === row.scenario &&
          r.date === row.date,
      )!;
    assert.ok(
      Math.abs(
        num(row.netavailbucketcapacity) -
          num(base.netavailbucketcapacity) * (month === "2027-02" ? 0.8 : 1),
      ) < 1e-7,
    );
  }
  const demand = next.independent_demand.find(
      (r) => r.item === "FSF" && r.date.startsWith("2027-03"),
    )!,
    base = d.independent_demand.find((r) => r.demand_id === demand.demand_id)!;
  assert.ok(Math.abs(num(demand.demandqty) - num(base.demandqty) * 1.3) < 1e-7);
  assert.equal(JSON.stringify(d.rescapacity), before);
});
test("demo requested horizon, ten physically backed stock orders, preliminary service range and fixed client conditions", () => {
  assert.ok(w.orders.every((o) => /^2027-0[123]-/.test(o.requested)));
  const stock = w.orders.filter((o) =>
    o.lines.some((l) => l.source === "STOCK"),
  );
  assert.equal(stock.length, 10);
  for (const o of stock)
    assert.ok(
      o.lines
        .filter((l) => l.source === "STOCK")
        .every((l) => l.sourceLoc === l.plant + "_FG"),
    );
  for (const month of ["2027-01", "2027-02", "2027-03"]) {
    const s = service(d, w, { month, plant: "ALL", group: "ALL", unit: "M3" });
    assert.ok(s.rate! >= 0 && s.rate! <= 100);
    assert.ok(
      Math.abs(
        s.rate! - (100 * s.rows.filter((r) => r.good).length) / s.rows.length,
      ) < 1e-10,
    );
  }
  assert.ok(d.customer_conditions.length > 0);
});
test("key operation simplification is structural and BOM conservation holds in a finite preview", () => {
  assert.ok(
    d.res.every((r) => !/(RECV|STORE|MEAS|GRADELOG|SORTV|_MIX)$/.test(r.res)),
  );
  const scheduled = buildCampaigns(configuredData(d, w.config), w, "2027-01");
  assert.ok(scheduled.operations.length > 0);
  assert.ok(scheduled.operations.every((o) => o.end < "2027-02-01T00:00"));
  assert.ok(scheduled.operations.some((o) => o.start >= "2027-01-25"));
  const finiteScore = service(d, scheduled, {
    month: "2027-01",
    plant: "ALL",
    group: "ALL",
    unit: "M3",
  });
  assert.ok(
    Math.abs(
      finiteScore.rate! -
        (100 * finiteScore.rows.filter((r) => r.good).length) /
          finiteScore.rows.length,
    ) < 1e-10,
  );
  assert.deepEqual(checkSupplyFlows(scheduled), []);
  const op = scheduled.operations.find((o) => o.predecessor)!,
    released = createProductionOrder(d, scheduled, op.id, op.qty / 2),
    p = released.productionOrders![0];
  assert.ok(p.requirements.length > 1);
  assert.ok(p.materials.length > 0);
  assert.equal(
    JSON.stringify(released.operations),
    JSON.stringify(scheduled.operations),
  );
  assert.deepEqual(released.plan, scheduled.plan);
  const second = createProductionOrder(d, released, op.id, op.qty / 2);
  assert.throws(
    () => createProductionOrder(d, second, op.id, 1),
    /уже включён/,
  );
  for (const r of second.operations)
    assert.ok(
      sum(second.productionOrders || [], (p) =>
        sum(
          p.operations.filter((x) => x.operationId === r.id),
          (x) => x.qty,
        ),
      ) <=
        r.qty + 0.001,
    );
  assert.ok(
    calculateBusiness(d, second).productionOrders!.every(
      (p) => p.status === "STALE",
    ),
  );

  assert.ok(scheduled.campaigns!.every((l) => l.scheduled <= l.qty + 0.001));
  const feb = w.orders.filter((o) => o.requested.startsWith("2027-02"));
  assert.deepEqual(
    scheduled.orders.filter((o) => o.requested.startsWith("2027-02")),
    feb,
  );
  for (const o of scheduled.orders.filter((o) =>
    o.requested.startsWith("2027-01"),
  ))
    for (const l of o.lines) assert.equal(!!l.delivery, !!l.forecast);
});
test("manual move retains conflicts as explicit what-if issues and preserves order requests; fixed and cross-month remain guarded", () => {
  const s = buildCampaigns(configuredData(d, w.config), w, "2027-01"),
    op = s.operations[0],
    snapshot = JSON.stringify(s.operations),
    requests = s.orders.map((o) => o.requested);
  const moved = moveCampaign(
    s,
    op.batch,
    24,
    true,
    monthlySchedulingData(configuredData(d, s.config), s, "2027-01"),
  );
  assert.ok(Array.isArray(moved.planningIssues));
  assert.equal(
    moved.planningImpact!.operations,
    moved.operations.filter(
      (o) => o.start !== s.operations.find((p) => p.id === o.id)!.start,
    ).length,
  );
  assert.ok(moved.campaignDispatch!.length > 0);
  assert.equal(
    moved.planningImpact!.afterGood,
    moved.orders.filter(
      (o) =>
        o.status === "CONFIRMED" &&
        o.requested.startsWith("2027-01") &&
        orderOTIF(d, o).good,
    ).length,
  );
  assert.notEqual(JSON.stringify(moved.operations), snapshot);
  assert.deepEqual(
    moved.orders.map((o) => o.requested),
    requests,
  );
  assert.equal(JSON.stringify(s.operations), snapshot);
  assert.throws(
    () => moveCampaign(s, op.batch, -1000, true, d),
    /границы месяца/,
  );
  const fixed = structuredClone(s);
  fixed.operations[0].fixed = true;
  assert.throws(
    () => moveCampaign(fixed, op.batch, 1, true, d),
    /зафиксированные/,
  );
});

test("a matching reference retains finite dates for an unchanged recalculation, not for changed calendar inputs", () => {
  // V11 reference signatures are intentionally stale after the technology rebuild.
  const input = configuredData(d, w.config),
    same = calculateBusiness(d, w),
    order = same.orders[0],
    line = order.lines[0];
  const row = {
    month: "2027-01",
    signature: forecastSignature(input, same, "2027-01"),
    order: order.id,
    line: line.id,
    ready: "2027-01-10",
    shipment: "2027-01-11",
    delivery: "2027-01-14",
    cause: "",
  };
  const reference = { ...input, order_forecast_reference: [row] };
  applyReferenceForecast(reference, same);
  assert.equal(line.delivery, "2027-01-14");
  assert.match(line.cause, /Контрольный прогноз/);
  assert.equal(forecastSignature(reference, same, "2027-01"), row.signature);
  assert.ok(!w.orders[0].lines[0].cause.includes("Контрольный прогноз"));
  const changed = structuredClone(w);
  changed.config.settings!.rules = [
    rule(
      { hours: 0.9 },
      {
        plants: ["KS"],
        resources: ["KS_PRESS"],
        from: "2027-01",
        to: "2027-01",
      },
    ),
  ];
  const recalculated = calculateBusiness(d, changed);
  assert.ok(
    !recalculated.orders[0].lines[0].cause.includes("Контрольный прогноз"),
  );
});

test("OTIF is independent of displayed quantity unit and reference dates invalidate on material/calendar edits", () => {
  for (const month of ["2027-01", "2027-02", "2027-03"]) {
    const scope = { month, plant: "ALL", group: "ALL", unit: "M3" as const };
    assert.deepEqual(
      service(d, w, scope),
      service(d, w, { ...scope, unit: "T" }),
    );
    const s = service(d, w, scope);
    assert.ok(
      Math.abs(
        s.rate! - (100 * s.rows.filter((r) => r.good).length) / s.rows.length,
      ) < 1e-10,
    );
  }
  const input = configuredData(d, w.config),
    signature = forecastSignature(input, w, "2027-01");
  const changed = structuredClone(input);
  changed.daily_calendar.find(
    (r) => r.date.startsWith("2027-01") && r.scenario === w.scenario,
  )!.available_hours = "0.001";
  assert.notEqual(forecastSignature(changed, w, "2027-01"), signature);
  const bom = structuredClone(input);
  bom.comp_req_sp[0].qty = String(Number(bom.comp_req_sp[0].qty) + 0.1);
  assert.notEqual(forecastSignature(bom, w, "2027-01"), signature);
  const stock = structuredClone(w);
  stock.plan!.materials.find((r) => r.month === "2027-01")!.opening += 1;
  assert.notEqual(forecastSignature(input, stock, "2027-01"), signature);
});

test("chain edge product details include replenishments and reconcile exactly with the filtered edge", () => {
  for (const group of ["ALL", "PLY", "FILM", "BIO"]) {
    const graph = networkFlows(d, w.plan!, {
      month: "2027-01",
      plant: "ALL",
      group,
      analyticsUnit: "M3",
    });
    for (const e of graph.edges) {
      assert.ok(
        Math.abs(sum(Object.values(e.products), (n) => n) - e.qty) < 0.00001,
      );
      assert.ok(
        Object.keys(e.products).every(
          (item) =>
            group === "ALL" ||
            d.item.find((i) => i.item === item)?.itemgroup === group,
        ),
      );
    }
  }
});
