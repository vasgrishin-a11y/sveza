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
  return `<section class="panel scenario-strip"><div><strong>Сценарий внутри версии</strong><select id="case-select" aria-label="Сценарий внутри версии">${(
    c.workspaces || []
  )
    .filter((w) => w.meta?.editionId === c.w.meta?.editionId)
    .map(
      (w) =>
        `<option value="${esc(w.meta?.caseId)}" ${w.meta?.caseId === c.w.meta?.caseId ? "selected" : ""}>${esc(w.meta?.caseName)}${w.versions.length ? " · утверждён" : " · черновик"}</option>`,
    )
    .join(
      "",
    )}</select></div><div>${btn("Создать версию / сценарий", "config", "primary")}${btn("Параметры и история", "show-parameters", "outline")}${btn("Удалить", "delete-case", "outline")}</div></section>`;
}
export function approvalReview(c: Context) {
  const candidate = publishPlan(c.d, c.w, c.w.plan!, true),
    qs = candidate.versions.at(-1)!.quotas;
  const over = qs.filter((q) => quotaUsage(c.w, q) > q.limit + 0.01);
  return {
    over,
    html: `<p class="panel-note">Утверждение публикует коммерческие квоты и фиксирует параметры. Исходные обещания клиентам не меняются. Бизнес-план остаётся неизменным.</p><div class="table-wrap"><table>${th(["Месяц", "Комбинат / продукт", "Обязательства", "Новый лимит", "Превышение", "Что проверить"])}<tbody>${over.map((q) => `<tr><td>${month(q.month)}</td><td>${esc(c.d.loc.find((l) => l.loc === q.plant)?.locdescr)}<small>${esc(q.group)} · ${esc(c.d.demand_stream.find((s) => s.dmdstream === q.segment)?.descr || q.segment)}</small></td><td>${fmt(quotaUsage(c.w, q), 1)}</td><td>${fmt(q.limit, 1)}</td><td class="warning">! ${fmt(quotaUsage(c.w, q) - q.limit, 1)}</td><td>Перераспределить обеспечение, изменить квоту или согласовать новое обещание</td></tr>`).join("") || '<tr><td colspan="6">✓ Коммерческие обязательства укладываются в рассчитанные квоты.</td></tr>'}</tbody></table></div><div class="table-wrap"><table>${th(["Не размещено в расписании", "Единица", "Объём", "Что означает"])}<tbody>${[
      "M3",
      "T",
    ]
      .map(
        (unit) =>
          `<tr><td>${periodLabel(c.ui)}</td><td>${unit === "T" ? "т" : "м³"}</td><td>${fmt(
            (c.w.reconciliation || [])
              .filter(
                (r) =>
                  inPeriod(r.month, c.ui) &&
                  c.d.item.find((i) => i.item === r.item)?.baseuom === unit,
              )
              .reduce((a, r) => a + r.unplaced, 0),
            1,
          )}</td><td>Месячные квоты можно зафиксировать, но это не подтверждение исполнимости дневных кампаний. Требуется ресурсное решение.</td></tr>`,
      )
      .join("")}</tbody></table></div>`,
  };
}
