import { operationSelection } from "./gantt-selection";
import type { Workspace } from "./types";

/** One resolver for navigation, row selection and rendering. Never infer ownership
 * from SKU alone: a shared campaign must explicitly assign volume to the order.
 */
export function orderOperationSelection(w: Workspace, selected: string[]) {
  const ids = new Set(selected);
  const orders = w.orders.filter((o) => ids.has(o.id));
  const batches = new Set(orders.flatMap((o) => o.lines.map((l) => l.batch)));
  const planning = new Set(selected);
  const materializedBatches = new Set(w.operations.map((op) => op.batch));
  for (const p of Object.values(w.campaignPrograms || {}))
    for (const c of p.campaigns) {
      // A customer owns its assigned executable lots, not every sibling lot in
      // the parent monthly campaign. Fall back to planningId only for ledgers
      // that do not yet carry concrete batch links.
      const assigned = c.assignments.filter((a) => ids.has(a.orderId));
      const concrete = (w.campaigns || []).some(
        (lot) =>
          lot.planningId === c.id &&
          materializedBatches.has(lot.id) &&
          (batches.has(lot.id) ||
            lot.assignments?.some((a) => ids.has(a.orderId))),
      );
      if (ids.has(c.id) || (assigned.length && !concrete)) planning.add(c.id);
    }
  for (const c of w.campaigns || [])
    if (
      ids.has(c.id) ||
      ids.has(c.orderId) ||
      c.assignments?.some((a) => ids.has(a.orderId)) ||
      planning.has(c.planningId || "")
    )
      batches.add(c.id);
  const requirements = new Set(
    w.productionOrders
      ?.filter((p) => ids.has(p.id))
      .flatMap((p) => p.requirements.map((r) => r.operationId)),
  );
  return operationSelection(
    w.operations,
    (op) =>
      ids.has(op.order) ||
      batches.has(op.batch) ||
      planning.has(op.planningId || "") ||
      requirements.has(op.id),
  );
}

/** All plant/month fragments, including operations crossing midnight/month-end. */
export function orderOperationScopes(w: Workspace, selected: string[]) {
  const ids = orderOperationSelection(w, selected);
  const scopes = new Map<
    string,
    { plant: string; month: string; count: number }
  >();
  for (const op of w.operations.filter((op) => ids.has(op.id))) {
    const last = new Date(Date.parse(op.end + "Z") - 1)
      .toISOString()
      .slice(0, 7);
    for (let month = op.start.slice(0, 7); month <= last; ) {
      const key = op.plant + "|" + month;
      const scope = scopes.get(key) || { plant: op.plant, month, count: 0 };
      scope.count++;
      scopes.set(key, scope);
      const [year, m] = month.split("-").map(Number);
      month = new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 7);
    }
  }
  return [...scopes.values()].sort(
    (a, b) => a.month.localeCompare(b.month) || a.plant.localeCompare(b.plant),
  );
}
