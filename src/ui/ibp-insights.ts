import { approvalStatus } from "./approval-status";
import { difference } from "./business-helpers";
import { processOrder } from "../model/processes";
import { quantityFactor } from "../model/presentation";
import type { Context } from "./context";
import {
  metrics,
  resourceLoads,
  placedOrderCoverage,
} from "../model/analytics";
import { budgetPlan } from "../model/business-plan";
import { inPeriod, selectedMonths } from "../model/selection";
import { sum } from "../model/types";
import { isApproved } from "../model/presentation";
import { monthlyChart, chartPanel } from "./charts";
import { parameterRows } from "./workspace";
import { fmt, esc, th, btn, groupNames } from "./helpers";
export function salesInsights(c: Context) {
  const { d, w, ui } = c;
  const s = { ...ui, unit: ui.analyticsUnit || ("M3" as "M3" | "T") },
    m = metrics(d, w.plan!, s),
    bp = budgetPlan(d)!,
    b = metrics(d, bp, s);
  const budgetSeries = Array.from({ length: 12 }, (_, i) =>
    metrics(d, bp, {
      ...s,
      month: `2027-${String(i + 1).padStart(2, "0")}`,
      months: undefined,
    }),
  );
  const series = Array.from({ length: 12 }, (_, i) => {
    const month = `2027-${String(i + 1).padStart(2, "0")}`;
    const metric = metrics(d, w.plan!, { ...s, month, months: [month] });
    const firm = sum(
      w.orders.filter(
        (o) =>
          o.status === "CONFIRMED" &&
          o.requested.startsWith(month) &&
          (ui.group === "ALL" ||
            d.item.find((i) => i.item === o.item)?.itemgroup === ui.group),
      ),
      (o) =>
        sum(
          o.lines.filter((l) => ui.plant === "ALL" || l.plant === ui.plant),
          (l) => l.qty * quantityFactor(d, o.item, ui.analyticsUnit || "M3"),
        ),
    );
    return { ...metric, firm, forecast: Math.max(0, metric.requested - firm) };
  });
  return `<div class="kpis">${[
    ["Выручка", m.revenue / 1e6, b.revenue / 1e6, "млн ₽"],
    ["Маржинальный доход", m.margin / 1e6, b.margin / 1e6, "млн ₽"],
    ["Маржинальность", m.marginRate || 0, b.marginRate || 0, "%"],
    [
      "Переменные затраты",
      (m.revenue - m.margin) / 1e6,
      (b.revenue - b.margin) / 1e6,
      "млн ₽",
    ],
  ]
    .map(
      ([label, v, target, u]) =>
        `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${fmt(Number(v), 1)}<small>${u}</small></div><p>БП ${fmt(Number(target), 1)} ${u}</p>${difference(Number(v), Number(target), String(u), label === "Переменные затраты" ? "down" : "up")}</div>`,
    )
    .join("")}</div><div class="analytics-grid">${chartPanel(
    "ibp-finance",
    "Финансовый профиль плана",
    "Выручка и МД · млн ₽",
    monthlyChart(
      "ibp-finance",
      "Финансовый профиль",
      "млн ₽",
      [
        {
          name: "Выручка · БП",
          values: budgetSeries.map((r) => r.revenue / 1e6),
          color: "#8794b2",
          dashed: true,
        },
        {
          name: "МД · БП",
          values: budgetSeries.map((r) => r.margin / 1e6),
          color: "#9b7651",
          line: true,
          dashed: true,
        },
        {
          name: "Выручка",
          values: series.map((r) => r.revenue / 1e6),
          color: "#4769ff",
        },
        {
          name: "МД",
          values: series.map((r) => r.margin / 1e6),
          color: "#16998b",
          line: true,
        },
      ],
      selectedMonths(ui),
    ),
  )}${chartPanel(
    "ibp-demand-mix",
    "Заказы и прогноз будущего спроса",
    "Исходный профиль пожеланий 30% / 15% / 5%; подтверждено только обеспеченное подмножество · далее прогноз",
    monthlyChart(
      "firm-forecast",
      "Заказы и прогноз",
      ui.analyticsUnit === "T" ? "т" : "м³",
      [
        {
          name: "Подтверждённые заказы",
          values: series.map((r) => r.firm),
          color: "#16998b",
        },
        {
          name: "Прогноз без заказов",
          values: series.map((r) => r.forecast),
          color: "#94a5d3",
        },
      ],
      selectedMonths(ui),
    ),
  )}</div>`;
}
export function capacityInsights(c: Context) {
  const months = selectedMonths(c.ui);
  const loads = resourceLoads(c.d, c.w.plan!, {
    ...c.ui,
    unit: c.ui.analyticsUnit || "M3",
  });
  const res = [...new Set(loads.map((r) => r.res))].sort(
    (a, b) =>
      a.split("_")[0].localeCompare(b.split("_")[0]) ||
      processOrder(a) - processOrder(b) ||
      a.localeCompare(b),
  );
  return `<div class="capacity-summary capacity-matrix"><h3>Загрузка по месяцам · ресурс × период</h3><div class="table-wrap"><table class="coverage-heatmap" data-no-selection style="--period-count:${months.length}"><colgroup><col style="width:300px">${months.map(() => `<col style="width:92px">`).join("")}</colgroup>${th(["Ресурс", ...months])}<tbody>${res
    .map(
      (id) =>
        `<tr><th scope="row">${esc(loads.find((r) => r.res === id)?.plantName)} · ${esc(loads.find((r) => r.res === id)?.name)}</th>${months
          .map((m) => {
            const r = loads.find((r) => r.res === id && r.month === m);
            return `<td><span class="heat-cell ${r?.rate === null || !r ? "" : r.rate >= 99.95 ? "load-critical" : r.rate >= 90 ? "load-optimal" : "load-low"}">${r?.rate === null || !r ? "—" : fmt(r.rate, 1) + "%"}</span></td>`;
          })
          .join("")}</tr>`,
    )
    .join("")}</tbody></table></div></div>`;
}
export function versionSummary(c: Context) {
  const versions = c.workspaces || [c.w];
  const factor = (w: Context["w"], key: string, base: number) => {
    const rules = (w.config.settings?.rules || []).filter(
      (r) =>
        r.values[key] !== undefined &&
        selectedMonths(c.ui).some((m) => m >= r.from && m <= r.to),
    );
    const scopeName = (id: string) =>
      c.d.loc.find((r) => r.loc === id)?.locdescr ||
      c.d.res.find((r) => r.res === id)?.resdescr ||
      c.d.item.find((r) => r.item === id)?.proddescr ||
      groupNames[id] ||
      id;
    return `База ${fmt(base * 100)}%${rules.length ? `<details><summary>Локальные правила: ${rules.length}</summary>${rules.map((r) => `<p>${fmt(r.values[key] * 100, 1)}% · ${esc([...r.plants, ...r.items, ...r.groups, ...r.resources, ...r.clients, ...r.segments, ...r.locations, ...r.lanes].map(scopeName).join(", ") || "Вся сеть")} · ${esc(r.from)} — ${esc(r.to)}</p>`).join("")}</details>` : ""}`;
  };
  return `<div class="panel-head"><div><h2>Версии плана · параметры и бизнес-результаты</h2><p>Выбранная версия задаётся только общим фильтром сверху. Ниже — сравнение альтернатив в том же периоде и срезе. Покрытие спроса = обеспеченный объём / весь прогноз сети, не доля подтверждённых заказов. Покрытие заказов — расчётное обеспечение активных размещённых заявок и подтверждённых заказов независимо от утверждения версии; не подтверждение заказа и не OTIF. Все версии сравниваются на едином активном портфеле текущей версии в выбранном периоде и ассортименте; фильтр площадок ограничивает обеспечение, не знаменатель. Сетевой дефицит учитывает обеспечение всеми заводами, даже при выборе одного комбината. Индексы параметров: общая база и отдельные локальные правила, а не единый средний процент для всего ассортимента.</p></div>${btn("Утвердить текущую версию", "approve", "primary")}${isApproved(c.w) ? btn("Откатить утверждение", "approval-rollback", "outline") : ""}</div><div class="table-wrap version-results"><table>${th(["Версия", "Статус", "Спрос, % исходного", "Доступные часы, %", "Цена, % исходной", "Базовая себестоимость, %", "Выручка, млн ₽", "МД, млн ₽", "Обеспечено / спрос сети", "Покрытие заказов", "Остаточный дефицит сети", "Запас", "Загрузка", "Не размещено"])}<tbody>${(
    c.workspaces || [c.w]
  )
    .map((w) => {
      if (!w.plan)
        return `<tr><td><strong>${esc(w.meta?.caseName || w.config.name)}</strong></td><td>Не рассчитана</td><td colspan="12">Требуется расчёт версии</td></tr>`;
      const s = { ...c.ui, unit: c.ui.analyticsUnit || ("M3" as "M3" | "T") },
        m = metrics(c.d, w.plan!, s),
        ll = resourceLoads(c.d, w.plan!, s),
        orders = placedOrderCoverage(
          c.d,
          { ...w, orders: c.networkOrders || w.orders },
          s,
        );
      return `<tr><td><strong>${esc(w.meta?.caseName || w.config.name)}</strong>${approvalStatus(w)}<small>${esc(w.meta?.parent || "Исходная версия")}</small></td><td>${approvalStatus(w, false)}</td><td>${factor(w, "demand", w.config.demandFactor)}</td><td>${factor(w, "hours", w.config.capacityFactor)}</td><td>${factor(w, "price", w.config.priceFactor || 1)}</td><td>${fmt(w.config.costFactor * 100)}%</td><td>${fmt(m.revenue / 1e6, 1)}</td><td>${fmt(m.margin / 1e6, 1)}</td><td>${fmt(m.coverage || 0, 1)}%<small>${fmt(m.covered)} / ${fmt(m.requested)} · спрос сети, не заказы</small></td><td>${orders.rate === null ? "Нет заказов" : fmt(orders.rate, 1) + "%"}<small>${fmt(orders.covered, 1)} / ${fmt(orders.requested, 1)} ${s.unit === "T" ? "т" : "м³"} · расчётное покрытие / размещённые заказы</small>${w.needsRecalculation ? "<small>Предыдущий расчёт · требуется пересчёт</small>" : ""}</td><td>${fmt(m.networkUncovered, 1)}</td><td>${fmt(m.stock)}</td><td>${fmt((100 * sum(ll, (r) => r.used)) / (sum(ll, (r) => r.available) || 1), 1)}%</td><td>${fmt(
        sum(
          (w.reconciliation || []).filter(
            (r) =>
              inPeriod(r.month, c.ui) &&
              (c.ui.plant === "ALL" || r.plant === c.ui.plant),
          ),
          (r) => r.unplaced,
        ),
        1,
      )}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div><details class="version-parameters"><summary>Все параметры версий</summary><div class="table-wrap"><table>${th(["Параметр", ...versions.map((w) => w.meta?.caseName || w.config.name)])}<tbody>${parameterRows(
    c.w.config,
  )
    .map(
      ([label], i) =>
        `<tr><th scope="row">${esc(label)}</th>${versions.map((w) => `<td>${esc(parameterRows(w.config)[i][1])}</td>`).join("")}</tr>`,
    )
    .join(
      "",
    )}</tbody></table></div></details><details class="version-history"><summary>История текущей версии · ${esc(c.w.meta?.caseName)}</summary><div class="table-wrap"><table>${th(["Дата", "Действие", "Подробности"])}<tbody>${c.w.journal.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.action)}</td><td>${esc(r.detail)}</td></tr>`).join("")}</tbody></table></div></details>`;
}
