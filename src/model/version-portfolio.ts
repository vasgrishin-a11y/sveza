import { operationSelection } from "./gantt-selection";
import type { Workspace } from "./types";

/** Stable identity, not display name or whichever scenario happens to be selected. */
export function baselineWorkspace(all: Workspace[]) {
  const baseline = all.find((w) => w.meta?.caseId === "CASE-BASE");
  if (!baseline)
    throw new Error(
      "Базовая версия не найдена. Восстановите её перед созданием новой версии.",
    );
  return baseline;
}

/** Independent snapshot of the baseline registry and its actual commitment ledgers.
 * Provisional forecast operations must be rebuilt under the new version's parameters.
 * This does not copy IBP approval, quotas or parameter cards.
 */
export function inheritBaselinePortfolio(
  target: Workspace,
  baseline: Workspace,
) {
  const committed = new Set(
    baseline.orders
      .filter(
        (o) =>
          o.status === "CONFIRMED" ||
          o.status === "SHIPPED" ||
          o.lines.some((l) => l.shipped > 0),
      )
      .map((o) => o.id),
  );
  const batches = new Set(
    baseline.orders
      .filter((o) => committed.has(o.id))
      .flatMap((o) => o.lines.map((l) => l.batch)),
  );
  const ops = operationSelection(
    baseline.operations,
    (op) =>
      committed.has(op.order) ||
      batches.has(op.batch) ||
      !!baseline.campaigns
        ?.find((c) => c.id === op.batch)
        ?.assignments?.some((a) => committed.has(a.orderId)),
  );
  for (const op of baseline.operations)
    if (ops.has(op.id)) batches.add(op.batch);
  target.orders = structuredClone(baseline.orders);
  target.operations = structuredClone(
    baseline.operations.filter((op) => ops.has(op.id)),
  );
  target.reservations = structuredClone(
    baseline.reservations.filter(
      (r) => committed.has(r.order) || batches.has(r.line),
    ),
  );
  target.campaigns = structuredClone(
    baseline.campaigns?.filter((c) => batches.has(c.id)) || [],
  );
  target.productionOutputs = structuredClone(
    baseline.productionOutputs?.filter((o) => batches.has(o.batch)) || [],
  );
  target.supplyFlows = structuredClone(
    baseline.supplyFlows?.filter((f) => batches.has(f.batch)) || [],
  );
  target.productionOrders = structuredClone(
    baseline.productionOrders?.filter((p) =>
      p.requirements.some((r) => ops.has(r.operationId)),
    ) || [],
  );
  target.downs = structuredClone(baseline.downs);
  target.reconciliation = [];
  target.campaignDispatch = [];
  delete target.campaignOriginal;
  return target;
}
