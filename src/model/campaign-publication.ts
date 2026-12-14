import { publishPlan } from "./orders";
import { buildCampaigns } from "./campaigns";
import { configuredData } from "./business-data";
import { checkSchedule } from "./scheduler";
import type { Data, Workspace } from "./types";

/** Atomic publication: every month is materialized before changing the live version. */
export function approveCampaignPlan(
  d: Data,
  input: Workspace,
  months: string[] = [...new Set(input.plan?.rows.map((r) => r.month) || [])],
): Workspace {
  if (!input.plan) throw new Error("Сначала рассчитайте IBP");
  let w = publishPlan(d, input, input.plan, true);
  w.approvedCampaignCalendar = true;
  const configured = configuredData(d, w.config);
  if (
    !months.length ||
    months.some((m) => !w.plan!.rows.some((r) => r.month === m))
  )
    throw new Error("Выберите месяцы рассчитанного IBP");
  for (const month of [...new Set(months)].sort()) {
    if (!w.reconciliation?.some((r) => r.month === month))
      w = buildCampaigns(configured, w, month);
  }
  const errors = checkSchedule(w.operations, w.downs);
  if (errors.length) throw new Error("Утверждение отклонено: " + errors[0]);
  w.approvedCampaignCalendar = true;
  return w;
}
