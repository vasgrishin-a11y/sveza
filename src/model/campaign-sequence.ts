import { num, sum, type Data, type Workspace } from "./types";
import type { ProductionCampaign } from "./campaign-types";
/** Route-linked rough-cut sequence. Weights follow actual BOM/routes; monthly hours
 * reconcile to IBP. These are equivalent pooled hours, NOT executable timestamps. */
export function campaignSequence(
  d: Data,
  w: Workspace,
  month: string,
  pool: string,
  group = "ALL",
) {
  const campaigns = (w.campaignPrograms?.[month]?.campaigns || [])
    .filter(
      (g) =>
        g.plant === pool.split("_")[0] &&
        (group === "ALL" ||
          d.item.find((i) => i.item === g.item)?.itemgroup === group),
    )
    .sort((a, b) => a.sequence - b.sequence);
  function weight(
    g: ProductionCampaign,
    item = g.item,
    qty = g.qty,
    seen = new Set<string>(),
  ): { item: string; qty: number; weight: number }[] {
    if (seen.has(item)) return [];
    // Prepared veneer is the explicit start boundary of the formed campaign.
    if (
      g.startFrom === "veneer" &&
      [
        "LOG",
        "PREP",
        "WET",
        "FACE",
        "CORE",
        "CORES",
        "FACE_LONG",
        "CORE_WIDE",
        "FACE_REPAIR",
      ].includes(item)
    )
      return [];
    const source = d.prodsource_sp.find(
      (s) =>
        s.loc === g.plant &&
        s.item === item &&
        (!g.source || item !== g.item || s.prodsource === g.source),
    );
    if (!source) return [];
    const visited = new Set([...seen, item]);
    const own = sum(
      d.prod_cap_req_sp.filter(
        (r) => r.prodsource === source.prodsource && r.res === pool,
      ),
      (r) =>
        (qty * num(r.qty_hours)) / (num(r.output_basis) || 1) +
        num(r.setup_hours),
    );
    return [
      ...(own > 0 ? [{ item, qty, weight: own }] : []),
      ...d.comp_req_sp
        .filter((r) => r.prodsource === source.prodsource)
        .flatMap((r) =>
          weight(
            g,
            r.component,
            (qty * num(r.qty)) / (num(r.qty_basis) || 1),
            visited,
          ),
        ),
    ];
  }
  const weighted = campaigns.flatMap((g) =>
      weight(g).map((stage) => ({ g, ...stage })),
    ),
    total = sum(weighted, (r) => r.weight);
  const load = w.plan!.loads.find((l) => l.month === month && l.res === pool),
    used = load?.used || 0,
    available = load?.available || 0;
  const scopedUsed =
    group === "ALL"
      ? used
      : sum(
          (w.plan!.loadDetails || []).filter(
            (r) => r.month === month && r.res === pool && r.group === group,
          ),
          (r) => r.used,
        );
  return {
    used,
    scopedUsed,
    available,
    blocks: weighted.map((r) => ({
      ...r.g,
      finalItem: r.g.item,
      item: r.item,
      qty: r.qty,
      blockId: r.g.id + "|" + pool + "|" + r.item,
      hours: total ? (scopedUsed * r.weight) / total : 0,
    })),
  };
}
