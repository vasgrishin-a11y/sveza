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
  // Recurring, distinct constraints: finishing at Kostroma, board pressing in Ural,
  // veneer/wood supply in Manturovo, and throughput through the Moscow DC.
  d.rescapacity = source.rescapacity.map((r) => ({
    ...r,
    netavailbucketcapacity: String(
      num(r.netavailbucketcapacity) *
        (/^(KS_PACK|NV_PRESS|UR_BOARD)$/.test(r.res) ? 0.72 : 1),
    ),
  }));
  d.daily_calendar = source.daily_calendar.map((r) =>
    /^(KS_PACK|NV_PRESS|UR_BOARD)$/.test(r.res)
      ? { ...r, available_hours: String(num(r.available_hours) * 0.72) }
      : r,
  );
  d.purchqty_constraints = source.purchqty_constraints.map((r) =>
    r.purchsource.endsWith("_FILM_RM")
      ? { ...r, max_qty: "550000" }
      : r.purchsource.startsWith("MN_")
        ? { ...r, max_qty: String(num(r.max_qty) * 0.7) }
        : r,
  );
  d.warehouse_limits = source.warehouse_limits.map((r) =>
    r.loc === "W_MO" ? { ...r, max_throughput_day: "20" } : r,
  );
  d.production_limits = source.production_limits.map((r) => ({
    ...r,
    max_qty: String(
      num(r.max_qty) * (r.loc === "MN" && r.group === "PLY" ? 0.88 : 1),
    ),
  }));
  return d;
}
export function configuredData(d: Data, c: Config): Data {
  if (!d.business_settings) return d;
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
