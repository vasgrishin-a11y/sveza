import { sum, type Data, type Workspace, type Plan } from "./types";
/** A view-only product slice; never mutates the calculation or drops shared resource load. */
export function materialClosure(d: Data, items: string[]) {
  const selected = new Set(items);
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of d.comp_req_sp)
      if (selected.has(r.item) && !selected.has(r.component)) {
        selected.add(r.component);
        changed = true;
      }
  }
  return selected;
}
export function itemSlice(w: Workspace, items: string[], d?: Data): Workspace {
  if (!items.length) return w;
  const materialSet = d ? materialClosure(d, items) : new Set(items);
  const set = new Set(items),
    product = (r: { item: string }) => set.has(r.item);
  const plan = (p: Plan): Plan => {
    const allocations = p.allocations.filter(product),
      groups = new Set(p.rows.filter(product).map((r) => r.group)),
      details = p.loadDetails?.filter((r) => groups.has(r.group));
    const relevant = new Set(details?.map((x) => x.month + "|" + x.res));
    return {
      ...p,
      externalSupply: p.externalSupply?.filter(product),
      stockActions: p.stockActions?.filter((r) => materialSet.has(r.item)),
      rows: p.rows.filter(product),
      allocations,
      demand: p.demand.filter(product),
      materials: p.materials.filter((r) => materialSet.has(r.item)),
      replenishments: p.replenishments?.filter(product),
      loadDetails: details,
      loads: p.loads.filter((r) => relevant.has(r.month + "|" + r.res)),
      margin: sum(allocations, (r) => r.margin),
      revenue: sum(allocations, (r) => r.margin + r.cost),
    };
  };
  const campaigns = (w.campaigns || []).filter(product),
    ids = new Set(campaigns.map((g) => g.id));
  return {
    ...w,
    plan: w.plan ? plan(w.plan) : undefined,
    versions: w.versions.map((v) => ({ ...v, plan: plan(v.plan) })),
    orders: w.orders.filter(product),
    campaigns,
    operations: w.operations.filter((o) => ids.has(o.batch)),
    campaignPrograms: Object.fromEntries(
      Object.entries(w.campaignPrograms || {}).map(([m, p]) => [
        m,
        {
          ...p,
          needs: p.needs.filter(product),
          campaigns: p.campaigns.filter(product),
        },
      ]),
    ),
  };
}
export function itemData(d: Data, items: string[]): Data {
  if (!items.length) return d;
  const next = { ...d };
  const closure = materialClosure(d, items);
  for (const table of [
    "business_plan",
    "business_material",
    "historical_actual",
    "historical_budget",
    "inventory_policy",
  ])
    next[table] =
      d[table]?.filter((r) =>
        table === "business_material" || table === "inventory_policy"
          ? closure.has(r.item)
          : items.includes(r.item),
      ) || [];
  return next;
}
