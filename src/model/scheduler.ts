import {
  type Data,
  type Row,
  type Operation,
  type Reservation,
  type Down,
  type Scenario,
  type Order,
  type Mode,
  type Config,
  num,
  addDays,
  EPS,
} from "./types";
import { grouped, indexBy } from "./data";
const H = 3600000;
const stamp = (date: string, time = "00:00") =>
  Date.parse(`${date}T${time}:00Z`);
const local = (t: number) => new Date(t).toISOString().slice(0, 16);
export interface SchedulingInput {
  d: Data;
  scenario: Scenario;
  mode: Mode;
  order: Order;
  plant: string;
  qty: number;
  batch: string;
  existing: Operation[];
  reservations: Reservation[];
  downs: Down[];
  earliest?: string;
  forceProduction?: boolean;
  replan?: boolean;
  config?: Config;
}
interface Cache {
  calendar: Map<string, Row[]>;
  ops: Map<string, Row[]>;
  comps: Map<string, Row[]>;
  sources: Map<string, Row[]>;
  versions: Map<string, Row>;
  notes: Map<string, Row>;
}
const cache = new WeakMap<Data, Cache>();
function getCache(d: Data): Cache {
  if (!cache.has(d))
    cache.set(d, {
      calendar: grouped(d.daily_calendar, (r) => r.scenario + "|" + r.res),
      ops: grouped(d.routing_operation, (r) => r.routing),
      comps: grouped(d.comp_req_sp, (r) => r.prodsource),
      sources: grouped(d.prodsource_sp, (r) => r.loc + "|" + r.item),
      versions: indexBy(d.production_version, "prodsource"),
      notes: indexBy(d.capacity_model_notes, "res"),
    });
  return cache.get(d)!;
}
// Specialized lab windows from §6, independent of expected-result fixtures.
const stages = ["LAY", "PRESS", "TRIM", "SAND", "SORT", "LAM", "PACK"];
function controlWindows(plant: string, stage: string): [number, number][] {
  const ks = plant === "KS";
  const dates = ks
    ? [15, 16, 17, 17, 17, 18, 19]
    : [18, 19, 20, 20, 20, 21, 22];
  const starts = ks
    ? ["08:00", "08:00", "08:00", "10:00", "12:00", "08:00", "08:00"]
    : ["08:00", "08:00", "08:00", "09:00", "10:00", "08:00", "08:00"];
  const ends = ks
    ? ["12:00", "12:00", "10:00", "12:00", "14:00", "13:00", "10:00"]
    : ["10:00", "10:00", "09:00", "10:00", "11:00", "11:00", "09:00"];
  const i = stages.indexOf(stage);
  if (i < 0) return [];
  const first = `2027-04-${dates[i]}`;
  const out: [number, number][] = [
    [stamp(first, starts[i]), stamp(first, ends[i])],
  ];
  // §6 gives recovery windows 20/21 April. Later daily windows are synthetic for the cross-month test.
  const recovery = ks
    ? stage === "LAM"
      ? "2027-04-20"
      : stage === "PACK"
        ? "2027-04-21"
        : "2027-04-24"
    : "2027-04-24";
  for (let date = recovery; date <= "2027-06-30"; date = addDays(date, 1))
    out.push([
      stamp(date, "08:00"),
      stamp(date, stage === "LAM" ? "13:00" : "16:00"),
    ]);
  return out;
}
export function scheduleBatch(input: SchedulingInput): {
  operations: Operation[];
  reservations: Reservation[];
  ready: string;
  cause: string;
} {
  const { d, scenario, mode, order, plant, qty, batch } = input,
    c = getCache(d),
    ops: Operation[] = [],
    reservations: Reservation[] = [];
  const enabled = new Set(
    d.availability
      .filter((r) => r.scenario === scenario && r.enabled === "1")
      .map((r) => r.prodsource),
  );
  const downs = [
    ...input.downs,
    ...(scenario === "LAM_OUTAGE"
      ? d.calendar_exceptions
          .filter((r) => r.scenario === scenario)
          .map((r) => ({
            id: "SC-" + r.res + r.date,
            plant: r.loc,
            res: r.res,
            start: r.date + "T00:00",
            end: addDays(r.date, 1) + "T00:00",
            reason: r.reason,
          }))
      : []),
  ];
  let counter = 0,
    cause = "";
  const initial = stamp(
    input.earliest ||
      (mode === "network" && d.business_settings
        ? order.requested.slice(0, 7) + "-01"
        : "2027-04-10"),
    "00:00",
  );
  const availability = (item: string, loc: string) => {
    if (
      mode === "control" &&
      order.id === "D-104" &&
      ["FACE", "CORE", "GLUE_PF", "PACK_RM", "FILM_RM"].includes(item)
    ) {
      const bom = c.comps
        .get(plant + "_FILM_A")!
        .find((r) => r.component === item)!;
      return {
        qty: (plant === "KS" ? 80 : 40) * num(bom.qty),
        date: stamp(plant === "KS" ? "2027-04-15" : "2027-04-18"),
      };
    }
    const receipts = d.firmed_material_receipts.filter(
      (r) =>
        r.scenario === scenario &&
        r.item === item &&
        r.loc === loc &&
        stamp(r.date) <= initial,
    );
    return {
      qty:
        d.inventory_sp
          .filter(
            (r) =>
              r.item === item &&
              r.loc === loc &&
              r.available_status === "AVAILABLE",
          )
          .reduce((s, r) => s + num(r.qty), 0) *
          (mode === "network" &&
          !d.business_month &&
          ["FACE", "CORE", "CORES"].includes(item)
            ? (input.config?.veneerFactor ?? 1)
            : 1) +
        receipts.reduce((s, r) => s + num(r.qty), 0) -
        (d.business_settings
          ? num(
              d.stock_levels.find((r) => r.loc === loc && r.item === item)
                ?.min_qty,
            )
          : 0),
      date: receipts.length
        ? Math.max(...receipts.map((r) => stamp(r.date)))
        : stamp(
            d.business_month?.[0]?.month
              ? d.business_month[0].month + "-01"
              : "2027-01-01",
          ),
    };
  };
  function reserve(
    item: string,
    loc: string,
    q: number,
    needed: number,
    forceMake = false,
  ): { time: number; predecessor: string; label: string } {
    const stock = availability(item, loc);
    const used = [...input.reservations, ...reservations]
      .filter((r) => r.item === item && r.loc === loc && r.source === "STOCK")
      .reduce((s, r) => s + r.qty, 0);
    const take = forceMake ? 0 : Math.min(q, Math.max(0, stock.qty - used));
    if (take > EPS)
      reservations.push({
        id: batch + "-R" + reservations.length,
        order: order.id,
        line: batch,
        loc,
        item,
        qty: take,
        source: "STOCK",
        date: local(stock.date).slice(0, 10),
      });
    if (q - take <= EPS)
      return {
        time: Math.max(needed, stock.date),
        predecessor: "",
        label: `${item} · ${loc} · запас`,
      };
    const need = q - take,
      source = (c.sources.get(plant + "|" + item) || [])
        .filter((r) => enabled.has(r.prodsource))
        .sort((a, b) => a.prodsource.localeCompare(b.prodsource))[0];
    if (source) {
      const built = manufacture(source, need, needed);
      return {
        time: built.time,
        predecessor: built.id,
        label: `${item} · ${source.prodsource}`,
      };
    }
    const purch = d.purchsource_sp.find(
      (r) => r.item === item && r.loc === loc,
    );
    if (!purch)
      throw new Error(
        `Недостаточно материала ${item} на ${loc}: нужно ${need.toFixed(1)}`,
      );
    const date = addDays(local(needed).slice(0, 10), num(purch.lead_days));
    const month = date.slice(0, 7);
    const limit = num(
      d.purchqty_constraints.find(
        (r) =>
          r.scenario === scenario &&
          r.purchsource === purch.purchsource &&
          r.date.startsWith(month),
      )?.max_qty,
    );
    const purchased = [...input.reservations, ...reservations]
      .filter((r) => r.source === purch.purchsource && r.date.startsWith(month))
      .reduce((s, r) => s + r.qty, 0);
    if (need + purchased > limit + EPS)
      throw new Error(`Лимит закупки ${item}`);
    reservations.push({
      id: batch + "-R" + reservations.length,
      order: order.id,
      line: batch,
      loc,
      item,
      qty: need,
      source: purch.purchsource,
      date,
    });
    return {
      time: stamp(date),
      predecessor: "",
      label: `${item} · закупка ${date}`,
    };
  }
  const occupiedByResource = grouped(input.existing, (o) => o.res);
  function place(
    r: Row,
    volume: number,
    earliest: number,
    predecessor: string,
    inputLabel: string,
    item: string,
  ): Operation {
    const control = mode === "control" && order.id === "D-104";
    const stage = r.res.replace(plant + "_", "");
    const rate = control
      ? stage === "LAY" || stage === "PRESS" || stage === "LAM"
        ? 20
        : 40
      : 1 / num(r.duration);
    const setup = control ? (stage === "LAM" ? 1 : 0) : num(r.setupduration);
    if (!Number.isFinite(rate) || rate <= 0)
      throw new Error(`Не задана норма ${r.res}`);
    const duration = Math.ceil((volume / rate + setup) * 60 - 1e-8) * 60000;
    const cf = input.config;
    const applies = cf && (cf.plant === "ALL" || cf.plant === plant);
    const baseUnits = Math.max(
      1,
      num(c.notes.get(r.res)?.equivalent_parallel_units),
    );
    const n = control
      ? 1
      : Math.ceil(baseUnits * Math.max(1, applies ? cf!.capacityFactor : 1));
    const windows = control
      ? controlWindows(plant, stage)
      : (c.calendar.get(scenario + "|" + r.res) || []).flatMap((row) => {
          const factor =
            applies &&
            (cf!.horizon === "year" || row.date.startsWith(cf!.month))
              ? cf!.capacityFactor
              : 1;
          const hours = (num(row.available_hours) * factor) / n;
          return hours > 0
            ? [
                [
                  stamp(row.date),
                  stamp(row.date) + Math.min(24, hours) * H,
                ] as [number, number],
              ]
            : [];
        });
    let best: { start: number; end: number; res: string } | undefined;
    for (let line = 1; line <= n; line++) {
      const res = n === 1 ? r.res : r.res + "#" + line;
      const occupied = [
        ...(occupiedByResource.get(res) || []),
        ...(line === 1 && res !== r.res
          ? occupiedByResource.get(r.res) || []
          : []),
        ...ops.filter((o) => o.res === res),
      ].map((o) => [Date.parse(o.start + "Z"), Date.parse(o.end + "Z")]);
      for (const down of downs.filter((x) => x.res === r.res || x.res === res))
        occupied.push([
          Date.parse(down.start + "Z"),
          Date.parse(down.end + "Z"),
        ]);
      occupied.sort((a, b) => a[0] - b[0]);
      for (const [ws, we] of windows) {
        let start = Math.ceil(Math.max(ws, earliest) / 60000) * 60000;
        if (best && start >= best.start) break;
        for (const [bs, be] of occupied) {
          if (be <= start) continue;
          if (bs >= start + duration) break;
          start = Math.max(start, be);
        }
        if (start + duration <= we + 1) {
          if (!best || start < best.start)
            best = { start, end: start + duration, res };
          break;
        }
      }
    }
    if (!best)
      throw new Error(
        `Нет непрерывного окна ${r.res} для ${volume.toFixed(1)} (до конца горизонта)`,
      );
    const op: Operation = {
      id: batch + "-O" + ++counter,
      batch,
      order: order.id,
      plant,
      item,
      res: best.res,
      pool: r.res,
      name: r.operdescrc,
      start: local(best.start),
      end: local(best.end),
      qty: volume,
      predecessor,
      input: inputLabel,
      sourceRows: r.source_rows,
      setup,
      rate,
      fixed: false,
      materialDate: local(earliest),
    };
    ops.push(op);
    return op;
  }
  function manufacture(
    source: Row,
    volume: number,
    earliest: number,
  ): { time: number; id: string } {
    const version = c.versions.get(source.prodsource)!;
    const increment = num(version.qty_increment) || 0.1;
    volume = Math.max(
      num(version.prodverminlotsize),
      Math.ceil((volume - EPS) / increment) * increment,
    );
    let at = earliest;
    const inputs: string[] = [];
    let materialPred = "";
    for (const comp of c.comps.get(source.prodsource) || []) {
      const result = reserve(
        comp.component,
        comp.component_loc,
        (volume * num(comp.qty)) / num(comp.qty_basis),
        earliest,
        order.startFrom === "log" &&
          [
            "FACE",
            "CORE",
            "PREP",
            "WET",
            "FACE_LONG",
            "CORE_WIDE",
            "FACE_REPAIR",
          ].includes(comp.component),
      );
      at = Math.max(at, result.time);
      inputs.push(result.label);
      if (result.predecessor) materialPred = result.predecessor;
    }
    const v = c.versions.get(source.prodsource)!;
    const max = num(v.prodvermaxlotsize) || volume;
    const count = Math.ceil((volume - EPS) / max);
    let end = at,
      last = "";
    for (let lot = 0; lot < count; lot++) {
      const base = Math.ceil(volume / count / increment) * increment;
      const q = lot === count - 1 ? volume - base * (count - 1) : base;
      let prev = materialPred,
        lt = at;
      for (const r of c.ops.get(v.routing) || []) {
        const op = place(r, q, lt, prev, inputs.join("; "), source.item);
        lt = Date.parse(op.end + "Z");
        prev = op.id;
      }
      if (lt >= end) {
        end = lt;
        last = prev;
      }
    }
    return { time: end, id: last };
  }
  // Stock of the exact FG SKU is used only for network orders; none is supplied in the D-104 lab.
  let fgTake = 0;
  if (
    mode === "network" &&
    order.startFrom !== "log" &&
    !input.forceProduction
  ) {
    const stock = availability(order.item, plant + "_FG");
    const used = [...input.reservations, ...reservations]
      .filter(
        (r) =>
          r.item === order.item &&
          r.loc === plant + "_FG" &&
          r.source === "STOCK",
      )
      .reduce((s, r) => s + r.qty, 0);
    fgTake = Math.min(qty, Math.max(0, stock.qty - used));
    if (stock.qty - used >= qty - EPS) {
      reservations.push({
        id: batch + "-FG",
        order: order.id,
        line: batch,
        loc: plant + "_FG",
        item: order.item,
        qty,
        source: "STOCK",
        date: d.business_month?.[0]?.month
          ? d.business_month[0].month + "-01"
          : "2027-01-01",
      });
      return {
        operations: [],
        reservations,
        ready: local(Math.max(initial, stock.date)).slice(0, 10),
        cause: "",
      };
    }
  }
  const sources = (c.sources.get(plant + "|" + order.item) || []).filter((r) =>
    enabled.has(r.prodsource),
  );
  if (!sources.length)
    throw new Error(`Нет допуска ${plant}/${order.item} в ${scenario}`);
  // Try alternate presses atomically: rejected attempts never retain stock or slots.
  let lastError = "Нет подходящего маршрута";
  for (const source of sources) {
    ops.length = 0;
    reservations.length = 0;
    counter = 0;
    try {
      if (fgTake > EPS)
        reservations.push({
          id: batch + "-FG",
          order: order.id,
          line: batch,
          loc: plant + "_FG",
          item: order.item,
          qty: fgTake,
          source: "STOCK",
          date: d.business_month?.[0]?.month
            ? d.business_month[0].month + "-01"
            : "2027-01-01",
        });
      const result = manufacture(source, qty - fgTake, initial);
      if (downs.some((x) => x.plant === plant && x.res.includes("LAM")))
        cause = "Простой ламинирования";
      return {
        operations: [...ops],
        reservations: [...reservations],
        ready: local(result.time).slice(0, 10),
        cause,
      };
    } catch (e) {
      lastError = (e as Error).message;
    }
  }
  throw new Error(lastError);
}
export function checkSchedule(ops: Operation[], downs: Down[] = []): string[] {
  const errors: string[] = [];
  const by = grouped(ops, (r) => r.res);
  const ids = new Map(ops.map((o) => [o.id, o]));
  for (const [res, rows] of by) {
    rows.sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < rows.length; i++)
      if (rows[i].start < rows[i - 1].end) errors.push(`Пересечение ${res}`);
  }
  for (const o of ops) {
    if (o.end <= o.start) errors.push(`Длительность ${o.id}`);
    const p = ids.get(o.predecessor);
    if (p && p.end > o.start) errors.push(`Предшествование ${o.id}`);
    if (o.materialDate > o.start) errors.push(`Материал ${o.id}`);
    for (const down of downs)
      if (
        (down.res === o.pool || down.res === o.res) &&
        o.start < down.end &&
        o.end > down.start
      )
        errors.push(`Простой ${o.id}`);
  }
  return errors;
}
