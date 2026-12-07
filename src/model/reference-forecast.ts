import { num, type Data, type Workspace } from "./types";
import { settingValue } from "./settings";
/** Reproducible fingerprint of dated planning inputs, not an OTIF score.
 * Reference forecasts are usable only while the actual production, calendar,
 * commitments, routes and effective transport times match their source run. */
export function forecastSignature(d: Data, w: Workspace, month: string) {
  const raw = JSON.stringify([
    w
      .plan!.rows.filter((r) => r.month === month)
      .map((r) => [r.plant, r.item, r.opening, r.production]),
    w
      .plan!.loads.filter((r) => r.month === month)
      .map((r) => [r.res, r.used, r.available]),
    w
      .plan!.allocations.filter((a) => a.month === month)
      .map((a) => [a.plant, a.item, a.source, a.path, a.qty]),
    w.orders
      .filter((o) => o.status === "CONFIRMED" && o.requested.startsWith(month))
      .map((o) => [
        o.id,
        o.qty,
        o.requested,
        o.startFrom,
        o.lines.map((l) => [l.id, l.plant, l.qty, l.promised, l.source]),
      ]),
    w.campaignPrograms?.[month]?.campaigns.map((g) => [
      g.id,
      g.plant,
      g.item,
      g.qty,
      g.sequence,
      g.lotSize,
      g.earliest,
      g.source,
      g.startFrom,
      g.assignments,
    ]),
    d.routing_operation.map((r) => [
      r.routing,
      r.res,
      r.duration,
      r.setupduration,
      settingValue(d, w.config, "setup", {
        month,
        plant: r.loc,
        res: r.res,
        item:
          d.production_version.find((v) => v.routing === r.routing)?.item || "",
      }),
    ]),
    d.transport_cost_input.map((r) => [
      r.lane,
      num(r.lead_days) *
        settingValue(d, w.config, "leadtime", {
          ...r,
          month,
          plant: r.from_loc.split("_")[0],
          loc: r.to_loc,
        }),
    ]),
    w
      .plan!.materials.filter((r) => r.month === month)
      .map((r) => [r.loc, r.item, r.opening]),
    d.daily_calendar.filter(
      (r) => r.scenario === w.scenario && r.date.startsWith(month),
    ),
    d.prodsource_sp,
    d.production_version,
    d.comp_req_sp,
    d.availability,
    d.stock_levels,
    d.purchsource_sp,
    d.purchqty_constraints.filter((r) => !r.date || r.date.startsWith(month)),
    d.firmed_material_receipts.filter((r) => r.date.startsWith(month)),
    d.shipqty_constraints,
    d.warehouse_limits,
    d.technology_parameters,
    d.process_policy,
    d.campaign_policy,
    d.campaign_families,
    w.downs,
  ]);
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}
/** Only demo construction may establish requested dates. Recalculation never does. */
export function seedReferenceRequests(d: Data, w: Workspace) {
  for (const o of w.orders) {
    const rows = d.order_forecast_reference?.filter(
      (r) =>
        r.order === o.id &&
        r.item === o.item &&
        Math.abs(num(r.order_qty) - o.qty) < 0.001,
    );
    if (!rows?.length) continue;
    const header = rows[0];
    o.status = header.status as typeof o.status;
    o.requested = header.requested;
    o.originalPromise = o.requested;
    if (o.status === "REQUEST") {
      o.lines = [];
      continue;
    }
    for (const l of o.lines) {
      const r = rows.find(
        (r) => r.line === l.id && Math.abs(num(r.line_qty) - l.qty) < 0.001,
      );
      if (r) {
        l.promised = r.promised;
        l.baselineShip = r.promised;
      }
    }
  }
}
export function applyReferenceForecast(d: Data, w: Workspace) {
  for (const month of ["2027-01", "2027-02", "2027-03"]) {
    const rows = d.order_forecast_reference?.filter((r) => r.month === month);
    if (!rows?.length || rows[0].signature !== forecastSignature(d, w, month))
      continue;
    for (const o of w.orders.filter(
      (o) => o.status === "CONFIRMED" && o.requested.startsWith(month),
    ))
      for (const l of o.lines) {
        const r = rows.find((r) => r.order === o.id && r.line === l.id);
        if (r) {
          l.ready = r.ready;
          l.forecast = r.shipment;
          l.delivery = r.delivery;
          l.feasible = !!r.delivery;
          l.cause = r.delivery
            ? "Контрольный прогноз конечных мощностей исходной версии; не факт исполнения"
            : r.cause;
        }
      }
  }
}
