import { num, type Data, type Row } from "./types";

/** Fixed teaching inputs derived from CSV demand/routes, never from the editable scenario. */
export function inventoryDemoData(d: Data): Pick<Data, string> {
  const flow = new Map<string, number>();
  const key = (month: string, loc: string, item: string) =>
    [month, loc, item].join("|");
  for (const r of d.business_plan || [])
    flow.set(key(r.month, r.plant + "_FG", r.item), num(r.shipments));
  for (const r of d.independent_demand || []) {
    const destinations = [
      ...new Set(
        d.tlane_prod
          .filter(
            (l) =>
              l.item === r.item &&
              l.to_loc === r.loc &&
              l.from_loc.startsWith("W_"),
          )
          .map((l) => l.from_loc),
      ),
    ].sort();
    for (const loc of destinations) {
      const k = key(r.date.slice(0, 7), loc, r.item);
      flow.set(k, (flow.get(k) || 0) + num(r.demandqty) / destinations.length);
    }
  }
  const days = (m: string) =>
    new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate();
  const hash = (s: string) =>
    [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  const policies = (d.inventory_policy || []).map((r) => {
    if (d.item.find((i) => i.item === r.item)?.itemtype !== "FG") return r;
    const daily = (flow.get(key(r.month, r.loc, r.item)) || 0) / days(r.month);
    const targetDays = (
      r.loc.startsWith("W_") ? [6, 8, 10, 14] : [4, 6, 8, 10]
    )[(hash(r.loc + r.item) + Number(r.month.slice(5))) % 4];
    return {
      ...r,
      safety_qty: String(daily * 3),
      target_qty: String(daily * targetDays),
      origin: "SYNTHETIC_DIO_PROFILE_V15",
    };
  });
  const previous = new Map<string, number>();
  const materials = (d.business_material || [])
    .map((r) => ({ ...r }))
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((r) => {
      if (!r.loc.startsWith("W_")) return r;
      const consumed = flow.get(key(r.month, r.loc, r.item)) || 0;
      const policy = policies.find(
        (p) => p.month === r.month && p.loc === r.loc && p.item === r.item,
      );
      const closing = num(policy?.target_qty),
        k = r.loc + "|" + r.item;
      const opening = previous.get(k) ?? closing;
      previous.set(k, closing);
      const receipts = Math.max(0, consumed + closing - opening);
      const clearance = Math.max(0, opening - consumed - closing);
      return {
        ...r,
        opening: String(opening),
        receipts: String(receipts),
        produced: "0",
        consumed: String(consumed),
        closing: String(closing),
        clearance: String(clearance),
        origin: "SYNTHETIC_DC_BP_V15",
      };
    });
  const history = (actual: boolean): Row[] =>
    materials
      .filter((r) => d.item.find((i) => i.item === r.item)?.itemtype === "FG")
      .map((r) => {
        const factor = actual ? 1.12 : 1.03,
          qty = (k: string) => String(num(r[k]) * factor);
        return {
          ...r,
          month: r.month.replace("2027", "2026"),
          opening: qty("opening"),
          closing: qty("closing"),
          receipts: qty("receipts"),
          produced: qty("produced"),
          consumed: qty("consumed"),
          clearance: qty("clearance"),
          origin: actual
            ? "SYNTHETIC_OBJECT_ACTUAL_2026_V15"
            : "SYNTHETIC_OBJECT_BP_2026_V15",
        };
      });
  return {
    inventory_policy: policies,
    business_material: materials,
    historical_inventory_budget: history(false),
    historical_inventory_actual: history(true),
  };
}
