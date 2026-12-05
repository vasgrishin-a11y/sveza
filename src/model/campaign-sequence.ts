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
  ): number {
    if (seen.has(item)) return 0;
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
      return 0;
    const source = d.prodsource_sp.find(
      (s) =>
        s.loc === g.plant &&
        s.item === item &&
        (!g.source || item !== g.item || s.prodsource === g.source),
    );
    if (!source) return 0;
    const visited = new Set([...seen, item]);
    return (
      sum(
        d.prod_cap_req_sp.filter(
          (r) => r.prodsource === source.prodsource && r.res === pool,
        ),
        (r) =>
          (qty * num(r.qty_hours)) / (num(r.output_basis) || 1) +
          num(r.setup_hours),
      ) +
      sum(
        d.comp_req_sp.filter((r) => r.prodsource === source.prodsource),
        (r) =>
          weight(
            g,
            r.component,
            (qty * num(r.qty)) / (num(r.qty_basis) || 1),
            visited,
          ),
      )
    );
  }
  const weighted = campaigns
      .map((g) => ({ g, weight: weight(g) }))
      .filter((r) => r.weight > 0),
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
      hours: total ? (scopedUsed * r.weight) / total : 0,
    })),
  };
}
