import { type Data, type Workspace, type Order, sum } from "./types";
import { quantityFactor } from "./presentation";
/** Import is idempotent; requests have no promise, reservation or forecast consumption yet. */
export function refreshPortfolio(d: Data, w: Workspace): number {
  const item =
    d.item.find((i) => i.item === "FILM") ||
    d.item.find((i) => /ламинир/i.test(i.proddescr) && i.itemtype === "FG");
  if (!item) throw new Error("Не найден SKU ламинированной фанеры");
  const customers = [
    ...new Set(
      d.independent_demand
        .filter((r) => r.item === item.item)
        .map((r) => r.loc),
    ),
  ];
  if (!customers.length)
    throw new Error("Не найдены покупатели ламинированной фанеры");
  let added = 0;
  [600, 700, 800, 900, 1000].forEach((tonnes, i) => {
    const id = `IMPORT-JAN-FILM-${i + 1}`;
    if (w.orders.some((o) => o.id === id)) return;
    const o: Order = {
      id,
      customer: customers[i % customers.length],
      segment: d.independent_demand.find(
        (r) =>
          r.item === item.item && r.loc === customers[i % customers.length],
      )!.dmdstream,
      item: item.item,
      qty: tonnes / quantityFactor(d, item.item, "T"),
      requested: `2027-01-${20 + i * 2}`,
      split: true,
      multiplant: true,
      status: "REQUEST",
      lines: [],
      revision: 0,
      forecastConsumption: true,
      startFrom: "veneer",
    };
    w.orders.push(o);
    added++;
  });
  if (added)
    w.journal.push({
      date: new Date().toISOString(),
      action: "Обновление портфеля",
      detail: `${added} новых заявок · январь · 4000 т · требуется отдельное подтверждение`,
    });
  return added;
}
export function rollbackApproval(w: Workspace): void {
  if (!w.approvedCalculation) throw new Error("Нет действующего утверждения");
  const last = w.versions.at(-1);
  if (last && !last.bootstrap) w.versions.pop();
  delete w.approvedCalculation;
  w.revision++;
  w.journal.push({
    date: new Date().toISOString(),
    action: "Откат утверждения IBP",
    detail:
      "Восстановлены предыдущие опубликованные квоты. Заказы и обещания клиентам не отменены.",
  });
}
/** Estimate for greedy ranking. The allocation engine still checks BOM, shared capacity,
 * stocks, production limits and lanes; no decision can manufacture covered volume. */
export function marginalScores(w: Workspace): Record<string, number> {
  const p = w.plan!;
  return Object.fromEntries(
    p.demand.map((r) => {
      const own = r.allocations.length
        ? r.allocations
        : p.allocations.filter((a) => a.item === r.item && a.month === r.month);
      return [
        r.month + "|" + r.id,
        sum(own, (a) => a.margin) / (sum(own, (a) => a.qty) || 1),
      ];
    }),
  );
}

import {
  defaultSettings,
  emptyScope,
  settingValue,
  type ParameterRule,
} from "./settings";
import type { DemandResult } from "./types";
const actionLabels: Record<string, string> = {
  priority: "Приоритет обеспечения; принять весь допустимый объём или часть",
  capacity: "Дополнительная сменность: +2% доступных часов",
  logistics: "Дополнительная провозная способность: +5%",
  production: "Увеличить допустимый выпуск на 2%",
  material: "Допоставка материала: +5% лимита закупки",
};
export function shortageProposals(r: DemandResult, selected: string[] = []) {
  const prefix = `${r.month}|${r.id}|`;
  const proposals = [
    {
      id: prefix + "priority",
      label: actionLabels.priority,
      kind: "priority",
      object: "",
    },
    ...(r.constraints || [])
      .filter((c) => actionLabels[c.kind])
      .map((c) => {
        const object = ["production", "material"].includes(c.kind)
          ? c.plant + "/" + c.object
          : c.object;
        return {
          id: prefix + c.kind + "|" + object,
          label: actionLabels[c.kind],
          kind: c.kind,
          object,
        };
      }),
  ];
  // Preserve chosen assumptions even after they have removed their original constraint.
  for (const id of selected.filter((id) => id.startsWith(prefix))) {
    const [kind, object = ""] = id.slice(prefix.length).split("|");
    if (actionLabels[kind] && !proposals.some((a) => a.id === id))
      proposals.push({ id, kind, object, label: actionLabels[kind] });
  }
  return proposals;
}
/** Explicitly selected operating assumptions are parameters, not fictitious allocations. */
export function applyShortageActions(d: Data, w: Workspace): Workspace {
  const next = structuredClone(w),
    chosen = new Set(w.shortageActions || []);
  next.config.settings ||= defaultSettings();
  const baseConfig = structuredClone(next.config);
  baseConfig.settings!.rules = baseConfig.settings!.rules.filter(
    (r) => !r.id.startsWith("SHORTAGE-"),
  );
  // Rules use a stable scope key: selecting the same shared resource twice never compounds capacity.
  const rules = new Map<string, ParameterRule>();
  next.config.demandPriority = [];
  for (const r of w.plan!.demand)
    for (const a of shortageProposals(r, w.shortageActions))
      if (chosen.has(a.id)) {
        next.config.demandPriority.push(`${r.month}|${r.id}`);
        if (a.kind === "priority") continue;
        const scope = emptyScope();
        scope.from = scope.to = r.month;
        let values: Record<string, number> = {};
        if (a.kind === "capacity") {
          scope.resources = [a.object];
          values = { hours: 1.02 };
        }
        if (a.kind === "logistics") {
          if (a.object.startsWith("DISPATCH_")) scope.items = [r.item];
          else if (a.object.startsWith("W_")) scope.locations = [a.object];
          else scope.lanes = [a.object];
          values = { throughput: 1.05 };
        }
        // Monthly production ceilings and procurement remain explicit, with residual constraints checked.
        if (a.kind === "production") {
          scope.groups = [d.item.find((i) => i.item === r.item)!.itemgroup];
          scope.plants = [a.object.split("/")[0]];
          values = { production: 1.02 };
        }
        if (a.kind === "material") {
          scope.plants = [a.object.split("/")[0]];
          scope.items = [a.object.split("/")[1]];
          values = { supply: 1.05 };
        }
        for (const parameter of Object.keys(values))
          values[parameter] *= settingValue(d, baseConfig, parameter, {
            month: r.month,
            plant: scope.plants[0] || scope.resources[0]?.split("_")[0] || "",
            group: scope.groups[0],
            item: scope.items[0],
            res: scope.resources[0],
            lane: scope.lanes[0],
            loc: scope.locations[0] || scope.plants[0],
          });
        const id = "SHORTAGE-" + JSON.stringify([scope, values]);
        rules.set(id, {
          ...scope,
          id,
          section: a.kind === "logistics" ? "logistics" : "production",
          values,
        });
      }
  next.config.settings.rules = [
    ...next.config.settings.rules.filter((r) => !r.id.startsWith("SHORTAGE-")),
    ...rules.values(),
  ];
  delete next.approvedCalculation;
  return next;
}
export function recordShortageDecision(w: Workspace) {
  w.shortageDecision = w.plan!.demand.map((r) => ({
    month: r.month,
    id: r.id,
    accepted: r.covered,
    margin: sum(r.allocations, (a) => a.margin),
    rejected: Math.max(0, r.requested - r.covered),
    unit: r.unit,
  }));
  w.journal.push({
    date: new Date().toISOString(),
    action: "Решения по спросу",
    detail: `Выбрано действий: ${w.shortageActions?.length || 0}. Принят только физически обеспеченный объём; остаток не подтверждён. Новые часы и поставки — согласуемые предпосылки версии.`,
  });
}
