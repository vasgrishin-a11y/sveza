import { sum, type Plan, type Order } from "./types";
/** Consume allocation buckets once, in stable customer due-date order. No order is counted twice. */
export function monthlyOrderCoverage(p: Plan, orders: Order[]) {
  const buckets = p.allocations.map((a) => ({ ...a, left: a.qty }));
  const result = new Map<string, NonNullable<Order["ibpCoverage"]>>();
  for (const o of [...orders]
    .filter((o) => o.status !== "CANCELLED")
    .sort(
      (a, b) =>
        a.requested.localeCompare(b.requested) || a.id.localeCompare(b.id),
    )) {
    let left = o.qty;
    const cover: NonNullable<Order["ibpCoverage"]> = [];
    for (const a of buckets
      .filter(
        (a) =>
          a.item === o.item &&
          a.customer === o.customer &&
          a.month === o.requested.slice(0, 7),
      )
      .sort((a, b) => a.plant.localeCompare(b.plant))) {
      const qty = Math.min(left, a.left);
      if (qty <= 1e-6) continue;
      cover.push({ plant: a.plant, month: a.month, qty });
      a.left -= qty;
      left -= qty;
    }
    result.set(o.id, cover);
  }
  return result;
}
export const monthlyCovered = (o: Order) =>
  sum(o.ibpCoverage || [], (r) => r.qty);
