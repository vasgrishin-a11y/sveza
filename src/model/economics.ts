import { settingValue } from "./settings";
import {
  num,
  sum,
  type Data,
  type Plan,
  type Config,
  type CostBreakdown,
} from "./types";
export const COST_LABELS: Record<keyof CostBreakdown, string> = {
  raw: "Закупка сырья",
  finished: "Переделы готовой продукции",
  semi: "Переделы полуфабрикатов",
  electricity: "Электроэнергия",
  road: "Автотранспорт",
  rail: "Железнодорожный транспорт",
  sea: "Морской транспорт",
  holding: "Хранение",
  transitions: "Дополнительные переходы кампаний",
};
export const blankCosts = (): CostBreakdown => ({
  raw: 0,
  finished: 0,
  semi: 0,
  electricity: 0,
  road: 0,
  rail: 0,
  sea: 0,
  holding: 0,
  transitions: 0,
});
export function businessEconomics(d: Data, p: Plan, c: Config): Plan {
  if (!d.business_settings) return p;
  const cache = new Map<
    string,
    { raw: number; finished: number; semi: number }
  >();
  const src = new Map(d.prodsource_sp.map((r) => [r.prodsource, r]));
  function composition(
    id: string,
    depth = 0,
  ): { raw: number; finished: number; semi: number } {
    if (cache.has(id)) return cache.get(id)!;
    const s = src.get(id);
    if (!s || depth > 12) return { raw: 1, finished: 0, semi: 0 };
    const out = { raw: 0, finished: 0, semi: 0 };
    const conversion = num(
      d.production_cost_input.find((r) => r.prodsource === id)
        ?.conversion_rub_per_output_uom,
    );
    out[
      d.item.find((i) => i.item === s.item)?.itemtype === "FG"
        ? "finished"
        : "semi"
    ] += conversion;
    for (const comp of d.comp_req_sp.filter((r) => r.prodsource === id)) {
      const q = num(comp.qty) / num(comp.qty_basis),
        purchase = d.purchsource_sp.find(
          (r) => r.item === comp.component && r.loc === comp.component_loc,
        );
      if (purchase)
        out.raw +=
          q *
          num(
            d.purchase_price_input.find(
              (r) => r.purchsource === purchase.purchsource,
            )?.cost_rub_uom,
          );
      else {
        const child = d.prodsource_sp.find(
          (r) => r.loc === s.loc && r.item === comp.component,
        );
        if (child) {
          const z = composition(child.prodsource, depth + 1);
          out.raw += z.raw * q;
          out.finished += z.finished * q;
          out.semi += z.semi * q;
        }
      }
    }
    cache.set(id, out);
    return out;
  }
  const allocated = new Map<string, number>();
  for (const a of p.allocations) {
    const k = [a.month, a.plant, a.item].join("|");
    allocated.set(k, (allocated.get(k) || 0) + a.qty);
  }
  for (const a of p.allocations) {
    const applies =
      (c.horizon === "year" || a.month === c.month) &&
      (c.plant === "ALL" || a.plant === c.plant) &&
      (c.group === "ALL" ||
        d.item.find((i) => i.item === a.item)?.itemgroup === c.group);
    const costs = blankCosts();
    let freight = 0;
    for (let i = 0; i < a.path.length - 1; i++) {
      const lane = d.tlane_prod.find(
        (r) =>
          r.from_loc === a.path[i] &&
          r.to_loc === a.path[i + 1] &&
          r.item === a.item,
      );
      if (!lane) continue;
      const value =
        num(
          d.transport_cost_input.find((r) => r.lane === lane.lane)
            ?.cost_rub_uom,
        ) *
        a.qty *
        settingValue(d, c, "freight", {
          ...lane,
          month: a.month,
          plant: a.plant,
          loc: lane.to_loc,
        });
      freight += value;
      costs[
        lane.transport_mode === "SEA"
          ? "sea"
          : lane.transport_mode === "RAIL"
            ? "rail"
            : "road"
      ] += value;
    }
    const z = composition(
      a.source ||
        d.prodsource_sp.find((r) => r.loc === a.plant && r.item === a.item)
          ?.prodsource ||
        "",
    );
    const total = z.raw + z.finished + z.semi || 1,
      base = Math.max(0, a.cost - freight);
    costs.raw = (base * z.raw) / total;
    costs.finished = ((base * z.finished) / total) * 0.82;
    costs.semi = ((base * z.semi) / total) * 0.82;
    costs.electricity = ((base * (z.finished + z.semi)) / total) * 0.18;
    const originalEnergy = costs.electricity;
    costs.electricity *=
      (applies ? (c.energyFactor ?? 1) : 1) *
      settingValue(d, c, "energyCost", {
        month: a.month,
        plant: a.plant,
        item: a.item,
        loc: a.plant,
      });
    const row = p.rows.find(
      (r) => r.month === a.month && r.plant === a.plant && r.item === a.item,
    );
    const days = new Date(
      Number(a.month.slice(0, 4)),
      Number(a.month.slice(5)),
      0,
    ).getDate();
    const stock = row ? (row.opening + row.closing) / 2 : 0;
    costs.holding =
      ((stock *
        num(
          d.inventory_cost_ti.find(
            (r) => r.loc === a.plant + "_FG" && r.item === a.item,
          )?.cost_rub_uom_day,
        ) *
        days *
        a.qty) /
        (allocated.get([a.month, a.plant, a.item].join("|")) || 1)) *
      (applies ? (c.holdingFactor ?? 1) : 1) *
      settingValue(d, c, "holdingCost", {
        month: a.month,
        plant: a.plant,
        item: a.item,
        loc: a.plant + "_FG",
      });
    const revenue = (a.cost + a.margin) * (applies ? (c.priceFactor ?? 1) : 1);
    a.cost += costs.electricity - originalEnergy + costs.holding;
    a.margin = revenue - a.cost;
    a.costs = costs;
  }
  p.margin = sum(p.allocations, (a) => a.margin);
  p.revenue = sum(p.allocations, (a) => a.cost + a.margin);
  return p;
}

/** Replace, never accumulate, the detailed transition overlay for this month.
 * Original route setup costs remain inside conversion costs. Only synthetic
 * extra transition service is charged here. Unsold output is shown separately. */
export function campaignEconomics(
  w: import("./types").Workspace,
  month: string,
) {
  if (!w.plan) return;
  for (const a of w.plan.allocations.filter((a) => a.month === month)) {
    const old = a.costs?.transitions || 0;
    a.cost -= old;
    a.margin += old;
    if (a.costs) a.costs.transitions = 0;
  }
  const rows = new Map<
    string,
    { month: string; plant: string; item: string; cost: number; setup: number }
  >();
  for (const o of w.operations.filter((o) => o.start.startsWith(month))) {
    const lot = w.campaigns?.find((c) => c.id === o.batch);
    if (!lot) continue;
    const key = o.plant + "|" + lot.item;
    const r = rows.get(key) || {
      month,
      plant: o.plant,
      item: lot.item,
      cost: 0,
      setup: 0,
    };
    r.cost += o.transitionCost || 0;
    r.setup += o.setup;
    rows.set(key, r);
  }
  w.campaignEconomics = [
    ...(w.campaignEconomics || []).filter((r) => r.month !== month),
    ...rows.values(),
  ];
  for (const r of rows.values()) {
    const aa = w.plan.allocations.filter(
      (a) => a.month === month && a.plant === r.plant && a.item === r.item,
    );
    const total = sum(aa, (a) => a.qty);
    for (const a of aa) {
      const extra = total ? (r.cost * a.qty) / total : 0;
      a.cost += extra;
      a.margin -= extra;
      if (a.costs) a.costs.transitions = extra;
    }
  }
  w.plan.margin = sum(w.plan.allocations, (a) => a.margin);
  w.plan.revenue = sum(w.plan.allocations, (a) => a.cost + a.margin);
}
