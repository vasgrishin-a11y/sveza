import {
  metrics,
  resourceLoads,
  placedOrderCoverage,
} from "../model/analytics";
import { presentation } from "../model/presentation";
import { plantSlice, plantData } from "../model/plant-selection";
import { COST_LABELS, blankCosts } from "../model/economics";
import { sum } from "../model/types";
import {
  inPeriod,
  selectedMonths,
  lastPeriod,
  firstPeriod,
  closingStock,
  openingStock,
  periodDays,
} from "../model/selection";
import { periodLabel } from "./periods";
import type { Context } from "./context";
import { esc, fmt, th, btn, month } from "./helpers";
import { quotaUsage, publishPlan } from "../model/orders";
export function parameterRows(config: Context["w"]["config"]) {
  return [
    ["Название", config.name],
    ["Горизонт", config.horizon === "year" ? "2027 год" : month(config.month)],
    ["Область", config.plant === "ALL" ? "Все комбинаты" : config.plant],
    ["Спрос", (config.demandFactor || 1) * 100 + "%"],
    ["Доступные часы", config.capacityFactor * 100 + "%"],
    ["Лимит выпуска", (config.productionFactor ?? 1) * 100 + "%"],
    ["Сырьевые поставки", (config.supplyFactor ?? 1) * 100 + "%"],
    ["Цены", (config.priceFactor ?? 1) * 100 + "%"],
    ["Производственная себестоимость", config.costFactor * 100 + "%"],
    ["Логистика · вся сеть", (config.logisticsFactor ?? 1) * 100 + "%"],
    ["Энерготариф", (config.energyFactor ?? 1) * 100 + "%"],
    ["Хранение", (config.holdingFactor ?? 1) * 100 + "%"],
  ];
}
export function parameters(config: Context["w"]["config"]) {
  return `<dl class="parameter-grid">${parameterRows(config)
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
    .join("")}</dl>`;
}
export function workspaceStrip(c: Context) {
  return `<div class="workspace-actions">${btn("Создать версию", "config", "outline")}${btn("Параметры версии", "show-parameters", "subtle")}${btn("Изменить параметры", "edit-config", "outline")}${btn("Пересчитать", "recalculate", "outline")}${btn("Удалить версию", "delete-case", "subtle")}</div>`;
}
export function approvalReview(c: Context) {
  const candidate = publishPlan(c.d, c.w, c.w.plan!, true),
    qs = candidate.versions.at(-1)!.quotas;
  const over = qs.filter((q) => quotaUsage(c.w, q) > q.limit + 0.01);
  const plants = c.ui.plants?.length
    ? c.ui.plants
    : c.ui.plant === "ALL"
      ? []
      : [c.ui.plant];
  const view = presentation(
    plantData(c.d, c.w.plan!, plants),
    plantSlice(c.w, plants, c.d),
    c.ui.analyticsUnit || "M3",
  );
  const unit = c.ui.analyticsUnit === "T" ? "т" : "м³",
    slice = { ...c.ui, unit: c.ui.analyticsUnit || ("M3" as "M3" | "T") };
  const m = metrics(view.d, view.w.plan!, slice),
    loads = resourceLoads(view.d, view.w.plan!, slice);
  const allocations = view.w.plan!.allocations.filter(
    (a) =>
      inPeriod(a.month, c.ui) &&
      (c.ui.group === "ALL" ||
        view.d.item.find((i) => i.item === a.item)?.itemgroup === c.ui.group),
  );
  const costs = blankCosts();
  for (const a of allocations)
    for (const k of Object.keys(costs) as (keyof typeof costs)[])
      costs[k] += a.costs?.[k] || 0;
  const orderCoverage = placedOrderCoverage(
      view.d,
      { ...view.w, orders: c.networkOrders || view.w.orders },
      slice,
    ),
    ordered = orderCoverage.requested,
    promised = orderCoverage.covered;
  return {
    over,
    html: `<p class="panel-note">Утверждение фиксирует план, параметры и коммерческие квоты, но <b>не подтверждает заявки клиентов</b> и не меняет обещания. Исходные обещания клиентам не меняются. Сводка: ${periodLabel(c.ui)}, выбранный ассортимент, ${unit}. Покрытие прогноза и покрытие размещённых заказов имеют разные знаменатели.</p><div class="table-wrap approval-business"><table data-no-selection>${th(["Покрытый спрос", "Остаточный дефицит сети", "Выручка", "Маржинальный доход", "Переменные затраты", "Загрузка мощностей", "Покрытие размещённых заказов"])}<tbody><tr><td>${fmt(m.covered, 1)} ${unit}<small>${fmt(m.coverage || 0, 1)}% от ${fmt(m.requested, 1)} ${unit} спроса сети</small></td><td>${fmt(m.networkUncovered, 1)} ${unit}<small>После решений · с учётом всех заводов</small></td><td>${fmt(m.revenue / 1e6, 1)} млн ₽</td><td>${fmt(m.margin / 1e6, 1)} млн ₽<small>${fmt(m.marginRate || 0, 1)}%</small></td><td>${fmt((m.revenue - m.margin) / 1e6, 1)} млн ₽<details><summary>Структура затрат</summary>${Object.entries(
      COST_LABELS,
    )
      .map(
        ([k, label]) =>
          `<div>${esc(label)}: ${fmt((costs[k as keyof typeof costs] || 0) / 1e6, 2)} млн ₽</div>`,
      )
      .join(
        "",
      )}</details></td><td>${fmt((100 * sum(loads, (r) => r.used)) / (sum(loads, (r) => r.available) || 1), 1)}%<small>${fmt(sum(loads, (r) => r.used))} / ${fmt(sum(loads, (r) => r.available))} ч</small></td><td>${ordered ? fmt((100 * promised) / ordered, 1) + "%" : "Нет заказов"}<small>${fmt(promised, 1)} / ${fmt(ordered, 1)} ${unit} · обеспечено расчётом / размещено · по месяцу, SKU, клиенту, сегменту и площадке; не OTIF</small></td></tr></tbody></table></div><p class="panel-note">Месячные квоты не означают исполнимости дневного расписания. Неразмещённый выпуск: ${fmt(
      sum(
        (view.w.reconciliation || []).filter(
          (r) =>
            inPeriod(r.month, c.ui) &&
            (c.ui.group === "ALL" ||
              view.d.item.find((i) => i.item === r.item)?.itemgroup ===
                c.ui.group),
        ),
        (r) => r.unplaced,
      ),
      1,
    )} ${unit}. Новые смены, поставки и логистические мощности требуют операционного согласования.</p>${over.length ? `<details><summary>Коммерческие превышения · ${over.length}</summary><div class="table-wrap"><table>${th(["Месяц / площадка", "Продукт / сегмент", "Обязательства", "Квота"])}<tbody>${over.map((q) => `<tr><td>${month(q.month)} · ${esc(q.plant)}</td><td>${esc(q.group)} / ${esc(q.segment)}</td><td>${fmt(quotaUsage(c.w, q), 1)}</td><td>${fmt(q.limit, 1)}</td></tr>`).join("")}</tbody></table></div></details>` : "<p>✓ Коммерческие обязательства укладываются в рассчитанные квоты.</p>"}`,
  };
}
