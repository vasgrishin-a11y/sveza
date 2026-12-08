import { num, type Data } from "./types";
import { processGroup } from "./processes";
import { processSetupPolicy } from "./technology";
/** Explicit resource-run cap in native output units, never an FG/transfer lot size. */
export function resourceRunLimit(d: Data, pool: string) {
  const p = d.process_policy?.find((r) => r.process === processGroup(pool)[0]);
  return {
    max: num(p?.max_run_qty) > 0 ? num(p?.max_run_qty) : Infinity,
    unit: p?.run_uom || "",
    parameters: p?.campaign_keys || "",
  };
}
export interface ResourcePart {
  id: string;
  blockId: string;
  item: string;
  finalItem: string;
  qty: number;
  hours: number;
  recipe: { key: string; label: string };
  locked: boolean;
  setupBase: number;
  setupFactor?: number;
  assignments: import("./campaign-types").CampaignAssignment[];
}
export interface ResourceRun {
  key: string;
  recipe: ResourcePart["recipe"];
  qty: number;
  hours: number;
  setupHours: number;
  reason: "start" | "change" | "limit" | "boundary";
  parts: ResourcePart[];
}
/** Adjacent compatibility only. Preserve all identities/assignments, never reorder SKU orders. */
export function mergeResourceRuns(
  parts: ResourcePart[],
  max = Infinity,
  start = 0.1,
  change = 0.25,
): ResourceRun[] {
  if (!(max > 0))
    throw new Error("Максимум ресурсной кампании должен быть положительным");
  const out: ResourceRun[] = [];
  let continuousQty = 0;
  for (const original of parts) {
    let left = original.qty;
    if (!Number.isFinite(left) || left <= 0) continue;
    while (left > 1e-7) {
      let prev = out.at(-1);
      const sameRecipe = prev?.recipe.key === original.recipe.key;
      const boundary = original.locked || prev?.parts.some((p) => p.locked);
      if (!sameRecipe) continuousQty = 0;
      const service = sameRecipe && continuousQty >= max - 1e-7;
      if (!prev || !sameRecipe || boundary || service) {
        const reason = !prev
          ? "start"
          : !sameRecipe
            ? "change"
            : service
              ? "limit"
              : "boundary";
        if (reason !== "boundary") continuousQty = 0;
        prev = {
          key: original.blockId + "|" + out.length,
          recipe: original.recipe,
          qty: 0,
          hours: 0,
          setupHours:
            reason === "boundary"
              ? 0
              : original.setupBase +
                (reason === "start" ? start : change) *
                  (original.setupFactor ?? 1),
          reason,
          parts: [],
        };
        out.push(prev);
      }
      const qty = Math.min(left, max - continuousQty),
        fraction = qty / original.qty;
      prev.parts.push({
        ...original,
        qty,
        hours: original.hours * fraction,
        assignments: original.assignments.map((a) => ({
          ...a,
          qty: a.qty * fraction,
        })),
      });
      prev.qty += qty;
      prev.hours += original.hours * fraction;
      continuousQty += qty;
      left -= qty;
    }
  }
  return out;
}
export function resourceRuns(d: Data, pool: string, parts: ResourcePart[]) {
  const p = processSetupPolicy(d, pool);
  return mergeResourceRuns(
    parts,
    resourceRunLimit(d, pool).max,
    p.start,
    p.change,
  );
}
