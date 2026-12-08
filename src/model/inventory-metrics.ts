import { sum, type Plan } from "./types";
/** One definition for table DIO, monthly charts and heatmap. No internal transfers in network turnover. */
export function inventoryMetrics(
  p: Plan,
  rows: Plan["materials"],
  months: string[],
  network: boolean,
) {
  const selected = rows.filter((r) => months.includes(r.month));
  const average =
    sum(selected, (r) => (r.opening + r.closing) / 2) /
    Math.max(1, months.length);
  const flow = network
    ? sum(
        p.allocations.filter(
          (a) =>
            months.includes(a.month) && selected.some((r) => r.item === a.item),
        ),
        (a) => a.qty,
      )
    : sum(selected, (r) => r.consumed);
  const days = sum(months, (m) =>
    new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate(),
  );
  return {
    average,
    flow,
    dio: flow > 0 ? (average / flow) * days : null,
    turnover: average > 0 ? ((flow / average) * 365) / days : null,
  };
}
