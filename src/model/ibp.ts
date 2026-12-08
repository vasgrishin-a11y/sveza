import { stockProgram, type Cohort, type StockAction } from "./stock-program";
import { settingValue } from "./settings";
import {
  type Data,
  type Row,
  type Config,
  type Plan,
  type PlanRow,
  type DemandResult,
  type Allocation,
  type Constraint,
  type Material,
  type Order,
  num,
  sum,
  round,
  EPS,
} from "./types";
import { grouped, indexBy } from "./data";
interface State {
  loadDetails: Map<string, number>;
  stock: Map<string, number>;
  hours: Map<string, number>;
  bought: Map<string, number>;
  made: Map<string, number>;
  limits: Map<string, number>;
  used: Map<string, number>;
  received: Map<string, number>;
  shipped: Map<string, number>;
  lanes: Map<string, number>;
}
const key = (loc: string, item: string) => loc + "|" + item;
const clone = (s: State): State =>
  Object.fromEntries(
    Object.entries(s).map(([k, v]) => [k, new Map(v)]),
  ) as unknown as State;
const inc = (m: Map<string, number>, k: string, q: number) =>
  m.set(k, (m.get(k) || 0) + q);
export function calculateIBP(
  d: Data,
  config: Config,
  orders: Order[] = [],
): Plan {
  const items = indexBy(d.item, "item"),
    src = indexBy(d.prodsource_sp, "prodsource"),
    versions = indexBy(d.production_version, "prodsource");
  const comps = grouped(d.comp_req_sp, (r) => r.prodsource),
    caps = grouped(d.prod_cap_req_sp, (r) => r.prodsource),
    byOutput = grouped(d.prodsource_sp, (r) => key(r.loc, r.item));
  const enabled = new Set(
    d.availability
      .filter((r) => r.scenario === config.scenario && r.enabled === "1")
      .map((r) => r.prodsource),
  );
  const purchase = grouped(d.purchsource_sp, (r) => key(r.loc, r.item)),
    prices = indexBy(d.purchase_price_input, "purchsource"),
    conv = indexBy(d.production_cost_input, "prodsource");
  const scenarioRows = (t: string) =>
    d[t].filter((r) => r.scenario === config.scenario);
  const pLimits = new Map(
    scenarioRows("purchqty_constraints").map((r) => [
      r.date.slice(0, 7) + "|" + r.purchsource,
      num(r.max_qty),
    ]),
  );
  const transport = indexBy(d.transport_cost_input, "lane"),
    shipLimits = indexBy(d.shipqty_constraints, "lane"),
    stockMin = new Map(
      d.stock_levels.map((r) => [key(r.loc, r.item), num(r.min_qty)]),
    );
  const sales = new Map(
    d.sales_price_input.map((r) => [key(r.loc, r.item), num(r.price_rub_uom)]),
  );
  const graph = grouped(d.tlane_prod, (r) => key(r.from_loc, r.item));
  const routeCache = new Map<string, Row[][]>();
  function paths(from: string, to: string, item: string): Row[][] {
    const k = [from, to, item].join("|");
    if (routeCache.has(k)) return routeCache.get(k)!;
    const result: Row[][] = [];
    function walk(at: string, path: Row[], visited: Set<string>) {
      if (at === to) {
        result.push(path);
        return;
      }
      if (path.length >= 3) return;
      for (const lane of graph.get(key(at, item)) || [])
        if (!visited.has(lane.to_loc))
          walk(
            lane.to_loc,
            [...path, lane],
            new Set([...visited, lane.to_loc]),
          );
    }
    walk(from, [], new Set([from]));
    result.sort(
      (a, b) =>
        sum(a, (r) => num(transport.get(r.lane)?.cost_rub_uom)) -
          sum(b, (r) => num(transport.get(r.lane)?.cost_rub_uom)) ||
        a
          .map((r) => r.lane)
          .join()
          .localeCompare(b.map((r) => r.lane).join()),
    );
    routeCache.set(k, result);
    return result;
  }
  const discount = (
    month: string,
    item: string,
    customer: string,
    segment: string,
    plant: string,
  ) =>
    1 -
    Math.min(
      1,
      Math.max(
        0,
        settingValue(
          d,
          config,
          "discount",
          { month, item, customer, segment, plant },
          0,
        ),
      ),
    );
  const costCache = new Map<string, number>(),
    standardCache = new Map<string, number>();
  function unitCost(
    id: string,
    month: string,
    stack = new Set<string>(),
  ): number {
    const cacheKey = id + "|" + month;
    if (costCache.has(cacheKey)) return costCache.get(cacheKey)!;
    if (stack.has(id)) return 1e12;
    const s = src.get(id)!;
    let c =
      num(conv.get(id)?.conversion_rub_per_output_uom) *
      settingValue(d, config, "conversionCost", {
        month,
        item: s.item,
        plant: s.loc,
        loc: s.loc,
      });
    for (const r of comps.get(id) || []) {
      const ps = purchase.get(key(r.component_loc, r.component))?.[0];
      const ms = (byOutput.get(key(s.loc, r.component)) || []).filter((x) =>
        enabled.has(x.prodsource),
      );
      const u = ps
        ? num(prices.get(ps.purchsource)?.cost_rub_uom) *
          settingValue(d, config, "rawPrice", {
            month,
            item: r.component,
            loc: r.component_loc,
            plant: s.loc,
          })
        : ms.length
          ? Math.min(
              ...ms.map((x) =>
                unitCost(x.prodsource, month, new Set([...stack, id])),
              ),
            )
          : d.firmed_material_receipts.some(
                (x) => x.item === r.component && x.loc === r.component_loc,
              )
            ? 0
            : 1e9;
      c += (num(r.qty) / num(r.qty_basis)) * u;
    }
    costCache.set(cacheKey, c);
    return c;
  }
  const plants = d.loc
    .filter((r) => r.loc_type === "PLANT")
    .map((r) => r.loc)
    .sort();
  const fg = d.item.filter((r) => r.itemtype === "FG");
  let rootGroup = "OTHER",
    rootUnit = "M3";
  let state: State = {
    loadDetails: new Map(),
    stock: new Map(),
    hours: new Map(),
    bought: new Map(),
    made: new Map(),
    limits: new Map(),
    used: new Map(),
    received: new Map(),
    shipped: new Map(),
    lanes: new Map(),
  };
  for (const r of d.inventory_sp) {
    let q = num(r.qty);
    if (
      [
        "FACE",
        "CORE",
        "CORES",
        "FACE_LONG",
        "CORE_WIDE",
        "FACE_REPAIR",
      ].includes(r.item)
    )
      q *= config.veneerFactor;
    inc(state.stock, key(r.loc, r.item), q);
  }
  const rows: PlanRow[] = [],
    results: DemandResult[] = [],
    allocations: Allocation[] = [],
    loads: Plan["loads"] = [],
    loadDetails: NonNullable<Plan["loadDetails"]> = [],
    materials: Material[] = [];
  const stockActions: StockAction[] = [],
    cohorts = new Map<string, Cohort[]>();
  const replenishments: NonNullable<Plan["replenishments"]> = [];
  let lastReason = "";
  let lastConstraint: Constraint | undefined;
  const months = Array.from(
    { length: 12 },
    (_, i) => `2027-${String(i + 1).padStart(2, "0")}`,
  );
  const priorities = new Map(
    d.demand_stream.map((r) => [r.dmdstream, num(r.priority)]),
  );
  for (const month of months) {
    for (const r of d.stock_levels)
      stockMin.set(
        key(r.loc, r.item),
        num(r.min_qty) * settingValue(d, config, "safety", { ...r, month }),
      );
    const laneFactor = (parameter: string, lane: import("./types").Row) =>
      settingValue(d, config, parameter, {
        ...lane,
        month,
        plant: lane.from_loc.split("_")[0],
        loc: lane.to_loc,
      });
    const warehouseFactor = (parameter: string, loc: string, item = "") =>
      settingValue(d, config, parameter, { month, loc, item });
    const changed = config.horizon === "year" || month === config.month;
    const capFactor = changed ? config.capacityFactor : 1;
    const costFactor = changed ? config.costFactor : 1;
    const affects = (plant: string) =>
      config.plant === "ALL" || config.plant === plant;
    if (d.business_settings)
      for (const r of d.inventory_policy?.filter((r) => r.month === month) ||
        [])
        stockMin.set(key(r.loc, r.item), num(r.safety_qty));
    state.loadDetails = new Map();
    state.hours = new Map();
    state.bought = new Map();
    state.made = new Map();
    state.limits = new Map();
    state.used = new Map();
    state.received = new Map();
    state.shipped = new Map();
    state.lanes = new Map();
    for (const r of scenarioRows("rescapacity").filter((r) =>
      r.date.startsWith(month),
    ))
      state.hours.set(
        r.res,
        num(r.netavailbucketcapacity) * (affects(r.loc) ? capFactor : 1),
      );
    const initialHours = new Map(state.hours),
      opening = new Map(state.stock);
    for (const r of scenarioRows("firmed_material_receipts").filter((r) =>
      r.date.startsWith(month),
    )) {
      inc(state.stock, key(r.loc, r.item), num(r.qty));
      inc(state.received, key(r.loc, r.item), num(r.qty));
    }
    for (const r of scenarioRows("production_limits").filter((r) =>
      r.date.startsWith(month),
    ))
      state.limits.set(
        key(r.loc, r.group),
        num(r.max_qty) *
          (affects(r.loc)
            ? capFactor * (changed ? (config.productionFactor ?? 1) : 1)
            : 1),
      );
    function consume(item: string, loc: string, q: number, depth = 0): boolean {
      if (q <= EPS) return true;
      if (depth > 12) {
        lastReason = "Цикл BOM";
        return false;
      }
      const k = key(loc, item);
      const free = Math.max(
        0,
        (state.stock.get(k) || 0) - (stockMin.get(k) || 0),
      );
      const take = Math.min(free, q);
      inc(state.stock, k, -take);
      inc(state.used, k, take);
      let need = q - take;
      if (need < EPS) return true;
      const ps = purchase.get(k)?.[0];
      if (ps) {
        const rem =
          (pLimits.get(month + "|" + ps.purchsource) || 0) -
          (state.bought.get(ps.purchsource) || 0);
        if (rem + EPS < need) {
          lastReason = `Лимит закупки ${item} (${loc})`;
          lastConstraint = {
            kind: "material",
            object: item,
            plant: loc.split("_")[0],
            required: need,
            available: Math.max(0, rem),
            unit: items.get(item)?.baseuom || "",
          };
          return false;
        }
        inc(state.bought, ps.purchsource, need);
        inc(state.received, k, need);
        inc(state.used, k, need);
        return true;
      }
      const plant = loc.split("_")[0];
      const choices = (byOutput.get(key(plant, item)) || [])
        .filter((r) => enabled.has(r.prodsource))
        .sort(
          (a, b) =>
            unitCost(a.prodsource, month) - unitCost(b.prodsource, month) ||
            a.prodsource.localeCompare(b.prodsource),
        );
      for (const s of choices) {
        const snap = clone(state);
        if (make(s.prodsource, need, depth + 1)) {
          inc(state.stock, k, -need);
          inc(state.used, k, need);
          return true;
        }
        state = snap;
      }
      if (!choices.length) lastReason = `Нет материала ${item} (${loc})`;
      return false;
    }
    function make(id: string, q: number, depth = 0): boolean {
      const s = src.get(id)!,
        v = versions.get(id)!;
      q = Math.max(
        num(v.prodverminlotsize),
        Math.ceil((q - EPS) / (num(v.qty_increment) || 0.1)) *
          (num(v.qty_increment) || 0.1),
      );
      if (!enabled.has(id)) {
        lastReason = "Вариант не допущен";
        return false;
      }
      const product = items.get(s.item)!;
      const group = product.itemgroup;
      if (product.itemtype === "FG") {
        const lk = key(s.loc, group);
        if ((state.limits.get(lk) || 0) + EPS < q) {
          lastReason = `Лимит выпуска ${s.loc}/${group}`;
          lastConstraint = {
            kind: "production",
            object: s.item,
            plant: s.loc,
            required: q,
            available: state.limits.get(lk) || 0,
            unit: product.baseuom,
          };
          return false;
        }
        inc(state.limits, lk, -q);
      }
      const lots = Math.ceil((q - EPS) / num(v.prodvermaxlotsize));
      for (const c of caps.get(id) || []) {
        const h =
          (q * num(c.qty_hours)) /
            num(c.output_basis) /
            settingValue(d, config, "speed", {
              month,
              plant: s.loc,
              res: c.res,
              item: s.item,
            }) +
          lots *
            num(c.setup_hours) *
            settingValue(d, config, "setup", {
              month,
              plant: s.loc,
              res: c.res,
              item: s.item,
            });
        if ((state.hours.get(c.res) || 0) + EPS < h) {
          lastReason = `Мощность ${c.res}`;
          lastConstraint = {
            kind: "capacity",
            object: c.res,
            plant: s.loc,
            required: h,
            available: state.hours.get(c.res) || 0,
            unit: "H",
          };
          return false;
        }
        inc(state.hours, c.res, -h);
        inc(state.loadDetails, [c.res, rootGroup, rootUnit].join("|"), h);
      }
      for (const c of comps.get(id) || [])
        if (
          !consume(
            c.component,
            c.component_loc,
            (q * num(c.qty)) / num(c.qty_basis),
            depth + 1,
          )
        )
          return false;
      const k = key(s.default_output_loc, s.item);
      inc(state.stock, k, q);
      inc(state.made, k, q);
      return true;
    }
    const demand = d.independent_demand
      .filter((r) => r.date.startsWith(month))
      .map((r) => ({ ...r }));
    // Confirmed orders consume the forecast on customer × SKU × segment × month; only excess is added.
    const firm = new Map<string, number>();
    for (const o of orders.filter(
      (o) => o.status === "CONFIRMED" || o.status === "SHIPPED",
    ))
      for (const l of o.lines.filter((l) => l.promised.startsWith(month)))
        inc(firm, [o.customer, o.item, o.segment].join("|"), l.qty);
    for (const [k, q] of firm) {
      const [customer, item, segment] = k.split("|"),
        matching = demand.filter(
          (r) =>
            r.loc === customer && r.item === item && r.dmdstream === segment,
        );
      const excess = Math.max(0, q - sum(matching, (r) => num(r.demandqty)));
      if (excess > EPS)
        demand.push({
          demand_id: "EXCESS-" + k,
          item,
          loc: customer,
          dmdstream: segment,
          date: month + "-01",
          period_grain: "MONTH",
          demandqty: String(excess),
          unit: items.get(item)!.baseuom,
        });
    }
    const userPriority = (r: Record<string, string>) => {
      const i =
        config.settings?.priorities.findIndex(
          (p) =>
            p.id ===
            (p.kind === "segment"
              ? r.dmdstream
              : p.kind === "client"
                ? r.loc
                : r.item),
        ) ?? -1;
      return i < 0 ? 1000 : i;
    };
    demand.sort(
      (a, b) =>
        // Existing commercial commitments retain priority over discretionary forecast.
        (config.marginScores || config.demandPriority?.length
          ? Number(!firm.has([a.loc, a.item, a.dmdstream].join("|"))) -
            Number(!firm.has([b.loc, b.item, b.dmdstream].join("|")))
          : 0) ||
        (config.demandPriority
          ? Number(!config.demandPriority.includes(month + "|" + a.demand_id)) -
            Number(!config.demandPriority.includes(month + "|" + b.demand_id))
          : 0) ||
        (config.marginScores?.[month + "|" + b.demand_id] || 0) -
          (config.marginScores?.[month + "|" + a.demand_id] || 0) ||
        userPriority(a) - userPriority(b) ||
        (a.dmdstream === config.prioritySegment
          ? 0
          : priorities.get(a.dmdstream) || 9) -
          (b.dmdstream === config.prioritySegment
            ? 0
            : priorities.get(b.dmdstream) || 9) ||
        a.demand_id.localeCompare(b.demand_id),
    );
    for (const r of demand) {
      const group = items.get(r.item)!.itemgroup;
      rootGroup = group;
      rootUnit = r.unit;
      const scaled =
        num(r.demandqty) *
        (changed && (config.group === "ALL" || config.group === group)
          ? config.demandFactor
          : 1);
      // A reduction of forecast never shrinks already accepted commitments. Distribute
      // their floor across matching demand rows (rather than adding the orders twice).
      const demandTotal = sum(
        demand.filter(
          (x) =>
            x.loc === r.loc && x.item === r.item && x.dmdstream === r.dmdstream,
        ),
        (x) => num(x.demandqty),
      );
      const floor =
        (firm.get([r.loc, r.item, r.dmdstream].join("|")) || 0) *
        (demandTotal ? num(r.demandqty) / demandTotal : 0);
      const desired = d.business_settings ? Math.max(scaled, floor) : scaled;
      let left = desired;
      const entries: Allocation[] = [];
      let reason = "Нет допустимого маршрута поставки";
      const constraints = new Map<string, Constraint>();
      const origins = [
        ...new Set(
          d.sku
            .filter(
              (x) =>
                x.item === r.item &&
                x.role === "STORE" &&
                (!d.business_settings || x.loc.endsWith("_FG")),
            )
            .map((x) => x.loc),
        ),
      ];
      const candidates: {
        origin: string;
        plant: string;
        source: string;
        path: Row[];
        cost: number;
      }[] = [];
      for (const origin of origins) {
        const plant = origin.endsWith("_FG") ? origin.split("_")[0] : "";
        const possible = plant
          ? (byOutput.get(key(plant, r.item)) || []).filter((s) =>
              enabled.has(s.prodsource),
            )
          : [];
        const sourceChoices = possible.length ? possible : [null];
        for (const path of paths(origin, r.loc, r.item))
          for (const s of sourceChoices) {
            if (!standardCache.has(r.item))
              standardCache.set(
                r.item,
                Math.min(
                  ...d.prodsource_sp
                    .filter(
                      (x) => x.item === r.item && enabled.has(x.prodsource),
                    )
                    .map((x) => unitCost(x.prodsource, month)),
                ),
              );
            const standard = standardCache.get(r.item)!;
            const c = s
              ? unitCost(s.prodsource, month) *
                (affects(plant) ? costFactor : 1)
              : Number.isFinite(standard)
                ? standard
                : 0;
            candidates.push({
              origin,
              plant,
              source: s?.prodsource || "",
              path,
              cost:
                c +
                sum(
                  path,
                  (l) =>
                    num(transport.get(l.lane)?.cost_rub_uom) *
                    laneFactor("freight", l),
                ),
            });
          }
      }
      candidates.sort(
        (a, b) =>
          a.cost - b.cost ||
          a.plant.localeCompare(b.plant) ||
          a.source.localeCompare(b.source),
      );
      for (const c of candidates) {
        if (left < EPS) break;
        const days = new Date(
          Number(month.slice(0, 4)),
          Number(month.slice(5)),
          0,
        ).getDate();
        const decisionKey = month + "|" + r.demand_id;
        const ceiling = config.demandAcceptanceCaps?.[decisionKey];
        let max = Math.min(
          left,
          ceiling === undefined
            ? left
            : Math.max(0, ceiling - (desired - left)),
        );
        const intake = d.business_settings
          ? d.distribution_capacity?.find(
              (x) => x.month === month && x.item === r.item,
            )
          : undefined;
        const intakeKey = "FLEET|" + r.item;
        if (intake) {
          const available = Math.max(
            0,
            num(intake.available_qty) *
              (config.logisticsFactor ?? 1) *
              settingValue(d, config, "throughput", {
                month,
                item: r.item,
                loc: r.loc,
                plant: c.plant,
              }) -
              (state.lanes.get(intakeKey) || 0),
          );
          if (available < left - EPS) {
            reason =
              "Недостаточно провозной способности распределительной сети";
            constraints.set(intakeKey, {
              kind: "logistics",
              object: intake.resource,
              plant: c.plant,
              required: left,
              available,
              unit: r.unit,
            });
          }
          max = Math.min(max, available);
        }
        const price =
          (sales.get(key(r.loc, r.item)) || 0) *
          discount(month, r.item, r.loc, r.dmdstream, c.plant) *
          settingValue(d, config, "price", {
            month,
            item: r.item,
            customer: r.loc,
            segment: r.dmdstream,
            plant: c.plant,
          }) *
          (changed &&
          affects(c.plant) &&
          (config.group === "ALL" ||
            items.get(r.item)?.itemgroup === config.group)
            ? (config.priceFactor ?? 1)
            : 1);
        if (d.business_settings && !config.fullDemand && price < c.cost) {
          reason =
            "Немаржинальная продажа: цена ниже переменных затрат и доставки";
          constraints.set("margin", {
            kind: "margin",
            object: r.item,
            plant: c.plant,
            required: c.cost,
            available: price,
            unit: "RUB",
          });
          continue;
        }
        for (const lane of c.path) {
          const free = Math.max(
            0,
            num(shipLimits.get(lane.lane)?.max_per_day) *
              laneFactor("throughput", lane) *
              days -
              (state.lanes.get(lane.lane) || 0),
          );
          if (free < max - EPS) {
            reason = "Недостаточно мощности перевозки по маршруту";
            constraints.set("lane" + lane.lane, {
              kind: "logistics",
              object: lane.lane,
              plant: c.plant,
              required: left,
              available: free,
              unit: r.unit,
            });
          }
          max = Math.min(max, free);
        }
        for (const lane of c.path.filter((x) => x.to_loc.startsWith("W_"))) {
          const wh = d.warehouse_limits.find(
            (w) => w.loc === lane.to_loc && w.uom === r.unit,
          );
          if (!wh) continue;
          const free = Math.max(
            0,
            num(wh.max_throughput_day) *
              warehouseFactor("throughput", wh.loc) *
              days -
              (state.lanes.get("WH|" + lane.to_loc + "|" + r.unit) || 0),
          );
          if (free < max - EPS) {
            reason = "Недостаточно мощности обработки на складе";
            constraints.set("warehouse" + lane.to_loc, {
              kind: "logistics",
              object: lane.to_loc,
              plant: c.plant,
              required: left,
              available: free,
              unit: r.unit,
            });
          }
          max = Math.min(max, free);
        }
        if (max < EPS) {
          if (
            intake &&
            num(intake.available_qty) *
              (config.logisticsFactor ?? 1) *
              settingValue(d, config, "throughput", {
                month,
                item: r.item,
                loc: r.loc,
                plant: c.plant,
              }) -
              (state.lanes.get(intakeKey) || 0) <=
              EPS
          ) {
            reason =
              "Недостаточно провозной способности распределительной сети";
            continue;
          }

          reason =
            intake && max <= 0
              ? "Недостаточно провозной способности распределительной сети"
              : "Лимит отгрузки/пропускной способности";
          const object =
            c.path.find((x) => x.to_loc.startsWith("W_"))?.to_loc ||
            c.path[0]?.to_loc ||
            r.loc;
          constraints.set("logistics" + object, {
            kind: "logistics",
            object,
            plant: c.plant,
            required: left,
            available: Math.max(0, max),
            unit: r.unit,
          });
          continue;
        }
        const snap = clone(state);
        const trial = (q: number) => {
          state = clone(snap);
          return consume(r.item, c.origin, q);
        };
        let feasible = trial(max);
        if (!feasible) {
          reason = lastReason;
          if (lastConstraint)
            constraints.set(lastConstraint.kind + lastConstraint.object, {
              ...lastConstraint,
            });
          let lo = 0,
            hi = max;
          for (let i = 0; i < 16; i++) {
            const mid = (lo + hi) / 2;
            if (trial(mid)) lo = mid;
            else hi = mid;
          }
          max = Math.floor(lo * 10) / 10;
        }
        if (max < 0.1) {
          state = snap;
          continue;
        }
        if (!trial(max)) {
          state = snap;
          continue;
        }
        if (intake) inc(state.lanes, intakeKey, max);
        inc(state.shipped, key(c.origin, r.item), max);
        for (const lane of c.path) {
          inc(state.lanes, lane.lane, max);
          if (lane.to_loc.startsWith("W_")) {
            inc(state.lanes, "WH|" + lane.to_loc + "|" + r.unit, max);
            inc(state.received, key(lane.to_loc, r.item), max);
            inc(state.used, key(lane.to_loc, r.item), max);
          }
        }
        const a: Allocation = {
          plant: c.plant || c.origin,
          qty: round(max),
          source: c.source || "STOCK",
          path: [c.origin, ...c.path.map((l) => l.to_loc)],
          cost: c.cost * max,
          margin:
            ((sales.get(key(r.loc, r.item)) || 0) *
              discount(month, r.item, r.loc, r.dmdstream, c.plant) *
              settingValue(d, config, "price", {
                month,
                item: r.item,
                customer: r.loc,
                segment: r.dmdstream,
                plant: c.plant,
              }) -
              c.cost) *
            max,
          segment: r.dmdstream,
          item: r.item,
          month,
          customer: r.loc,
        };
        entries.push(a);
        allocations.push(a);
        left -= max;
      }
      results.push({
        id: r.demand_id,
        month,
        item: r.item,
        customer: r.loc,
        segment: r.dmdstream,
        unit: r.unit,
        requested: round(desired),
        covered: round(desired - Math.max(0, left)),
        reason: left > 0.05 ? reason : "",
        constraints: left > 0.05 ? [...constraints.values()] : [],
        allocations: entries,
      });
    }
    // Replenish regional buffers with real finished output, not decorative DC stocks.
    for (const policy of d.business_settings
      ? (d.inventory_policy || []).filter(
          (r) => r.month === month && r.loc.startsWith("W_"),
        )
      : []) {
      const k = key(policy.loc, policy.item),
        desired = num(policy.target_qty),
        current = state.stock.get(k) || 0;
      if (current > desired) {
        // slow stock is retained; do not manufacture a fictitious disposal
        continue;
      }
      let missing = desired - current;
      for (const lane of d.tlane_prod.filter(
        (l) =>
          l.to_loc === policy.loc &&
          l.item === policy.item &&
          l.from_loc.endsWith("_FG"),
      )) {
        const plant = lane.from_loc.split("_")[0];
        if (
          !byOutput
            .get(key(plant, policy.item))
            ?.some((s) => enabled.has(s.prodsource))
        )
          continue;
        const snap = clone(state);
        rootGroup = items.get(policy.item)?.itemgroup || "OTHER";
        rootUnit = policy.unit;
        const days = new Date(2027, Number(month.slice(5)), 0).getDate();
        const shipFree =
          num(shipLimits.get(lane.lane)?.max_per_day) *
            laneFactor("throughput", lane) *
            days -
          (state.lanes.get(lane.lane) || 0);
        const wh = d.warehouse_limits.find(
          (w) => w.loc === policy.loc && w.uom === policy.unit,
        );
        const free =
          (wh
            ? num(wh.max_throughput_day) *
              warehouseFactor("throughput", wh.loc) *
              days
            : Infinity) -
          (state.lanes.get("WH|" + policy.loc + "|" + policy.unit) || 0);
        const space = wh
          ? num(wh.max_volume) * warehouseFactor("storage", wh.loc) -
            sum(
              [...state.stock].filter(
                ([k]) =>
                  k.startsWith(policy.loc + "|") &&
                  items.get(k.split("|")[1])?.baseuom === policy.unit,
              ),
              ([, qty]) => qty,
            )
          : Infinity;
        if (
          missing > Math.min(shipFree, free, space) + EPS ||
          !consume(policy.item, lane.from_loc, missing)
        ) {
          state = snap;
          continue;
        }
        inc(state.shipped, key(lane.from_loc, policy.item), missing);
        inc(state.lanes, lane.lane, missing);
        inc(state.lanes, "WH|" + policy.loc + "|" + policy.unit, missing);
        inc(state.stock, k, missing);
        inc(state.received, k, missing);
        replenishments.push({
          month,
          from: lane.from_loc,
          to: policy.loc,
          plant,
          item: policy.item,
          qty: missing,
        });
        break;
      }
    }
    // Respect hard minimum ending stocks, if configured; supplied set has zero minima.
    for (const [k, min] of stockMin) {
      if (k.startsWith("W_")) continue;
      rootGroup = items.get(k.split("|")[1])?.itemgroup || "OTHER";
      rootUnit = items.get(k.split("|")[1])?.baseuom || "M3";
      const missing = min - (state.stock.get(k) || 0);
      if (missing > EPS) {
        const [loc, item] = k.split("|");
        const snap = clone(state);
        if (!consume(item, loc, missing)) state = snap;
        else {
          inc(state.stock, k, missing);
          inc(state.used, k, -missing);
        }
      }
    }
    const clearance = new Map<string, number>();
    if (d.business_settings && config.inventoryRecovery)
      for (const k of new Set([...opening.keys(), ...state.stock.keys()])) {
        const [loc, item] = k.split("|");
        const result = stockProgram(
          d,
          {
            month,
            loc,
            item,
            opening: opening.get(k) || 0,
            receipts: state.received.get(k) || 0,
            produced: state.made.get(k) || 0,
            consumed: state.used.get(k) || 0,
            closing: state.stock.get(k) || 0,
            unit: items.get(item)?.baseuom || "",
          },
          cohorts.get(k),
        );
        cohorts.set(k, result.cohorts);
        if (result.action) {
          const a = result.action;
          stockActions.push(a);
          clearance.set(k, a.qty);
          inc(state.stock, k, a.receipt - a.qty);
          inc(state.received, k, a.receipt);
        }
      }
    for (const plant of plants)
      for (const item of fg) {
        const k = key(plant + "_FG", item.item);
        rows.push({
          month,
          plant,
          item: item.item,
          group: item.itemgroup,
          unit: item.baseuom,
          opening: round(opening.get(k) || 0),
          production: round(state.made.get(k) || 0),
          externalReceipts: round(state.received.get(k) || 0),
          clearance: round(clearance.get(k) || 0),
          shipments: round(state.shipped.get(k) || 0),
          closing: round(state.stock.get(k) || 0),
          reference: sum(
            d.monthly_supply_reference.filter(
              (r) =>
                r.scenario === config.scenario &&
                r.date.startsWith(month) &&
                r.loc === plant &&
                r.item === item.item,
            ),
            (r) => num(r.qty),
          ),
        });
      }
    for (const [key, used] of state.loadDetails) {
      const [res, group, unit] = key.split("|");
      loadDetails.push({
        month,
        plant: res.split("_")[0],
        res,
        group,
        unit,
        used,
      });
    }
    for (const [res, h] of initialHours)
      loads.push({
        month,
        plant: res.split("_")[0],
        res,
        used: round(h - (state.hours.get(res) || 0)),
        available: round(h),
      });
    for (const k of new Set([...opening.keys(), ...state.stock.keys()])) {
      const [loc, item] = k.split("|");
      materials.push({
        month,
        loc,
        item,
        opening: round(opening.get(k) || 0),
        receipts: round(state.received.get(k) || 0),
        produced: round(state.made.get(k) || 0),
        consumed: round(state.used.get(k) || 0),
        clearance: round(clearance.get(k) || 0),
        closing: round(state.stock.get(k) || 0),
        unit: items.get(item)?.baseuom || "",
      });
    }
  }
  return {
    id: `${config.scenario}-${config.name}`,
    config: { ...config },
    rows,
    replenishments,
    stockActions,
    demand: results,
    loads,
    loadDetails,
    materials,
    allocations,
    margin: sum(allocations, (r) => r.margin),
    revenue: sum(allocations, (r) => r.cost + r.margin),
    warnings: [],
  };
}
export function controlIBP(redistribute: boolean, capacity = 580) {
  const total = 980,
    initialKS = 680,
    initialMN = 300;
  const ks = redistribute
    ? Math.min(initialKS, Math.max(0, capacity))
    : initialKS;
  const mn = redistribute
    ? Math.min(400, initialMN + initialKS - ks)
    : initialMN;
  return {
    rows: [
      {
        plant: "KS",
        opening: 80,
        production: ks,
        shipments: 600,
        closing: 80 + ks - 600,
        capacity,
      },
      {
        plant: "MN",
        opening: 40,
        production: mn,
        shipments: 400,
        closing: 40 + mn - 400,
        capacity: 400,
      },
    ],
    production: ks + mn,
    shipments: 1000,
    closing: 120 + ks + mn - 1000,
    overload: Math.max(0, initialKS - capacity),
    uncovered: Math.max(0, total - ks - mn),
  };
}
export function checkPlan(p: Plan): string[] {
  const e: string[] = [];
  for (const r of p.rows) {
    if (
      Math.abs(
        r.opening +
          r.production +
          (r.externalReceipts || 0) -
          r.shipments -
          (r.clearance || 0) -
          r.closing,
      ) > 0.001
    )
      e.push(`Баланс ${r.month}/${r.plant}/${r.item}`);
    if (r.closing < -EPS) e.push("Отрицательный запас");
  }
  for (const m of p.materials)
    if (
      Math.abs(
        m.opening +
          m.receipts +
          m.produced -
          m.consumed -
          (m.clearance || 0) -
          m.closing,
      ) > 0.002
    )
      e.push(`Матбаланс ${m.month}/${m.loc}/${m.item}`);
  for (const l of p.loads)
    if (l.used > l.available + 0.001 || l.used < -0.001)
      e.push(`Часы ${l.res}`);
  return e;
}
