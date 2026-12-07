import type { Data, Plan } from "./types";
/** Teaching policy in native material units; not an approved plant stock norm. */
export function materialStockNorm(d: Data, r: Plan["materials"][number]) {
  const wood = /^(LOG|LOGS)$/.test(r.item),
    purchased = d.purchsource_sp.some((p) => p.item === r.item);
  const days = wood
    ? 10
    : purchased
      ? 15
      : /^(PREP|PREPS|WET|WETS)$/.test(r.item)
        ? 1
        : 3;
  const monthDays = new Date(
    Number(r.month.slice(0, 4)),
    Number(r.month.slice(5)),
    0,
  ).getDate();
  const norm = (Math.max(0, r.consumed) / monthDays) * days,
    delta = r.closing - norm;
  return {
    days,
    norm,
    delta,
    ratio: norm > 0 ? delta / norm : null,
    unit: r.unit,
    synthetic: true,
  };
}
