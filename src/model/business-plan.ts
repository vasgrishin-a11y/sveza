import { type Data, type Plan, type Config, num, sum } from "./types";
/** Frozen CSV targets, deliberately independent of the selected plan or its publication. */
export function budgetPlan(d: Data): Plan | undefined {
  if (!d.business_plan?.length) return;
  const rows = d.business_plan.map((r) => ({
    month: r.month,
    plant: r.plant,
    item: r.item,
    group: r.group,
    unit: r.unit,
    opening: num(r.opening),
    production: num(r.production),
    shipments: num(r.shipments),
    closing: num(r.closing),
    reference: num(r.production),
  }));
  const allocations = d.business_plan.map((r) => ({
    month: r.month,
    plant: r.plant,
    item: r.item,
    qty: num(r.shipments),
    cost: num(r.revenue) - num(r.margin),
    margin: num(r.margin),
    source: "BP",
    path: [],
    segment: "",
    customer: "",
  }));
  return {
    id: "BUSINESS-PLAN-2027",
    config: { scenario: "BASE", name: "Бизнес-план 2027" } as Config,
    rows,
    allocations,
    demand: d.business_plan
      .filter((r) => num(r.demand) > 0)
      .map((r, i) => ({
        id: "BP" + i,
        month: r.month,
        item: r.item,
        customer: "",
        segment: "",
        unit: r.unit,
        requested: num(r.demand),
        covered: (num(r.demand) * num(r.coverage)) / 100,
        reason: "",
        allocations: [
          {
            ...allocations.find(
              (a) =>
                a.month === r.month && a.item === r.item && a.plant === r.plant,
            )!,
            qty: (num(r.demand) * num(r.coverage)) / 100,
          },
        ],
      })),
    loads: (d.business_load || []).map((r) => ({
      month: r.month,
      plant: r.plant,
      res: r.res,
      used: num(r.used),
      available: num(r.available),
    })),
    materials: (d.business_material || []).map((r) => ({
      month: r.month,
      loc: r.loc,
      item: r.item,
      unit: r.unit,
      opening: num(r.opening),
      receipts: num(r.receipts),
      produced: num(r.produced),
      consumed: num(r.consumed),
      closing: num(r.closing),
      clearance: num(r.clearance),
    })),
    warnings: [],
    margin: sum(allocations, (a) => a.margin),
    revenue: sum(allocations, (a) => a.cost + a.margin),
  };
}
export function serviceTarget(d: Data, month: string, plant = "ALL") {
  return (
    num(
      d.business_targets?.find((r) => r.month === month && r.plant === plant)
        ?.otif,
    ) || 96
  );
}
export function materialDays(
  d: Data,
  month: string,
  item: string,
  loc: string,
) {
  const r = d.business_material?.find(
    (r) => r.month === month && r.item === item && r.loc === loc,
  );
  return {
    min: num(r?.min_days) || 3,
    target: num(r?.target_days) || 7,
    max: num(r?.max_days) || 12,
  };
}
