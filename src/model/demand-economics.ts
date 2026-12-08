import { externalEstimate } from "./full-demand";
import {
  sum,
  num,
  type Workspace,
  type Data,
  type DemandResult,
} from "./types";
import { settingValue } from "./settings";
/** Economic upper scenario, NOT feasible cover: lowest source + transport cost,
 * disregarding finite resource, purchasing, warehouse and transport limits. */
export function demandPotential(d: Data, w: Workspace, r: DemandResult) {
  const c = w.config,
    month = r.month;
  const cost = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return Infinity;
    const s = d.prodsource_sp.find((s) => s.prodsource === id);
    if (!s) return Infinity;
    const visited = new Set([...seen, id]);
    let value =
      num(
        d.production_cost_input.find((x) => x.prodsource === id)
          ?.conversion_rub_per_output_uom,
      ) *
      settingValue(d, c, "conversionCost", {
        month,
        item: s.item,
        plant: s.loc,
        loc: s.loc,
      });
    for (const comp of d.comp_req_sp.filter((x) => x.prodsource === id)) {
      const purchases = d.purchsource_sp.filter(
        (x) => x.item === comp.component && x.loc === comp.component_loc,
      );
      const choices = [
        ...purchases.map(
          (p) =>
            num(
              d.purchase_price_input.find(
                (x) => x.purchsource === p.purchsource,
              )?.cost_rub_uom,
            ) *
            settingValue(d, c, "rawPrice", {
              month,
              item: p.item,
              plant: s.loc,
              loc: p.loc,
            }),
        ),
        ...d.prodsource_sp
          .filter((x) => x.item === comp.component && x.loc === s.loc)
          .map((x) => cost(x.prodsource, visited)),
      ];
      if (!choices.length) return Infinity;
      value +=
        (num(comp.qty) / (num(comp.qty_basis) || 1)) * Math.min(...choices);
    }
    return value;
  };
  const route = (from: string, seen = new Set<string>()): number => {
    if (from === r.customer) return 0;
    if (seen.has(from)) return Infinity;
    return Math.min(
      Infinity,
      ...d.tlane_prod
        .filter((x) => x.item === r.item && x.from_loc === from)
        .map(
          (l) =>
            num(
              d.transport_cost_input.find((x) => x.lane === l.lane)
                ?.cost_rub_uom,
            ) *
              settingValue(d, c, "freight", { ...l, month, loc: l.to_loc }) +
            route(l.to_loc, new Set([...seen, from])),
        ),
    );
  };
  const candidates = d.prodsource_sp
    .filter(
      (s) => s.item === r.item && !c.settings?.disabledPlants.includes(s.loc),
    )
    .map((s) => {
      const price =
        num(
          d.sales_price_input.find(
            (x) =>
              x.item === r.item &&
              (x.loc === r.customer || x.customer === r.customer),
          )?.price_rub_uom,
        ) *
        settingValue(d, c, "price", {
          month,
          item: r.item,
          customer: r.customer,
          segment: r.segment,
          plant: s.loc,
        }) *
        (1 -
          settingValue(
            d,
            c,
            "discount",
            {
              month,
              item: r.item,
              customer: r.customer,
              segment: r.segment,
              plant: s.loc,
            },
            0,
          ));
      return {
        price,
        unitMargin: price - cost(s.prodsource) - route(s.loc + "_FG"),
      };
    })
    .filter((x) => Number.isFinite(x.unitMargin) && x.price > 0)
    .sort((a, b) => b.unitMargin - a.unitMargin);
  const best = candidates[0];
  return best
    ? {
        margin: best.unitMargin * r.requested,
        incremental: best.unitMargin * Math.max(0, r.requested - r.covered),
        rate: (100 * best.unitMargin) / best.price,
      }
    : (() => {
        const e = externalEstimate(d, r.item, r.customer);
        return {
          margin: (e.price - e.cost) * r.requested,
          incremental:
            (e.price - e.cost) * Math.max(0, r.requested - r.covered),
          rate: ((e.price - e.cost) / e.price) * 100,
          estimated: true,
        };
      })();
}
export const demandMargin = (r: DemandResult) =>
  sum(r.allocations, (a) => a.margin);
export function defaultMarginTarget(d: Data) {
  const revenue = sum(d.business_plan || [], (r) => num(r.revenue));
  return revenue
    ? Math.round((100 * sum(d.business_plan, (r) => num(r.margin))) / revenue)
    : 35;
}
