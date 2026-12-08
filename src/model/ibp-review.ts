import { sum, type Data, type Workspace } from "./types";
import { defaultMarginTarget } from "./demand-economics";
import { monthlyCovered } from "./ibp-confirmation";

/** Five explicit baseline teaching cases, selected by real monthly exceptions, never calendar confirmations. */
export function seedBaselineReview(d: Data, w: Workspace) {
  if (
    !d.business_settings ||
    w.meta?.caseId !== "CASE-BASE" ||
    !w.approvedCalculation ||
    w.orders.some((o) => o.reviewReasons?.length)
  )
    return;
  const target = defaultMarginTarget(d);
  const candidates = w.orders
    .filter(
      (o) =>
        o.status === "REQUEST" &&
        o.id.startsWith("ЗК-01-") &&
        o.requested.startsWith("2027-01"),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  let count = 0;
  for (const o of candidates) {
    const aa = w.plan!.allocations.filter(
      (a) =>
        a.item === o.item &&
        a.customer === o.customer &&
        a.month === o.requested.slice(0, 7),
    );
    const revenue = sum(aa, (a) => a.cost + a.margin),
      rate = revenue > 0 ? (100 * sum(aa, (a) => a.margin)) / revenue : null;
    const reasons: string[] = [];
    if (monthlyCovered(o) + 0.05 < o.qty)
      reasons.push("Месячный IBP покрывает не весь запрошенный объём");
    if (rate !== null && rate + 1e-6 < target)
      reasons.push(
        `МД ${rate.toFixed(1)}% ниже цели ${target.toFixed(1)}% — согласуйте экономику заказа`,
      );
    if (!reasons.length) continue;
    o.reviewReasons = reasons;
    if (++count === 5) break;
  }
}
