import { type Order, type Plan } from "./types";

/** Same commercial bucket for demand and placed orders; no calendar promise required. */
export const orderDemandKey = (r: {
  month?: string;
  requested?: string | number;
  item: string;
  customer: string;
  segment: string;
}) =>
  [
    r.month || (typeof r.requested === "string" ? r.requested.slice(0, 7) : ""),
    r.item,
    r.customer,
    r.segment,
  ].join("|");

/** Consume each calculated allocation once. Existing commitments have priority over requests.
 * Quantities must already be in the same units (native model or presentation projection).
 * Does not publish a plan, modify orders, or use saved confirmation/forecast coverage.
 */
export function calculatedOrderCoverage(
  plan: Plan | undefined,
  orders: Order[],
) {
  const supply = new Map<string, number>();
  for (const a of plan?.allocations || []) {
    const key = orderDemandKey(a);
    supply.set(key, (supply.get(key) || 0) + Math.max(0, a.qty));
  }
  return orders
    .filter((o) => o.status === "REQUEST" || o.status === "CONFIRMED")
    .sort(
      (a, b) =>
        Number(b.status === "CONFIRMED") - Number(a.status === "CONFIRMED") ||
        a.requested.localeCompare(b.requested) ||
        a.id.localeCompare(b.id),
    )
    .map((order) => {
      const key = orderDemandKey(order),
        requested = Math.max(0, order.qty),
        covered = Math.min(requested, supply.get(key) || 0);
      supply.set(key, Math.max(0, (supply.get(key) || 0) - covered));
      return { order, requested, covered };
    });
}
