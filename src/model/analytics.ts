import { forecastOrder } from "./order-timeline";
import { orderOTIF } from "./order-service";
import { inPeriod, lastPeriod } from "./selection";
import { budgetPlan } from "./business-plan";
import {
  sum,
  EPS,
  type Data,
  type Plan,
  type Workspace,
  type Order,
} from "./types";

export interface Slice {
  month: string;
  months?: string[];
  plant: string;
  group: string;
  unit: "M3" | "T";
}
export const percent = (value: number, total: number): number | null =>
  total > EPS ? (value / total) * 100 : null;
export function previousMonth(month: string): string | null {
  const [year, m] = month.split("-").map(Number);
  return m > 1 ? `${year}-${String(m - 1).padStart(2, "0")}` : null;
}
export function metrics(d: Data, p: Plan, s: Slice) {
  const items = new Map(d.item.map((i) => [i.item, i]));
  const group = (item: string) =>
    s.group === "ALL" || items.get(item)?.itemgroup === s.group;
  const rows = p.rows.filter(
    (r) =>
      inPeriod(r.month, s) &&
      (s.plant === "ALL" || r.plant === s.plant) &&
      (s.group === "ALL" || r.group === s.group) &&
      r.unit === s.unit,
  );
  const allocations = p.allocations.filter(
    (a) =>
      inPeriod(a.month, s) &&
      (s.plant === "ALL" || a.plant === s.plant) &&
      group(a.item) &&
      (!items.get(a.item)?.baseuom || items.get(a.item)?.baseuom === s.unit),
  );
  const demand = p.demand.filter(
    (r) => inPeriod(r.month, s) && r.unit === s.unit && group(r.item),
  );
  const requested = sum(demand, (r) => r.requested);
  // A site's contribution is not a coverage rate of its own (unallocated demand
  // has no site). Keep the same network denominator and label it explicitly.
  const covered = sum(demand, (r) =>
    s.plant === "ALL" && !p.selectedPlants?.length
      ? r.covered
      : sum(
          r.allocations.filter((a) => s.plant === "ALL" || a.plant === s.plant),
          (a) => a.qty,
        ),
  );
  const revenue = sum(allocations, (a) => a.cost + a.margin),
    margin = sum(allocations, (a) => a.margin);
  return {
    production: sum(rows, (r) => r.production),
    shipments: sum(allocations, (r) => r.qty),
    stock:
      sum(
        rows.filter((r) => r.month === lastPeriod(s)),
        (r) => r.closing,
      ) +
      sum(
        p.materials.filter(
          (r) =>
            r.month === lastPeriod(s) &&
            r.loc.startsWith("W_") &&
            items.get(r.item)?.itemtype === "FG" &&
            group(r.item) &&
            r.unit === s.unit &&
            (s.plant === "ALL" ||
              p.allocations.some(
                (a) =>
                  a.plant === s.plant &&
                  a.item === r.item &&
                  a.path.includes(r.loc),
              )),
        ),
        (r) => r.closing,
      ),
    reference: sum(rows, (r) => r.reference),
    requested,
    covered,
    uncovered:
      s.plant === "ALL" && !p.selectedPlants?.length
        ? Math.max(0, requested - covered)
        : null,
    coverage: percent(covered, requested),
    // A plant selection narrows contribution, never turns other plants' covered demand into a network deficit.
    networkUncovered: sum(demand, (r) => Math.max(0, r.requested - r.covered)),
    revenue,
    margin,
    marginRate: percent(margin, revenue),
  };
}
export function comparison(d: Data, w: Workspace, s: Slice) {
  const budget = budgetPlan(d);
  if (budget)
    return {
      label: "Бизнес-план 2027",
      kind: "budget" as const,
      metrics: metrics(d, budget, s),
    };
  const published = w.versions.at(-1);
  if (published)
    return {
      label: `Утверждённая ${published.id}`,
      kind: "published" as const,
      metrics: metrics(d, published.plan, s),
    };
  const previous = previousMonth(s.month);
  return previous && w.plan?.rows.some((r) => r.month === previous)
    ? {
        label: "Предыдущий месяц",
        kind: "previous" as const,
        metrics: metrics(d, w.plan, { ...s, month: previous }),
      }
    : null;
}
export interface ServiceRow {
  order: Order;
  good: boolean;
  late: boolean;
  incomplete: boolean;
  missing: boolean;
  due: string;
  forecast: string;
}
/** Forecast OTIF by whole order, never volume-weighted and never presented as fact.
 * Selected plant selects orders touching that site, but all their lines are evaluated.
 * Customer requested delivery date is immutable and defines the ±7-day window. */
export function service(
  d: Data,
  w: Workspace,
  s: Slice,
  cohort: "confirmed" | "active" = "confirmed",
) {
  const rows: ServiceRow[] = w.orders
    .filter(
      (o) =>
        o.status === "CONFIRMED" ||
        (cohort === "active" && o.status === "REQUEST"),
    )
    .map(forecastOrder)
    .filter(
      (o) =>
        s.group === "ALL" ||
        d.item.find((i) => i.item === o.item)?.itemgroup === s.group,
    )
    .filter(
      (o) =>
        s.plant === "ALL" ||
        o.lines.some((l) => l.plant === s.plant) ||
        (cohort === "active" && o.status === "REQUEST" && !o.lines.length),
    )
    .map((order) => {
      const status = orderOTIF(d, order);
      return {
        order,
        ...status,
        due: order.requested,
        forecast: status.delivery,
      };
    })
    .filter((r) => inPeriod(r.due, s));
  const good = rows.filter((r) => r.good).length;
  return {
    rows,
    total: rows.length,
    good,
    atRisk: rows.length - good,
    unchecked: rows.filter((r) => !r.order.lines.length).length,
    rate: rows.some((r) => r.order.lines.length)
      ? percent(good, rows.length)
      : null,
  };
}
export const LOAD_WATCH = 85;
export const LOAD_CRITICAL = 99;
export const SERVICE_TARGET = 95;
export function resourceLoads(
  d: Data,
  p: Plan,
  s: Pick<Slice, "month" | "plant"> &
    Partial<Pick<Slice, "months" | "group" | "unit">>,
) {
  const details = p.loadDetails?.filter(
    (r) =>
      inPeriod(r.month, s) &&
      (!s.group || s.group === "ALL" || r.group === s.group) &&
      (!s.unit || r.unit === s.unit),
  );
  const filtered =
    !!p.loadDetails?.length && ((!!s.group && s.group !== "ALL") || !!s.unit);
  const relevant = new Set(details?.map((r) => r.month + "|" + r.res));
  return p.loads
    .filter(
      (l) =>
        inPeriod(l.month, s) &&
        (s.plant === "ALL" || l.plant === s.plant) &&
        (!filtered || relevant.has(l.month + "|" + l.res)),
    )
    .map((l) => ({
      ...l,
      selectedUsed: filtered
        ? sum(
            details?.filter((r) => r.month === l.month && r.res === l.res) ||
              [],
            (r) => r.used,
          )
        : l.used,
    }))
    .map((l) => ({
      ...l,
      name: d.res.find((r) => r.res === l.res)?.resdescr || l.res,
      plantName:
        d.loc.find((r) => r.loc === l.plant)?.locdescr.replace("Свеза ", "") ||
        l.plant,
      rate: percent(l.used, l.available),
      status:
        l.available <= EPS
          ? l.used > EPS
            ? "Нет мощности"
            : "Нет доступных часов"
          : l.used > l.available + EPS
            ? "Перегрузка"
            : (l.used / l.available) * 100 >= LOAD_CRITICAL
              ? "Узкое место"
              : (l.used / l.available) * 100 >= LOAD_WATCH
                ? "Под наблюдением"
                : "Есть резерв",
    }))
    .sort(
      (a, b) =>
        Number(b.used > EPS && b.available <= EPS) -
          Number(a.used > EPS && a.available <= EPS) ||
        (b.rate ?? -1) - (a.rate ?? -1) ||
        b.used - a.used ||
        a.res.localeCompare(b.res),
    );
}
/** Clip operations to calendar days; sums occupied resource-hours, not pool utilization. */
export function dailyWorkload(w: Workspace, s: Pick<Slice, "month" | "plant">) {
  const days = new Map<string, number>();
  for (const op of w.operations) {
    if (s.plant !== "ALL" && op.plant !== s.plant) continue;
    const end = Date.parse(op.end + "Z");
    let at = Date.parse(op.start + "Z");
    if (!Number.isFinite(at) || !Number.isFinite(end)) continue;
    while (at < end) {
      const day = new Date(at).toISOString().slice(0, 10);
      const next = Date.parse(day + "T00:00:00Z") + 86400000;
      const until = Math.min(next, end);
      if (day.startsWith(s.month))
        days.set(day, (days.get(day) || 0) + (until - at) / 3600000);
      at = until;
    }
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, hours]) => ({ day, hours }));
}

/** Coverage of confirmed placement buckets by actual IBP allocations, not by their
 * own promise lines (which would tautologically report 100%). Forecast retains a
 * separate denominator in metrics(). Works on native or presentation workspaces. */
export function placedOrderCoverage(d: Data, w: Workspace, s: Slice) {
  const item = (id: string) => d.item.find((i) => i.item === id);
  const included = (id: string) =>
    (s.group === "ALL" || item(id)?.itemgroup === s.group) &&
    item(id)?.baseuom === s.unit;
  const site = (plant: string) =>
    s.plant === "ALL"
      ? !w.plan?.selectedPlants?.length || w.plan.selectedPlants.includes(plant)
      : plant === s.plant;
  const orders = w.orders.filter(
    (o) =>
      o.status === "CONFIRMED" && inPeriod(o.requested, s) && included(o.item),
  );
  const requested = sum(orders, (o) => o.qty),
    commitments = new Map<string, number>(),
    supply = new Map<string, number>();
  const key = (
    month: string,
    plant: string,
    item: string,
    customer: string,
    segment: string,
  ) => [month.slice(0, 7), plant, item, customer, segment].join("|");
  for (const o of orders)
    for (const l of o.lines.filter(
      (l) => inPeriod(l.promised, s) && site(l.plant),
    )) {
      const k = key(l.promised, l.plant, o.item, o.customer, o.segment);
      commitments.set(k, (commitments.get(k) || 0) + l.qty);
    }
  for (const a of w.plan!.allocations.filter(
    (a) => inPeriod(a.month, s) && included(a.item) && site(a.plant),
  )) {
    const k = key(a.month, a.plant, a.item, a.customer, a.segment);
    supply.set(k, (supply.get(k) || 0) + a.qty);
  }
  const covered = Math.min(
    requested,
    sum([...commitments], ([k, q]) => Math.min(q, supply.get(k) || 0)),
  );
  return { requested, covered, rate: percent(covered, requested) };
}
