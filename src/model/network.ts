import { inPeriod, lastPeriod, type PeriodSelection } from "./selection";
import { sum, type Data, type Plan } from "./types";
export interface NetworkSelection extends PeriodSelection {
  plant: string;
  group: string;
  analyticsUnit?: "M3" | "T";
}
export function networkFlows(d: Data, p: Plan, s: NetworkSelection) {
  const unit = s.analyticsUnit || "M3";
  const items = new Set(
    d.item
      .filter(
        (i) =>
          i.baseuom === unit && (s.group === "ALL" || i.itemgroup === s.group),
      )
      .map((i) => i.item),
  );
  const allocations = p.allocations.filter(
    (a) =>
      inPeriod(a.month, s) &&
      (s.plant === "ALL" || a.plant === s.plant) &&
      items.has(a.item),
  );
  const normalize = (id: string) => (id.endsWith("_FG") ? id.slice(0, -3) : id);
  const routes = new Map<
    string,
    { id: string; path: string[]; qty: number; allocations: typeof allocations }
  >();
  const edges = new Map<
    string,
    { from: string; to: string; qty: number; products: Record<string, number> }
  >();
  for (const a of allocations) {
    const path = a.path.map(normalize),
      key = path.join("|");
    const route = routes.get(key) || { id: key, path, qty: 0, allocations: [] };
    route.qty += a.qty;
    route.allocations.push(a);
    routes.set(key, route);
    for (let i = 0; i < path.length - 1; i++) {
      const key = path[i] + "|" + path[i + 1],
        edge = edges.get(key) || {
          from: path[i],
          to: path[i + 1],
          qty: 0,
          products: {},
        };
      edge.qty += a.qty;
      edge.products[a.item] = (edge.products[a.item] || 0) + a.qty;
      edges.set(key, edge);
    }
  }
  for (const r of p.replenishments?.filter(
    (r) =>
      inPeriod(r.month, s) &&
      (s.plant === "ALL" || r.plant === s.plant) &&
      items.has(r.item),
  ) || []) {
    const from = normalize(r.from),
      key = from + "|" + r.to,
      e = edges.get(key) || { from, to: r.to, qty: 0, products: {} };
    e.qty += r.qty;
    e.products[r.item] = (e.products[r.item] || 0) + r.qty;
    edges.set(key, e);
  }
  const nodes = d.loc
    .filter(
      (l) =>
        ["PLANT", "3PL"].includes(l.loc_type) ||
        allocations.some((a) => a.customer === l.loc),
    )
    .map((l) => {
      const rows = p.rows.filter(
        (r) =>
          r.month === lastPeriod(s) &&
          r.plant === l.loc &&
          items.has(r.item) &&
          (s.plant === "ALL" || r.plant === s.plant),
      );
      return {
        id: l.loc,
        name: l.locdescr.replace("Свеза ", ""),
        type: l.loc_type,
        production: sum(
          p.rows.filter(
            (r) =>
              inPeriod(r.month, s) &&
              r.plant === l.loc &&
              items.has(r.item) &&
              (s.plant === "ALL" || r.plant === s.plant),
          ),
          (r) => r.production,
        ),
        stock:
          l.loc_type === "3PL"
            ? sum(
                p.materials.filter(
                  (r) =>
                    r.loc === l.loc &&
                    r.month === lastPeriod(s) &&
                    items.has(r.item),
                ),
                (r) => r.closing,
              )
            : sum(rows, (r) => r.closing),
        incoming: sum(
          [...edges.values()].filter((e) => e.to === l.loc),
          (e) => e.qty,
        ),
        outgoing: sum(
          [...edges.values()].filter((e) => e.from === l.loc),
          (e) => e.qty,
        ),
      };
    });
  return {
    unit,
    nodes,
    routes: [...routes.values()].sort((a, b) =>
      a.path.join("|").localeCompare(b.path.join("|")),
    ),
    edges: [...edges.values()],
    total: sum(allocations, (a) => a.qty),
  };
}
