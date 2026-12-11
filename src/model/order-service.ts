import { settingValue } from "./settings";
import {
  addDays,
  diffDays,
  num,
  sum,
  type Data,
  type Order,
  type Workspace,
} from "./types";
/** Required date is customer delivery date, window inclusive ±7 calendar days. */
export function transitDays(
  d: Data,
  path: string[],
  item: string,
  config?: import("./types").Config,
  month = "2027-01",
) {
  let days = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const lane = d.tlane_prod.find(
      (l) =>
        l.from_loc === path[i] && l.to_loc === path[i + 1] && l.item === item,
    );
    days +=
      num(
        d.transport_cost_input.find((t) => t.lane === lane?.lane)?.lead_days,
      ) *
      (config && lane
        ? settingValue(d, config, "leadtime", {
            ...lane,
            month,
            plant: lane.from_loc.split("_")[0],
            loc: lane.to_loc,
          })
        : 1);
  }
  return Math.ceil(days);
}
export function deliveryDate(d: Data, o: Order, l: Order["lines"][number]) {
  if (!l.forecast) return "";
  return (
    l.delivery ||
    (l.forecast ? addDays(l.forecast, transitDays(d, l.path, o.item)) : "")
  );
}
export function orderOTIF(d: Data, o: Order, windowDays = 7) {
  const incomplete = sum(o.lines, (l) => l.qty) < o.qty - 0.001,
    missing =
      !Number.isFinite(Date.parse(o.requested)) ||
      !o.lines.length ||
      o.lines.some(
        (l) =>
          l.feasible === false ||
          !Number.isFinite(Date.parse(deliveryDate(d, o, l))),
      ),
    outside = o.lines.some((l) => {
      const date = deliveryDate(d, o, l);
      return date && Math.abs(diffDays(date, o.requested)) > windowDays;
    });
  const delivery = missing
    ? ""
    : o.lines
        .map((l) => deliveryDate(d, o, l))
        .sort()
        .at(-1)!;
  return {
    good: !incomplete && !missing && !outside,
    incomplete,
    missing,
    late: outside,
    delivery,
    delta: delivery ? diffDays(delivery, o.requested) : null,
  };
}
/** Rough-cut dated forecast uses monthly workload and calendar, not an executed schedule.
 * Customer request seeds are set once; subsequent recalculations never rewrite them. */
export function forecastPromises(d: Data, w: Workspace, seed = false) {
  const pools = new Map<string, number>();
  let serial = 0,
    stockOrders = 0;
  const usedStock = new Map<string, number>();
  for (const o of w.orders.filter(
    (o) => o.status === "CONFIRMED" && !o.confirmation,
  )) {
    serial++;
    for (const l of [...o.lines]) {
      const month = o.requested.slice(0, 7),
        row = w.plan?.rows.find(
          (r) => r.month === month && r.plant === l.plant && r.item === o.item,
        );
      const key = l.plant + "|" + month;
      const total =
        w
          .plan!.rows.filter((r) => r.month === month && r.plant === l.plant)
          .reduce((n, r) => n + r.production, 0) || 1;
      const used = (pools.get(key) || 0) + l.qty;
      pools.set(key, used);
      const loads = w.plan!.loads.filter(
        (r) => r.month === month && r.plant === l.plant,
      );
      const load =
        sum(loads, (r) => r.used) / (sum(loads, (r) => r.available) || 1);
      let day = Math.min(
        24,
        Math.max(9, 9 + Math.ceil((used / total) * 22 * load)),
      );
      const stockKey = l.plant + "|" + o.item,
        stockFree =
          (row?.opening || 0) -
          num(
            d.inventory_policy?.find(
              (r) =>
                r.month === month &&
                r.loc === l.plant + "_FG" &&
                r.item === o.item,
            )?.safety_qty,
          ) -
          (usedStock.get(stockKey) || 0);
      if (seed && stockOrders < 10 && stockFree >= 1) {
        if (stockFree < l.qty) {
          const rest = {
            ...l,
            id: l.id + "-MAKE",
            batch: l.batch + "-MAKE",
            qty: l.qty - Math.floor(stockFree * 10) / 10,
          };
          l.qty = Math.floor(stockFree * 10) / 10;
          o.lines.push(rest);
        }
        l.source = "STOCK";
        l.sourceLoc = l.plant + "_FG";
        usedStock.set(stockKey, (usedStock.get(stockKey) || 0) + l.qty);
        stockOrders++;
        day = 9;
      }
      l.sourceLoc ||=
        l.source === "STOCK"
          ? l.plant + "_FG"
          : l.path.length > 1
            ? l.path.at(-2)
            : l.plant + "_FG";
      l.feasible = true;
      l.ready = month + "-" + String(day).padStart(2, "0");
      const days = transitDays(d, l.path, o.item, w.config, month);
      l.forecast = addDays(l.ready, 1);
      l.delivery = addDays(l.forecast, days);
      if (seed) {
        const targetDay = Math.min(
          28,
          Math.max(
            1,
            Number(l.delivery.slice(8)) +
              (serial % 14 === 0 ? -9 : (serial % 3) - 1),
          ),
        );
        o.requested = month + "-" + String(targetDay).padStart(2, "0");
        o.originalPromise = o.requested;
        l.baselineShip = l.promised = o.requested;
      }
      if (!row || row.production + row.opening < l.qty || load > 1.0001) {
        l.forecast = "";
        l.delivery = "";
        l.cause = "Недостаточно ресурса в месячном плане";
      } else
        l.cause =
          l.source === "STOCK"
            ? "Обеспечение открывающим запасом"
            : "Предварительный прогноз по месячному фонду; не подтверждение Ганта";
    }
  }
}
