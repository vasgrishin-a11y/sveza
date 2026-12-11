import { calculatedOrderCoverage, orderDemandKey } from "./order-coverage";
import { demandInPlants, inPeriod, type PeriodSelection } from "./selection";
import type { Data, Workspace } from "./types";

export interface ShortageSlice extends PeriodSelection {
  group?: string;
  items?: string[];
  plant?: string;
  plants?: string[];
}

/** Extra acceptance is bounded by unfilled REQUEST volume, not by free forecast.
 * Match on native quantities; consume shared order volume once across demand rows.
 */
export function unconfirmedShortageCaps(
  d: Data,
  w: Workspace,
  slice: ShortageSlice = { month: w.config.month },
) {
  const remaining = new Map<string, number>();
  for (const { order, requested, covered } of calculatedOrderCoverage(
    w.plan,
    w.orders,
  )) {
    if (order.status !== "REQUEST") continue;
    const key = orderDemandKey(order);
    remaining.set(key, (remaining.get(key) || 0) + requested - covered);
  }
  const caps = new Map<string, number>();
  for (const r of w.plan?.demand || []) {
    if (
      !inPeriod(r.month, slice) ||
      (slice.group &&
        slice.group !== "ALL" &&
        d.item.find((i) => i.item === r.item)?.itemgroup !== slice.group) ||
      (slice.items?.length && !slice.items.includes(r.item)) ||
      !demandInPlants(r, { plant: slice.plant || "ALL", plants: slice.plants })
    )
      continue;
    const key = orderDemandKey(r),
      extra = Math.min(
        Math.max(0, r.requested - r.covered),
        remaining.get(key) || 0,
      );
    if (extra <= 0.05) continue;
    caps.set(r.month + "|" + r.id, r.covered + extra);
    remaining.set(key, Math.max(0, (remaining.get(key) || 0) - extra));
  }
  return caps;
}
