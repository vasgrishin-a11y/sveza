import { num, sum, type Data, type Material, type Plan } from "./types";
export interface StockAction {
  month: string;
  loc: string;
  item: string;
  qty: number;
  sold: number;
  writtenOff: number;
  receipt: number;
  proceeds: number;
  cost: number;
  origin: string;
}
export type Cohort = { age: number; qty: number };
export function advanceCohorts(previous: Cohort[] | undefined, r: Material) {
  let cohorts = (
    previous || [
      { age: 0, qty: r.opening * 0.65 },
      { age: 90, qty: r.opening * 0.25 },
      { age: 180, qty: r.opening * 0.1 },
    ]
  ).map((c) => ({
    ...c,
    age:
      c.age +
      new Date(
        Number(r.month.slice(0, 4)),
        Number(r.month.slice(5)),
        0,
      ).getDate(),
  }));
  cohorts.push({ age: 0, qty: r.receipts + r.produced });
  cohorts.sort((a, b) => b.age - a.age);
  let left = r.consumed + (r.clearance || 0);
  for (const c of cohorts) {
    const take = Math.min(c.qty, left);
    c.qty -= take;
    left -= take;
  }
  return cohorts.filter((c) => c.qty > 0.0000001);
}
/** Explicit demo movements, not an age reset. 60% is sold at a discount; 40% is written off. */
export function stockProgram(
  d: Data,
  r: Material,
  previous: Cohort[] | undefined,
): { cohorts: Cohort[]; action?: StockAction } {
  const cohorts = advanceCohorts(previous, r),
    m = Number(r.month.slice(5)),
    old = sum(
      cohorts.filter((c) => c.age > 180),
      (c) => c.qty,
    );
  const policy = d.inventory_policy?.find(
    (p) => p.month === r.month && p.loc === r.loc && p.item === r.item,
  );
  const target = policy ? num(policy.target_qty) : null;
  const qty = Math.min(
    r.closing,
    Math.max(
      old * (m === 1 ? 1 / 3 : m === 2 ? 0.5 : 1),
      m >= 4 && target !== null ? Math.max(0, r.closing - target) : 0,
    ),
  );
  // Only real policies permit optional replenishment; no free inventory.
  const receipt =
    m >= 4 && target !== null ? Math.max(0, target - (r.closing - qty)) : 0;
  if (qty < 1e-7 && receipt < 1e-7) return { cohorts };
  let left = qty;
  for (const c of cohorts) {
    const take = Math.min(c.qty, left);
    c.qty -= take;
    left -= take;
  }
  if (receipt) cohorts.push({ age: 0, qty: receipt });
  const price =
    num(d.sales_price_input.find((x) => x.item === r.item)?.price_rub_uom) ||
    5000;
  const carrying = price * 0.6,
    sold = qty * 0.6,
    writtenOff = qty - sold;
  return {
    cohorts: cohorts.filter((c) => c.qty > 1e-7),
    action: {
      month: r.month,
      loc: r.loc,
      item: r.item,
      qty,
      sold,
      writtenOff,
      receipt,
      proceeds: sold * carrying * 0.7,
      cost: qty * carrying + receipt * carrying * 1.1,
      origin: "SYNTHETIC_FIFO_RECOVERY_V14",
    },
  };
}
