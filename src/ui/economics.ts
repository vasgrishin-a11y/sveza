import { customerBubbles } from "./customers";
import { subgroup } from "../model/presentation";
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
import { COST_LABELS, blankCosts } from "../model/economics";
import { budgetPlan } from "../model/business-plan";
import {
  metrics,
  comparison,
  service,
  percent,
  type Slice,
} from "../model/analytics";
import { sum } from "../model/types";
import { fmt, esc, month, empty, th, groupNames, badge } from "./helpers";
import { monthlyChart, chartPanel } from "./charts";

export function economicsScreen(c: Context) {
  const { d, w, ui } = c,
    p = w.plan;
  if (!p) return empty("Нет плана", "Сначала выполните расчёт.");
  const s: Slice = {
    month: ui.month,
    months: ui.months,
    plant: ui.plant,
    group: ui.group,
    unit: ui.analyticsUnit || "M3",
  };
  const selected = metrics(d, p, s),
    base = comparison(d, w, s),
    otif = service(d, w, s, "active");
  const itemMap = new Map(d.item.map((i) => [i.item, i]));
  const allocations = p.allocations.filter(
    (a) =>
      inPeriod(a.month, s) &&
      (s.plant === "ALL" || a.plant === s.plant) &&
      (s.group === "ALL" || itemMap.get(a.item)?.itemgroup === s.group) &&
      itemMap.get(a.item)?.baseuom === s.unit,
  );
  const groups = [
    ...new Set(
      allocations.map((a) => itemMap.get(a.item)?.itemgroup || a.item),
    ),
  ]
    .map((group) => {
      const m = metrics(d, p, { ...s, group }),
        b = comparison(d, w, { ...s, group });
      return { group, ...m, delta: b ? m.revenue - b.metrics.revenue : null };
    })
    .sort((a, b) => b.revenue - a.revenue);
  const maxRevenue = Math.max(1, ...groups.map((g) => g.revenue));
  const clients = [...new Set(allocations.map((a) => a.customer))]
    .map((customer) => {
      const rows = allocations.filter((a) => a.customer === customer),
        revenue = sum(rows, (a) => a.cost + a.margin),
        margin = sum(rows, (a) => a.margin);
      const orders = otif.rows.filter((r) => r.order.customer === customer);
      return {
        customer,
        revenue,
        margin,
        ratio: percent(margin, revenue),
        service: percent(orders.filter((r) => r.good).length, orders.length),
        orders: orders.length,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);
  const demandSeries = Array.from({ length: 12 }, (_, i) =>
    metrics(d, p, {
      ...s,
      months: undefined,
      month: `2027-${String(i + 1).padStart(2, "0")}`,
    }),
  );
  const unit = s.unit === "T" ? "т" : "м³";
  const costs = blankCosts();
  for (const a of allocations)
    for (const key of Object.keys(costs) as (keyof typeof costs)[])
      costs[key] += a.costs?.[key] || 0;
  const costTotal = Object.values(costs).reduce((a, b) => a + b, 0);
  const costPanel = chartPanel(
    "cost-panel",
    "Структура затрат",
    "млн ₽",
    `<div class="cost-bars">${Object.entries(COST_LABELS)
      .map(([key, label]) => {
        const value = costs[key as keyof typeof costs] || 0;
        return `<button data-action="cost-detail" data-id="${key}"><span>${label}</span><i style="width:${costTotal ? (value / costTotal) * 65 : 0}%"></i><strong>${fmt(value / 1e6, 2)} млн ₽</strong><small>${fmt(costTotal ? (value / costTotal) * 100 : 0, 1)}%</small></button>`;
      })
      .join("")}</div>`,
  );
  const groupsBody = `<div class="revenue-hierarchy">${groups
    .map((g) => {
      const aa = allocations.filter(
        (a) => itemMap.get(a.item)?.itemgroup === g.group,
      );
      const subs = [...new Set(aa.map((a) => subgroup(d, a.item)))];
      return `<details class="revenue-group"><summary><b>${esc(groupNames[g.group] || g.group)}</b><span class="mix-track"><i style="width:${(100 * g.revenue) / maxRevenue}%"></i></span><strong>${fmt(g.revenue / 1e6, 1)} млн ₽</strong><small>Δ БП ${g.delta === null ? "—" : fmt(g.delta / 1e6, 1)} млн ₽</small></summary>${subs
        .map((sub) => {
          const rows = aa.filter((a) => subgroup(d, a.item) === sub),
            rev = sum(rows, (a) => a.cost + a.margin);
          return `<details class="revenue-subgroup"><summary>${esc(sub)}<strong>${fmt(rev / 1e6, 1)} млн ₽ · ${fmt((100 * rev) / (g.revenue || 1), 1)}%</strong></summary><div class="table-wrap"><table>${th(["Продукт", "Выручка, млн ₽", "МД, млн ₽", "Отгрузки, " + (s.unit === "T" ? "т" : "м³")])}<tbody>${[
            ...new Set(rows.map((a) => a.item)),
          ]
            .map((item) => {
              const rr = rows.filter((a) => a.item === item);
              return `<tr><td>${esc(itemMap.get(item)?.proddescr || item)}</td><td>${fmt(sum(rr, (a) => a.cost + a.margin) / 1e6, 1)}</td><td>${fmt(sum(rr, (a) => a.margin) / 1e6, 1)}</td><td>${fmt(
                sum(rr, (a) => a.qty),
                1,
              )}</td></tr>`;
            })
            .join("")}</tbody></table></div></details>`;
        })
        .join("")}</details>`;
    })
    .join("")}</div>`;
  return `${costPanel}<div class="analytics-grid">${chartPanel("mix-panel", "Выручка по продуктовым направлениям", "Текущий срез · нажмите направление, чтобы раскрыть его экономику", groupsBody)}${chartPanel(
    "demand-panel",
    s.plant === "ALL" ? "Спрос и его покрытие" : "Спрос сети и вклад площадки",
    `2027 · ${unit} · фильтр площадки не уменьшает знаменатель спроса сети`,
    monthlyChart(
      "demand",
      "Спрос и покрытие",
      unit,
      [
        {
          name: "Спрос · БП",
          values: Array.from(
            { length: 12 },
            (_, i) =>
              metrics(d, budgetPlan(d)!, {
                ...s,
                months: undefined,
                month: `2027-${String(i + 1).padStart(2, "0")}`,
              }).requested,
          ),
          color: "#59667f",
          line: true,
          dashed: true,
        },
        {
          name: "Спрос сети",
          values: demandSeries.map((m) => m.requested),
          color: "#a1a9b7",
          dashed: true,
        },
        {
          name: s.plant === "ALL" ? "Обеспеченный спрос" : "Вклад площадки",
          values: demandSeries.map((m) => m.covered),
          color: "#4769ff",
        },
      ],
      selectedMonths(ui),
      true,
    ),
  )}</div><section class="panel" id="customer-economics"><div class="panel-head"><div><h2>Покупатели: экономика и риск сервиса</h2><p>Сегментация по экономическому вкладу · цели маржи и риск сервиса</p></div><button class="panel-link" data-action="navigate" data-id="service">Все обязательства →</button></div>${customerBubbles(c)}<details class="customer-table"><summary>Таблица покупателей · экономика и сервис</summary><div class="table-wrap"><table>${th(["Покупатель", "Выручка, млн ₽", "МД, млн ₽", "Доля МД", "OTIF · прогноз", "Выборка сервиса"])}<tbody>${clients
    .slice(0, 1000)
    .map(
      (r) =>
        `<tr data-customer="${esc(r.customer)}" data-revenue="${r.revenue}" data-orders="${r.orders}"><td><strong>${esc(d.loc.find((l) => l.loc === r.customer)?.locdescr || r.customer)}</strong><small>${esc(r.customer)}</small></td><td>${fmt(r.revenue / 1e6, 1)}</td><td>${fmt(r.margin / 1e6, 1)}</td><td>${r.ratio === null ? "—" : fmt(r.ratio, 1) + "%"}</td><td>${r.service === null ? "Нет обязательств" : fmt(r.service, 1) + "%"}</td><td>${r.orders} заказов</td></tr>`,
    )
    .join(
      "",
    )}</tbody></table>${clients.length ? "" : empty("Нет обеспеченных продаж", "Измените период, группу или площадку.")}</div></details><p class="panel-note">Клиентский OTIF не вычисляется из покрытия спроса. Если нет подтверждённых заказов, показатель отсутствует, а не равен 100%. Финансовая и сервисная выборки имеют разные основания и не подменяют друг друга.</p></section>`;
}
