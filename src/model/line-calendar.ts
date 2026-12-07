import { num, type Config, type Data, type Down } from "./types";
const H = 3600000;
const calendars = new WeakMap<Data, Map<string, Data[string][number]>>();
function calendar(d: Data) {
  let m = calendars.get(d);
  if (!m) {
    m = new Map(
      d.daily_calendar.map((r) => [r.res + "|" + r.date + "|" + r.scenario, r]),
    );
    calendars.set(d, m);
  }
  return m;
}
export function concreteLineCount(d: Data, pool: string, config?: Config) {
  const plant = pool.split("_")[0],
    applies = config && (config.plant === "ALL" || config.plant === plant);
  const base = Math.max(
    1,
    num(
      d.capacity_model_notes?.find((r) => r.res === pool)
        ?.equivalent_parallel_units,
    ),
  );
  return Math.ceil(base * Math.max(1, applies ? config.capacityFactor : 1));
}
export function concreteLineWindow(
  d: Data,
  pool: string,
  date: string,
  scenario: string,
  config?: Config,
): [number, number] {
  const row = calendar(d).get(pool + "|" + date + "|" + scenario);
  const applies =
    config &&
    (config.plant === "ALL" || config.plant === pool.split("_")[0]) &&
    (config.horizon === "year" || date.startsWith(config.month));
  const outage =
    scenario === "LAM_OUTAGE" &&
    d.calendar_exceptions?.some(
      (r) => r.scenario === scenario && r.res === pool && r.date === date,
    );
  const hours = outage
    ? 0
    : Math.min(
        24,
        Math.max(
          0,
          (num(row?.available_hours) * (applies ? config.capacityFactor : 1)) /
            concreteLineCount(d, pool, config),
        ),
      );
  const start = Date.parse(date + "T00:00Z");
  return [start, start + hours * H];
}
/** Available concrete-line hours, clipped to the visible window, with unioned downtime. */
export function concreteLineNorm(
  d: Data,
  res: string,
  date: string,
  scenario: string,
  config?: Config,
  downs: Down[] = [],
  clipStart = -Infinity,
  clipEnd = Infinity,
) {
  const pool = res.split("#")[0],
    [ws, we] = concreteLineWindow(d, pool, date, scenario, config);
  const a = Math.max(ws, clipStart),
    b = Math.min(we, clipEnd);
  if (b <= a) return 0;
  const blocked = downs
    .filter((x) => x.res === pool || x.res === res)
    .map((x) => [
      Math.max(a, Date.parse(x.start + "Z")),
      Math.min(b, Date.parse(x.end + "Z")),
    ])
    .filter(([s, e]) => e > s)
    .sort((x, y) => x[0] - y[0]);
  let lost = 0,
    end = a;
  for (const [s, e] of blocked) {
    lost += Math.max(0, e - Math.max(end, s));
    end = Math.max(end, e);
  }
  return Math.max(0, (b - a - lost) / H);
}
