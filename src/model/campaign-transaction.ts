import type { Data, Workspace } from "./types";
import type { CampaignCommand } from "./campaign-types";
import { editProgram, programFingerprint } from "./campaign-planning";
import { buildCampaigns } from "./campaigns";
import { configuredData } from "./business-data";

export function previewCampaignChange(
  d: Data,
  w: Workspace,
  month: string,
  command: CampaignCommand,
): Workspace {
  const next = editProgram(d, w, command, month);
  if (command.type === "proposal" || command.type === "discard-proposal") {
    next.revision++;
    return next;
  }
  if (command.type === "lock") {
    const c = next.campaignPrograms![month].campaigns.find(
      (c) => c.id === command.id,
    )!;
    for (const op of next.operations.filter((o) => o.planningId === c.id))
      op.fixed = c.locked;
    next.campaignPrograms![month].status =
      w.campaignPrograms?.[month]?.status || "scheduled";
    next.revision++;
    return next;
  }
  const result = buildCampaigns(configuredData(d, next.config), next, month);
  const errors = checkSupplyFlows(result);
  if (errors.length) throw new Error(errors.slice(0, 4).join("; "));
  result.revision = w.revision + 1;
  result.journal.push({
    date: new Date().toISOString(),
    action: "Кампании: " + command.type,
    detail: "Предпросмотр и атомарное применение; " + month,
  } as Workspace["journal"][number]);
  return result;
}
export function checkSupplyFlows(w: Workspace): string[] {
  const errors: string[] = [];
  const ops = new Map(w.operations.map((o) => [o.id, o]));
  const used = new Map<string, number>();
  const ids = new Set<string>();
  for (const f of w.supplyFlows || []) {
    if (ids.has(f.id)) errors.push("Двойная связь " + f.id);
    ids.add(f.id);
    const to = ops.get(f.to);
    if (!to || f.qty <= 0 || !Number.isFinite(f.qty))
      errors.push("Неверная связь " + f.id);
    if (f.available > f.needed)
      errors.push("Материал позже потребления " + f.id);
    if (f.source === "production") {
      const from = ops.get(f.from);
      if (!from || from.item !== f.item || from.end > (to?.start || ""))
        errors.push("Предшествование потока " + f.id);
      used.set(f.from, (used.get(f.from) || 0) + f.qty);
    }
  }
  for (const o of w.productionOutputs || []) {
    if (Math.abs(o.qty - o.consumed - o.allocated - o.residual) > 0.0001)
      errors.push("Баланс выпуска " + o.id);
  }
  for (const [id, qty] of used)
    if (qty > (ops.get(id)?.qty || 0) + 0.011)
      errors.push("Двойное потребление выпуска " + id);
  return errors;
}
export function campaignStateKey(w: Workspace, month: string) {
  return JSON.stringify([
    w.revision,
    w.meta?.caseId,
    w.campaignPrograms?.[month],
    programFingerprint(w, month),
    w.campaignProposals,
    w.operations.map((o) => [o.id, o.start, o.end, o.fixed]),
  ]);
}
