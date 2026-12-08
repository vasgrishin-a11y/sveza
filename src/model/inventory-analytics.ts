import { advanceCohorts } from "./stock-program";
import type { Data, Plan } from "./types";
/** FIFO roll-forward; additions enter at age zero, opening cohorts are explicit demo assumptions. */
export function inventoryAging(p: Plan) {
  const pools = new Map<string, { age: number; qty: number }[]>();
  const out: {
    month: string;
    loc: string;
    item: string;
    fresh: number;
    slow: number;
    obsolete: number;
  }[] = [];
  for (const r of [...p.materials].sort((a, b) =>
    a.month.localeCompare(b.month),
  )) {
    const key = r.loc + "|" + r.item;
    const cohorts = advanceCohorts(pools.get(key), r);
    pools.set(key, cohorts);
    out.push({
      month: r.month,
      loc: r.loc,
      item: r.item,
      fresh: cohorts.filter((c) => c.age <= 90).reduce((n, c) => n + c.qty, 0),
      slow: cohorts
        .filter((c) => c.age > 90 && c.age <= 180)
        .reduce((n, c) => n + c.qty, 0),
      obsolete: cohorts
        .filter((c) => c.age > 180)
        .reduce((n, c) => n + c.qty, 0),
    });
  }
  return out;
}
export function inventoryPrice(d: Data, item: string) {
  const sell = d.sales_price_input?.find((r) => r.item === item);
  if (sell) return Number(sell.price_rub_uom) * 0.6;
  const source = d.purchsource_sp.find((r) => r.item === item);
  return (
    Number(
      d.purchase_price_input.find((r) => r.purchsource === source?.purchsource)
        ?.cost_rub_uom,
    ) || 5000
  );
}
