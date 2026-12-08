import {
  sum,
  num,
  type Data,
  type Plan,
  type Workspace,
  type Config,
} from "./types";
import { blankCosts } from "./economics";
/** Explicit optimistic monthly scenario. Never changes technology membership or creates free capacity silently. */
export function expandedDemandData(d: Data, c: Config): Data {
  if (!c.fullDemand) return d;
  const tables: Record<string, string[]> = {
    rescapacity: ["netavailbucketcapacity"],
    production_limits: ["max_qty"],
    purchqty_constraints: ["max_qty"],
    shipqty_constraints: ["max_per_day"],
    warehouse_limits: ["max_throughput_day", "max_volume"],
    distribution_capacity: ["available_qty"],
  };
  const next = { ...d };
  for (const [table, fields] of Object.entries(tables))
    next[table] = (d[table] || []).map((r) => ({
      ...r,
      ...Object.fromEntries(
        fields.map((f) => [
          f,
          String(Math.max(num(r[f]), 0) * c.fullDemand!.factor),
        ]),
      ),
    }));
  return next;
}
export function externalEstimate(d: Data, item: string, customer: string) {
  const prices = d.sales_price_input.filter((r) => r.item === item),
    own = prices.find((r) => r.loc === customer || r.customer === customer);
  const price =
    num(own?.price_rub_uom) ||
    sum(prices, (r) => num(r.price_rub_uom)) / Math.max(1, prices.length) ||
    10000;
  // Spot supplier including direct delivery; explicit premium allows negative margin.
  return {
    price,
    cost: price * 1.12,
    leadDays: 14,
    origin: "SYNTHETIC_SPOT_SUPPLY_V14",
  };
}
/** Emergency external supply is a real receipt + shipment ledger, not fictitious own production. */
export function completeExternalDemand(d: Data, p: Plan): void {
  if (!p.config.fullDemand) return;
  p.externalSupply = [];
  for (const r of p.demand) {
    const qty = r.requested - r.covered;
    if (qty <= 0.0001) continue;
    const plant =
      d.prodsource_sp.find(
        (s) =>
          s.item === r.item &&
          !p.config.settings?.disabledPlants.includes(s.loc),
      )?.loc ||
      d.loc.find(
        (l) =>
          l.loc_type === "PLANT" &&
          !p.config.settings?.disabledPlants.includes(l.loc),
      )?.loc;
    if (!plant)
      throw new Error(`Нет площадки приёмки внешнего обеспечения ${r.item}`);
    const estimate = externalEstimate(d, r.item, r.customer),
      a = {
        month: r.month,
        plant,
        item: r.item,
        customer: r.customer,
        segment: r.segment,
        qty,
        source: "EXTERNAL_SPOT_V14",
        path: ["EXTERNAL", plant + "_FG", r.customer],
        cost: estimate.cost * qty,
        margin: (estimate.price - estimate.cost) * qty,
        costs: { ...blankCosts(), raw: estimate.cost * qty },
      };
    p.allocations.push(a);
    r.allocations.push(a);
    r.covered = r.requested;
    r.reason =
      "Внешняя спот-поставка: учебное допущение, требуется календарная проверка";
    p.externalSupply.push({
      month: r.month,
      plant,
      item: r.item,
      customer: r.customer,
      qty,
      cost: a.cost,
      leadDays: estimate.leadDays,
    });
    let row = p.rows.find(
      (x) => x.month === r.month && x.plant === plant && x.item === r.item,
    );
    if (!row) {
      row = {
        month: r.month,
        plant,
        item: r.item,
        group: d.item.find((i) => i.item === r.item)?.itemgroup || "",
        unit: r.unit,
        opening: 0,
        production: 0,
        shipments: 0,
        closing: 0,
        reference: 0,
      };
      p.rows.push(row);
    }
    row.externalReceipts = (row.externalReceipts || 0) + qty;
    row.shipments += qty;
    let m = p.materials.find(
      (x) =>
        x.month === r.month && x.loc === plant + "_FG" && x.item === r.item,
    );
    if (!m) {
      m = {
        month: r.month,
        loc: plant + "_FG",
        item: r.item,
        unit: r.unit,
        opening: 0,
        receipts: 0,
        produced: 0,
        consumed: 0,
        closing: 0,
      };
      p.materials.push(m);
    }
    m.receipts += qty;
    m.consumed += qty;
  }
  p.margin = sum(p.allocations, (a) => a.margin);
  p.revenue = sum(p.allocations, (a) => a.cost + a.margin);
  p.warnings.push(
    "Полное покрытие: лимиты расширены. Внешний остаток — спот-поставка с премией 12% к цене продажи и сроком 14 дней; не календарное обязательство.",
  );
}
