import { inventoryDemoData } from "./inventory-demo-data";
import { expandedDemandData } from "./full-demand";
import { veneerRoutes } from "./veneer-routes";
import { calculateIBP } from "./ibp";
import { defaults } from "./types";
import { defaultSettings } from "./settings";
import { simplifyProduction, calibrateCalendars } from "./processes";
import { applySettings, settingValue } from "./settings";
import { num, type Data, type Config, type Plan, round } from "./types";
/** Explicit, deterministic teaching dataset. Original CSV network stays available
 * to the specification tests; these named modifications drive the business demo. */
export function businessData(source: Data): Data {
  const d = { ...source };
  d.loc = source.loc.map((r) => ({
    ...r,
    locdescr: r.locdescr.replace(/Демо\s*/gi, "").replace("Условный 3PL", "РЦ"),
  }));
  d.published_quotas = source.published_quotas.map((r) => ({
    ...r,
    reserved_before_demo_m3: "0",
  }));
  d.business_settings = [
    {
      origin: "SYNTHETIC",
      as_of: "2027-01-01",
      firm_share: "0.30",
      budget: "Бизнес-план 2027",
    },
  ];
  d.tlane_prod = source.tlane_prod
    .filter(
      (r) =>
        !(r.from_loc.endsWith("_FG") && ["C042", "C051"].includes(r.to_loc)),
    )
    .map((r, i) => ({
      ...r,
      transport_mode:
        r.to_loc === "W_NO"
          ? "SEA"
          : r.from_loc.endsWith("_FG") &&
              ["W_EK", "W_TY", "W_KA"].includes(r.to_loc)
            ? "RAIL"
            : "ROAD",
    }));
  // Direct spot delivery is possible but costs more than consolidated regional
  // DC service. The optimizer now chooses modeled regional flows, not drawn links.
  d.transport_cost_input = source.transport_cost_input.map((r) => ({
    ...r,
    cost_rub_uom: String(
      num(r.cost_rub_uom) *
        (r.from_loc.endsWith("_FG") && r.to_loc.startsWith("C") ? 1.3 : 1),
    ),
  }));
  // Demo customer dispatch: most deliveries are same-day, remote customers take 2–3 days.
  // Upstream plant-to-DC transit is retained separately.
  d.transport_cost_input = d.transport_cost_input.map((r) => {
    const profile = d.demo_delivery_profile?.find(
      (p) => p.customer === r.to_loc,
    );
    return profile
      ? { ...r, lead_days: profile.days, origin: profile.origin }
      : r;
  });
  // Safety stock is real inventory, excluded from available stock in both planners.
  // It makes days-of-cover diagnostics nontrivial without manufacturing percentages.
  const buffers = new Map<string, number>();
  d.inventory_sp = source.inventory_sp.map((r) => {
    const amount =
      r.item === "LOG"
        ? 8000
        : r.item === "FACE"
          ? 800
          : r.item === "CORE"
            ? 1800
            : r.item === "BOARD"
              ? 400
              : 0;
    if (!amount || r.loc.startsWith("TM_")) return r;
    buffers.set(r.loc + "|" + r.item, amount);
    return { ...r, qty: String(num(r.qty) + amount) };
  });
  d.stock_levels = source.stock_levels.map((r) => ({
    ...r,
    min_qty: String(buffers.get(r.loc + "|" + r.item) ?? num(r.min_qty)),
  }));
  for (const [key, value] of buffers) {
    const [loc, item] = key.split("|");
    if (!d.stock_levels.some((r) => r.loc === loc && r.item === item))
      d.stock_levels.push({
        loc,
        item,
        min_qty: String(value),
        target_qty: String(value * 1.5),
        max_qty: String(value * 5),
        uom: "M3",
      });
  }
  // Explicit synthetic operating calendars and customer receiving slots. These
  // are input constraints, not a post-calculation utilization/coverage clamp.
  if (source.business_capacity_input?.length) {
    const caps = new Map(
      source.business_capacity_input.map((r) => [
        [r.scenario, r.month, r.res].join("|"),
        num(r.available_hours),
      ]),
    );
    d.rescapacity = source.rescapacity.map((r) => ({
      ...r,
      netavailbucketcapacity: String(
        caps.get([r.scenario, r.date.slice(0, 7), r.res].join("|")) ??
          num(r.netavailbucketcapacity),
      ),
    }));
    // Finite working shifts, distributed through the month. Do not spread a
    // 40-hour month into 31 unusable 1.3-hour fragments that reject minimum lots.
    const days = new Map<string, typeof source.daily_calendar>();
    for (const r of source.daily_calendar) {
      const k = [r.scenario, r.date.slice(0, 7), r.res].join("|");
      const rows = days.get(k) || [];
      rows.push(r);
      days.set(k, rows);
    }
    const notes = new Map(
      source.capacity_model_notes.map((r) => [
        r.res,
        Math.max(1, num(r.equivalent_parallel_units)),
      ]),
    );
    d.daily_calendar = [];
    for (const [k, rows] of days) {
      const cap = caps.get(k);
      if (cap === undefined) {
        d.daily_calendar.push(...rows);
        continue;
      }
      const window = 24 * (notes.get(rows[0].res) || 1),
        count = Math.min(rows.length, Math.ceil(cap / window));
      const hours = new Map<number, number>();
      let left = cap;
      for (let i = 0; i < count; i++) {
        const index = Math.min(
          rows.length - 1,
          Math.floor(((i + 0.5) * rows.length) / count),
        );
        const h = Math.min(window, left);
        hours.set(index, h);
        left -= h;
      }
      rows.forEach((r, i) =>
        d.daily_calendar.push({
          ...r,
          available_hours: String(hours.get(i) || 0),
        }),
      );
    }
  }
  Object.assign(d, inventoryDemoData(d));
  if (d.inventory_policy?.length) {
    const jan = d.inventory_policy.filter((r) => r.month === "2027-01");
    const keys = new Set(jan.map((r) => r.loc + "|" + r.item));
    d.inventory_sp = d.inventory_sp.filter(
      (r) => !keys.has(r.loc + "|" + r.item),
    );
    d.inventory_sp.push(
      ...jan.map((r) => ({
        loc: r.loc,
        item: r.item,
        qty: String(num(r.target_qty)),
        uom: r.unit,
        batch: "OPENING-2027",
        date: "2027-01-01",
        available_status: "AVAILABLE",
      })),
    );
    d.stock_levels = d.stock_levels.filter(
      (r) => !keys.has(r.loc + "|" + r.item),
    );
    d.stock_levels.push(
      ...jan.map((r) => ({
        loc: r.loc,
        item: r.item,
        min_qty: r.safety_qty,
        target_qty: r.target_qty,
        max_qty: String(num(r.target_qty) * 2),
        uom: r.unit,
      })),
    );
  }
  d.inventory_policy = d.inventory_policy.map((r, i) => {
    const phase = (Number(r.month.slice(5)) + (i % 7)) % 3,
      ratio = [0.75, 1, 1.25][phase];
    return {
      ...r,
      norm_safety_qty: r.safety_qty,
      norm_target_qty: r.target_qty,
      safety_qty: String(num(r.safety_qty) * ratio),
      target_qty: String(num(r.target_qty) * [0.85, 1, 1.15][phase]),
      origin:
        r.origin === "SYNTHETIC_DIO_PROFILE_V15"
          ? "SYNTHETIC_DIO_PROFILE_V15_WITH_POLICY_VARIATION"
          : "SYNTHETIC_STOCK_CASES_V14",
    };
  });
  const simplified = simplifyProduction(veneerRoutes(d)),
    config = {
      ...defaults("TM_RESTART"),
      month: "2027-01",
      horizon: "year" as const,
      settings: defaultSettings(),
    };
  return calibrateCalendars(
    simplified,
    calculateIBP(applySettings(simplified, config), config, []),
  );
}
export function configuredData(d: Data, c: Config): Data {
  if (!d.business_settings) return d;
  d = expandedDemandData(applySettings(d, c), c);
  const applies = (r: Record<string, string>) =>
    (c.horizon === "year" || r.date?.startsWith(c.month)) &&
    (c.plant === "ALL" ||
      r.loc === c.plant ||
      r.loc?.startsWith(c.plant + "_"));
  return {
    ...d,
    purchqty_constraints: d.purchqty_constraints.map((r) =>
      applies(r)
        ? { ...r, max_qty: String(num(r.max_qty) * (c.supplyFactor ?? 1)) }
        : r,
    ),
    shipqty_constraints: d.shipqty_constraints.map((r) => ({
      ...r,
      max_per_day: String(num(r.max_per_day) * (c.logisticsFactor ?? 1)),
    })),
    warehouse_limits: d.warehouse_limits.map((r) => ({
      ...r,
      max_throughput_day: String(
        num(r.max_throughput_day) * (c.logisticsFactor ?? 1),
      ),
    })),
  };
}

/** Operational month is conditional on IBP opening balances, not on invented
 * execution of prior months. Keep only one detailed month to bound browser state. */
export function monthlySchedulingData(
  d: Data,
  w: import("./types").Workspace,
  month: string,
): Data {
  d = {
    ...d,
    capacity_model_notes: d.capacity_model_notes.map((r) => {
      const cap = num(
        d.rescapacity.find(
          (c) =>
            c.res === r.res &&
            c.scenario === w.scenario &&
            c.date.startsWith(month),
        )?.netavailbucketcapacity,
      );
      return {
        ...r,
        equivalent_parallel_units: String(
          Math.max(
            1,
            Math.ceil(
              cap /
                (new Date(
                  Number(month.slice(0, 4)),
                  Number(month.slice(5)),
                  0,
                ).getDate() *
                  24),
            ),
          ),
        ),
      };
    }),
    stock_levels: d.stock_levels.map((r) => ({
      ...r,
      min_qty: String(
        num(r.min_qty) * settingValue(d, w.config, "safety", { ...r, month }),
      ),
      target_qty: String(
        num(r.target_qty) *
          settingValue(d, w.config, "target", { ...r, month }),
      ),
    })),
    shipqty_constraints: d.shipqty_constraints.map((r) => {
      const lane = d.tlane_prod.find((l) => l.lane === r.lane);
      return {
        ...r,
        max_per_day: String(
          num(r.max_per_day) *
            settingValue(d, w.config, "throughput", {
              ...lane,
              ...r,
              month,
              plant: lane?.from_loc?.split("_")[0] || "",
              loc: lane?.to_loc || "",
            }),
        ),
      };
    }),
    transport_cost_input: d.transport_cost_input.map((r) => ({
      ...r,
      lead_days: String(
        num(r.lead_days) *
          settingValue(d, w.config, "leadtime", {
            ...r,
            month,
            plant: r.from_loc.split("_")[0],
            loc: r.to_loc,
          }),
      ),
    })),
    routing_operation: d.routing_operation.map((r) => {
      const ctx = { ...r, month, plant: r.loc };
      return {
        ...r,
        duration: String(
          num(r.duration) / settingValue(d, w.config, "speed", ctx),
        ),
        setupduration: String(
          num(r.setupduration) * settingValue(d, w.config, "setup", ctx),
        ),
      };
    }),
  };
  if (!d.business_settings || !w.plan) return d;
  const stock = new Map<
    string,
    { loc: string; item: string; qty: number; unit: string }
  >();
  for (const r of w.plan.materials.filter((r) => r.month === month))
    stock.set(r.loc + "|" + r.item, {
      loc: r.loc,
      item: r.item,
      qty: r.opening,
      unit: r.unit,
    });
  for (const r of w.plan.rows.filter((r) => r.month === month))
    stock.set(r.plant + "_FG|" + r.item, {
      loc: r.plant + "_FG",
      item: r.item,
      qty: r.opening,
      unit: r.unit,
    });
  return {
    ...d,
    business_month: [{ month }],
    inventory_sp: [...stock.values()].map((r) => ({
      loc: r.loc,
      item: r.item,
      qty: String(r.qty),
      uom: r.unit,
      batch: "IBP-OPENING",
      date: month + "-01",
      available_status: "AVAILABLE",
    })),
    firmed_material_receipts: d.firmed_material_receipts.filter((r) =>
      r.date.startsWith(month),
    ),
  };
}
