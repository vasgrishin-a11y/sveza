export const MONTHS = Array.from(
  { length: 12 },
  (_, i) => `2027-${String(i + 1).padStart(2, "0")}`,
);
export interface PeriodSelection {
  month: string;
  months?: string[];
}
export function selectedMonths(s: PeriodSelection): string[] {
  const valid = [
    ...new Set(
      (s.months?.length ? s.months : [s.month]).filter((m) =>
        MONTHS.includes(m),
      ),
    ),
  ].sort();
  return valid.length ? valid : ["2027-01"];
}
export const inPeriod = (date: string, s: PeriodSelection) =>
  selectedMonths(s).includes(date.slice(0, 7));
export const lastPeriod = (s: PeriodSelection) => selectedMonths(s).at(-1)!;
export const firstPeriod = (s: PeriodSelection) => selectedMonths(s)[0];
export const periodDays = (s: PeriodSelection) =>
  selectedMonths(s).reduce(
    (n, m) =>
      n + new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate(),
    0,
  );
/** Stocks are snapshots; flows add across periods, stocks never do. */
export function closingStock<T extends { month: string; closing: number }>(
  rows: T[],
  s: PeriodSelection,
) {
  return rows
    .filter((r) => r.month === lastPeriod(s))
    .reduce((n, r) => n + r.closing, 0);
}
export function openingStock<T extends { month: string; opening: number }>(
  rows: T[],
  s: PeriodSelection,
) {
  return rows
    .filter((r) => r.month === firstPeriod(s))
    .reduce((n, r) => n + r.opening, 0);
}

/** A network deficit is not assigned to one site: filter rows by their candidate sites. */
export function demandInPlants(
  row: import("./types").DemandResult,
  selection: { plant: string; plants?: string[] },
) {
  const selected = selection.plants?.length
    ? selection.plants
    : selection.plant === "ALL"
      ? []
      : [selection.plant];
  if (!selected.length) return true;
  const candidates = [
    ...row.allocations.map((a) => a.plant),
    ...(row.constraints || [])
      .map((c) => c.plant)
      .filter((p): p is string => !!p),
  ];
  return !candidates.length || candidates.some((p) => selected.includes(p));
}
