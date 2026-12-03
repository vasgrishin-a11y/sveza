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
import { serviceTarget } from "../model/business-plan";
import type { Context } from "./context";
import { service } from "../model/analytics";
import { esc, fmt, date, empty, badge, th, month } from "./helpers";
export function serviceScreen(c: Context) {
  const s = service(c.d, c.w, {
    month: c.ui.month,
    months: c.ui.months,
    plant: c.ui.plant,
    group: c.ui.group,
    unit: c.ui.analyticsUnit || "M3",
  });
  const rows = s.rows;
  const target = serviceTarget(c.d, c.ui.month, c.ui.plant);
  return `<div class="callout"><div><strong>Прогнозный OTIF — не фактический сервис</strong><p>Расчёт по датам отгрузки, не доставки клиенту. Доля целых подтверждённых заказов, для которых весь объём размещён и все партии прогнозируются не позже исходных обещаний. Цель ≥ ${target}% — учебная, не норматив Свезы. Месяц отбора — последнее исходное обещание; при выборе площадки проверяется весь связанный заказ.</p></div></div><div class="kpis service-kpis">${[
    ["Заказов к исполнению", String(s.total)],
    ["Вовремя и полностью", String(s.good)],
    ["Под риском", String(s.atRisk)],
    ["OTIF · прогноз", s.rate === null ? "—" : fmt(s.rate, 1) + "%"],
    [
      "БП OTIF / Δ, п.п.",
      s.rate === null ? "—" : fmt(target, 1) + "% / " + fmt(s.rate - target, 1),
    ],
  ]
    .map(
      ([label, value]) =>
        `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div></div>`,
    )
    .join(
      "",
    )}</div><section class="panel"><div class="panel-head"><div><h2>Обязательства · ${periodLabel(c.ui)}</h2><p>Заявки, отменённые и отгруженные заказы исключены. Дат фактических отгрузок в модели нет.</p></div></div><div class="table-wrap"><table>${th(["Заказ / покупатель", "Продукция", "Полный объём", "Исходные сроки партий", "Текущий прогноз", "Статус / причина", ""])}<tbody>${rows
    .map(
      (r) =>
        `<tr><td><strong>${esc(r.order.id)}</strong><small>${esc(c.d.loc.find((l) => l.loc === r.order.customer)?.locdescr)}</small></td><td>${esc(c.d.item.find((i) => i.item === r.order.item)?.proddescr)}<small>${esc(r.order.item)}</small></td><td>${fmt(r.order.qty, 1)} ${c.d.item.find((i) => i.item === r.order.item)?.baseuom === "T" ? "т" : "м³"}</td><td>${r.order.lines.map((l) => `${esc(c.d.loc.find((p) => p.loc === l.plant)?.locdescr.replace("Свеза ", ""))}: ${date(l.baselineShip || l.promised)}`).join("<br>")}</td><td>${r.order.lines.map((l) => date(l.forecast)).join("<br>")}</td><td>${badge(r.good ? "✓ Вовремя и полностью" : r.missing ? "! Нет прогноза" : r.incomplete ? "! Объём не размещён" : "! Опоздание", r.good ? "green" : "amber")}<small>${r.order.lines
          .filter((l) => l.cause)
          .map((l) => esc(l.cause))
          .join(
            "; ",
          )}</small></td><td><button class="text-btn" data-action="open-order" data-id="${esc(r.order.id)}">К заказу →</button></td></tr>`,
    )
    .join(
      "",
    )}</tbody></table>${rows.length ? "" : empty("Нет подтверждённых обязательств в срезе", "Измените период или фильтры.")}</div></section>`;
}
