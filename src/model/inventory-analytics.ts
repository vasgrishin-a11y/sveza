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
    let cohorts = pools.get(key) || [
      { age: 0, qty: r.opening * 0.65 },
      { age: 90, qty: r.opening * 0.25 },
      { age: 180, qty: r.opening * 0.1 },
    ];
    const days = new Date(
      Number(r.month.slice(0, 4)),
      Number(r.month.slice(5)),
      0,
    ).getDate();
    cohorts = cohorts.map((c) => ({ ...c, age: c.age + days }));
    cohorts.push({ age: 0, qty: r.receipts + r.produced });
    let consumed = r.consumed;
    cohorts.sort((a, b) => b.age - a.age);
    for (const c of cohorts) {
      const take = Math.min(c.qty, consumed);
      c.qty -= take;
      consumed -= take;
    }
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
