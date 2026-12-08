import { sum, type Data, type Workspace, type Plan } from "./types";
export function plantSlice(w: Workspace, plants: string[], d: Data): Workspace {
  if (!plants.length) return w;
  const set = new Set(plants),
    site = (plant: string) => set.has(plant),
    loc = (loc: string) =>
      plants.some((p) => loc === p || loc.startsWith(p + "_"));
  const ids = new Set(
    (w.campaigns || []).filter((r) => site(r.plant)).map((r) => r.id),
  );
  const plan = (p: Plan): Plan => {
    const allocations = p.allocations.filter((a) => site(a.plant));
    return {
      ...p,
      selectedPlants: plants,
      externalSupply: p.externalSupply?.filter((r) => site(r.plant)),
      stockActions: p.stockActions
        ?.filter((a) => loc(a.loc) || a.loc.startsWith("W_"))
        .map((a) => {
          if (!a.loc.startsWith("W_")) return a;
          const share = warehouseShare(p, plants, a.loc, a.item);
          return {
            ...a,
            qty: a.qty * share,
            sold: a.sold * share,
            writtenOff: a.writtenOff * share,
            receipt: a.receipt * share,
            cost: a.cost * share,
            proceeds: a.proceeds * share,
          };
        }),
      replenishments: p.replenishments?.filter((r) => site(r.plant)),
      rows: p.rows.filter((r) => site(r.plant)),
      allocations,
      loads: p.loads.filter((r) => site(r.plant)),
      loadDetails: p.loadDetails?.filter((r) => site(r.plant)),
      materials: p.materials
        .filter((r) => loc(r.loc) || r.loc.startsWith("W_"))
        .map((r) => {
          if (!r.loc.startsWith("W_")) return r;
          const share = warehouseShare(p, plants, r.loc, r.item);
          return {
            ...r,
            opening: r.opening * share,
            clearance: (r.clearance || 0) * share,
            receipts: r.receipts * share,
            produced: r.produced * share,
            consumed: r.consumed * share,
            closing: r.closing * share,
          };
        }),
      demand: p.demand.map((r) => ({
        ...r,
        allocations: r.allocations.filter((a) => site(a.plant)),
      })),
    };
  };
  return {
    ...w,
    plan: w.plan ? plan(w.plan) : undefined,
    operations: w.operations.filter((o) => site(o.plant)),
    campaigns: w.campaigns?.filter((r) => site(r.plant)),
    stageCampaigns: w.stageCampaigns?.filter((r) => site(r.plant)),
    reconciliation: w.reconciliation?.filter((r) => site(r.plant)),
    campaignEconomics: w.campaignEconomics?.filter((r) => site(r.plant)),
    orders: w.orders.filter(
      (o) =>
        o.status === "REQUEST" ||
        o.ibpCoverage?.some((l) => site(l.plant)) ||
        o.lines.some((l) => site(l.plant)),
    ),
    productionOutputs: w.productionOutputs?.filter((o) => loc(o.loc)),
    supplyFlows: w.supplyFlows?.filter((o) => loc(o.loc)),
    campaignPrograms: Object.fromEntries(
      Object.entries(w.campaignPrograms || {}).map(([month, p]) => [
        month,
        {
          ...p,
          resourceSummaries: p.resourceSummaries?.filter((r) => site(r.plant)),
          needs: p.needs.filter((n) => site(n.plant)),
          campaigns: p.campaigns.filter((c) => site(c.plant)),
          summaries: p.summaries?.filter((s) =>
            p.campaigns.some((c) => c.id === s.id && site(c.plant)),
          ),
        },
      ]),
    ),
  };
}

/** Proportional ownership of pooled DC inventory, constant over the horizon so balances remain continuous. */
export function warehouseShare(
  p: Plan,
  plants: string[],
  loc: string,
  item: string,
) {
  if (!plants.length) return 1;
  const flows = p.allocations.filter(
      (a) => a.item === item && a.path.includes(loc),
    ),
    total = sum(flows, (a) => a.qty);
  return total
    ? sum(
        flows.filter((a) => plants.includes(a.plant)),
        (a) => a.qty,
      ) / total
    : 0;
}
export function plantData(d: Data, p: Plan, plants: string[]): Data {
  if (!plants.length) return d;
  const at = (r: Record<string, string>) => plants.includes(r.plant);
  const table = (rows: Data[string], fields: string[]) =>
    rows
      ?.filter(
        (r) =>
          r.loc.startsWith("W_") ||
          plants.some((p) => r.loc === p || r.loc.startsWith(p + "_")),
      )
      .map((r) => {
        if (!r.loc.startsWith("W_")) return r;
        const share = warehouseShare(p, plants, r.loc, r.item);
        return {
          ...r,
          ...Object.fromEntries(
            fields
              .filter((k) => r[k] !== undefined)
              .map((k) => [k, String(Number(r[k]) * share)]),
          ),
        };
      });
  return {
    ...d,
    business_plan: d.business_plan.filter(at),
    business_load: d.business_load.filter(at),
    business_material: table(d.business_material, [
      "clearance",
      "opening",
      "receipts",
      "produced",
      "consumed",
      "closing",
    ]),
    historical_inventory_budget: table(d.historical_inventory_budget, [
      "opening",
      "receipts",
      "produced",
      "consumed",
      "closing",
      "clearance",
    ]),
    historical_inventory_actual: table(d.historical_inventory_actual, [
      "opening",
      "receipts",
      "produced",
      "consumed",
      "closing",
      "clearance",
    ]),
    historical_actual: d.historical_actual?.filter(at),
    historical_budget: d.historical_budget?.filter(at),
    campaign_bp: d.campaign_bp.filter(at),
    inventory_policy: table(d.inventory_policy, [
      "safety_qty",
      "target_qty",
      "norm_safety_qty",
      "norm_target_qty",
    ]),
  };
}
