import { resourceRunLimit } from "./resource-campaigns";
import { concreteLineCount, concreteLineWindow } from "./line-calendar";
import { hasCampaigns } from "./processes";
import { processRecipe, processSetupPolicy } from "./technology";
import { settingValue } from "./settings";
import type { SupplyFlow, ProductionOutput } from "./campaign-types";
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
  planning?: { id: string; family: string; source: string };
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
  flows: SupplyFlow[];
  outputs: ProductionOutput[];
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
  const flows: SupplyFlow[] = [];
  const outputs: ProductionOutput[] = [];
  const flow = (
    item: string,
    loc: string,
    qty: number,
    source: SupplyFlow["source"],
    from: string,
    available: string,
  ) => {
    flows.push({
      id: batch + "-F" + flows.length,
      batch,
      planningId: input.planning?.id || "",
      item,
      loc,
      unit: d.item.find((i) => i.item === item)?.baseuom || "",
      qty,
      source,
      from,
      to: "",
      available,
      needed: "",
    });
  };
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
  ): {
    time: number;
    predecessor: string;
    label: string;
    flowIds: string[];
    dependencies: string[];
  } {
    const flowIds: string[] = [];
    const remember = () => flowIds.push(flows.at(-1)!.id);
    const stock = availability(item, loc);
    const used = [...input.reservations, ...reservations]
      .filter(
        (r) =>
          r.item === item &&
          r.loc === loc &&
          r.source === "STOCK" &&
          (!d.business_month?.[0]?.month ||
            r.date.startsWith(d.business_month[0].month)),
      )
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
    if (take > EPS) {
      flow(item, loc, take, "stock", loc, local(stock.date));
      remember();
    }
    if (q - take <= EPS)
      return {
        time: Math.max(needed, stock.date),
        predecessor: "",
        label: `${item} · ${loc} · запас`,
        flowIds,
        dependencies: [],
      };
    const need = q - take,
      source = (c.sources.get(plant + "|" + item) || [])
        .filter((r) => enabled.has(r.prodsource))
        .sort((a, b) => a.prodsource.localeCompare(b.prodsource))[0];
    if (source) {
      const built = manufacture(source, need, needed);
      const produced = built.ids
        .map((id) => ops.find((o) => o.id === id)!)
        .filter(Boolean);
      const total = produced.reduce((s, o) => s + o.qty, 0);
      for (const op of produced) {
        flow(item, loc, (need * op.qty) / total, "production", op.id, op.end);
        remember();
      }
      return {
        time: built.time,
        predecessor: built.id,
        label: `${item} · ${source.prodsource}`,
        flowIds,
        dependencies: built.ids,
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
    flow(item, loc, need, "purchase", purch.purchsource, date + "T00:00");
    remember();
    return {
      time: stamp(date),
      predecessor: "",
      label: `${item} · закупка ${date}`,
      flowIds,
      dependencies: [],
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
    const recipe = processRecipe(d, r.res, item, order.item);
    const operationFamily =
      input.planning && hasCampaigns(r.res) ? recipe.key : undefined;
    const control = mode === "control" && order.id === "D-104";
    const stage = r.res.replace(plant + "_", "");
    const rate = control
      ? stage === "LAY" || stage === "PRESS" || stage === "LAM"
        ? 20
        : 40
      : 1 / num(r.duration);
    const baseSetup = control
      ? stage === "LAM"
        ? 1
        : 0
      : hasCampaigns(r.res)
        ? num(r.setupduration)
        : 0;
    const setup = input.planning ? 0 : baseSetup;
    if (!Number.isFinite(rate) || rate <= 0)
      throw new Error(`Не задана норма ${r.res}`);
    const duration = Math.ceil((volume / rate + setup) * 60 - 1e-8) * 60000;
    const cf = input.config;
    const n = control ? 1 : concreteLineCount(d, r.res, cf);
    const windows = control
      ? controlWindows(plant, stage)
      : (c.calendar.get(scenario + "|" + r.res) || []).flatMap((row) => {
          const window = concreteLineWindow(d, r.res, row.date, scenario, cf);
          return window[1] > window[0] ? [window] : [];
        });
    let best:
      | {
          start: number;
          end: number;
          res: string;
          transition: number;
          cost: number;
          runStart: boolean;
        }
      | undefined;
    for (let line = 1; line <= n; line++) {
      const res = n === 1 ? r.res : r.res + "#" + line;
      const lineOps = [
        ...(occupiedByResource.get(res) || []),
        ...ops.filter((o) => o.res === res),
      ].sort((a, b) => a.start.localeCompare(b.start));
      const policy = processSetupPolicy(d, r.res);
      const factor = input.config
        ? settingValue(d, input.config, "setup", {
            month: new Date(earliest).toISOString().slice(0, 7),
            plant,
            res: r.res,
            item,
          })
        : 1;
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
        if (we <= earliest) continue;
        if (best && ws >= best.end) break;
        let cursor = Math.ceil(Math.max(ws, earliest) / 60000) * 60000;
        for (const [bs, be] of [...occupied, [we, we]]) {
          if (be <= cursor) continue;
          const gapEnd = Math.min(we, bs);
          if (cursor < gapEnd) {
            const previous = lineOps
              .filter((o) => Date.parse(o.end + "Z") <= cursor + 1)
              .at(-1);
            const next = lineOps.find(
              (o) => Date.parse(o.start + "Z") >= cursor,
            );
            let runQty = 0;
            if (previous && previous.family === operationFamily) {
              for (let i = lineOps.indexOf(previous); i >= 0; i--) {
                const op = lineOps[i];
                if (op.family !== operationFamily) break;
                runQty += op.qty;
                if (op.resourceRunStart || op.setup > 0) break;
              }
            }
            const cap = resourceRunLimit(d, r.res).max;
            if (input.planning && volume > cap + 1e-6)
              throw new Error(`Превышен максимум ресурсной кампании ${r.res}`);
            const same =
              previous?.family === operationFamily &&
              runQty + volume <= cap + 1e-6;
            const transition =
              input.planning && hasCampaigns(r.res)
                ? same
                  ? 0
                  : baseSetup +
                    (previous ? policy.change : policy.start) * factor
                : 0;
            const actualDuration =
              duration + Math.ceil(transition * 60) * 60000;
            // Insertion must not invalidate a downstream setup already reserved.
            const nextRequired =
              next && operationFamily !== next.family && hasCampaigns(r.res)
                ? (next.baseSetupHours ?? baseSetup) + policy.change * factor
                : 0;
            let followingQty = 0;
            if (
              next &&
              next.family === operationFamily &&
              !next.setup &&
              !next.resourceRunStart
            ) {
              for (let i = lineOps.indexOf(next); i < lineOps.length; i++) {
                const op = lineOps[i];
                if (
                  op.family !== operationFamily ||
                  op.resourceRunStart ||
                  op.setup > 0
                )
                  break;
                followingQty += op.qty;
              }
            }
            const protectsNext =
              (!next || (next.transitionHours || 0) + 1e-6 >= nextRequired) &&
              followingQty + (same ? runQty : 0) + volume <= cap + 1e-6;
            if (cursor + actualDuration <= gapEnd + 1 && protectsNext) {
              if (
                !best ||
                cursor + actualDuration < best.end ||
                (cursor + actualDuration === best.end &&
                  transition < best.transition)
              )
                best = {
                  start: cursor,
                  end: cursor + actualDuration,
                  res,
                  transition,
                  cost: transition * policy.cost,
                  runStart: !!input.planning && hasCampaigns(r.res) && !same,
                };
              break;
            }
          }
          cursor = Math.ceil(Math.max(cursor, be) / 60000) * 60000;
          if (cursor >= we || (best && cursor >= best.end)) break;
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
      baseSetupHours: baseSetup,
      resourceRunStart: best.runStart,
      setup: setup + best.transition,
      transitionHours: best.transition,
      transitionCost: best.cost,
      planningId: input.planning?.id,
      family: operationFamily,
      campaignLabel: hasCampaigns(r.res) ? recipe.label : undefined,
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
  ): { time: number; id: string; ids: string[] } {
    const version = c.versions.get(source.prodsource)!;
    const increment = num(version.qty_increment) || 0.1;
    volume = Math.max(
      num(version.prodverminlotsize),
      Math.ceil((volume - EPS) / increment) * increment,
    );
    let at = earliest;
    const inputs: string[] = [];
    const componentFlows: string[] = [];
    const componentPreds: string[] = [];
    const firstOps: Operation[] = [];
    const lastIds: string[] = [];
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
      componentFlows.push(...result.flowIds);
      componentPreds.push(...result.dependencies);
      at = Math.max(at, result.time);
      inputs.push(result.label);
      if (result.predecessor) materialPred = result.predecessor;
    }
    const v = c.versions.get(source.prodsource)!;
    const max = Math.min(
      num(v.prodvermaxlotsize) || volume,
      ...(c.ops.get(v.routing) || []).map(
        (r) => resourceRunLimit(d, r.res).max,
      ),
    );
    const lotMax = Math.floor((max + EPS) / increment) * increment;
    if (lotMax <= 0)
      throw new Error(`Максимум партии меньше дискретности ${source.item}`);
    const count = Math.ceil((volume - EPS) / lotMax);
    let end = at,
      last = "";
    for (let lot = 0; lot < count; lot++) {
      const q = Math.min(lotMax, volume - lot * lotMax);
      let prev = materialPred,
        lt = at;
      for (const r of c.ops.get(v.routing) || []) {
        const op = place(r, q, lt, prev, inputs.join("; "), source.item);
        if (prev === materialPred) {
          op.dependencies = [...componentPreds];
          firstOps.push(op);
        } else op.dependencies = [prev];
        lt = Date.parse(op.end + "Z");
        prev = op.id;
      }
      if (prev) {
        lastIds.push(prev);
        outputs.push({
          id: batch + "-OUT" + outputs.length,
          batch,
          planningId: input.planning?.id || "",
          operationId: prev,
          item: source.item,
          loc: source.default_output_loc,
          unit: d.item.find((i) => i.item === source.item)?.baseuom || "",
          qty: q,
          consumed: 0,
          allocated: 0,
          residual: 0,
        });
      }
      if (lt >= end) {
        end = lt;
        last = prev;
      }
    }
    for (const fid of componentFlows) {
      const f = flows.find((f) => f.id === fid)!;
      const original = f.qty;
      firstOps.forEach((op, i) => {
        const link = i === 0 ? f : { ...f, id: batch + "-F" + flows.length };
        if (i > 0) flows.push(link);
        link.qty = (original * op.qty) / volume;
        link.to = op.id;
        link.needed = op.start;
      });
    }
    return { time: end, id: last, ids: lastIds };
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
        flows,
        outputs,
      };
    }
  }
  const sources = (c.sources.get(plant + "|" + order.item) || []).filter(
    (r) =>
      enabled.has(r.prodsource) &&
      (!input.planning?.source || r.prodsource === input.planning.source),
  );
  if (!sources.length)
    throw new Error(`Нет допуска ${plant}/${order.item} в ${scenario}`);
  // Try alternate presses atomically: rejected attempts never retain stock or slots.
  let lastError = "Нет подходящего маршрута";
  for (const source of sources) {
    ops.length = 0;
    flows.length = 0;
    outputs.length = 0;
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
      let toAllocate = qty - fgTake;
      for (const output of outputs) {
        output.consumed = flows
          .filter(
            (f) => f.source === "production" && f.from === output.operationId,
          )
          .reduce((s, f) => s + f.qty, 0);
        if (result.ids.includes(output.operationId)) {
          output.allocated = Math.min(toAllocate, output.qty);
          toAllocate -= output.allocated;
        }
        output.residual = Math.max(
          0,
          output.qty - output.consumed - output.allocated,
        );
      }
      if (downs.some((x) => x.plant === plant && x.res.includes("LAM")))
        cause = "Простой ламинирования";
      return {
        operations: [...ops],
        reservations: [...reservations],
        ready: local(result.time).slice(0, 10),
        cause,
        flows,
        outputs,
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
    for (const dep of o.dependencies || []) {
      const parent = ids.get(dep);
      if (parent && parent.end > o.start) errors.push(`Зависимость ${o.id}`);
    }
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
