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
import {
  metrics,
  comparison,
  service,
  resourceLoads,
  percent,
  type Slice,
} from "../model/analytics";
import { budgetPlan, serviceTarget } from "../model/business-plan";
import { demandCauses } from "../model/diagnostics";
import { sum } from "../model/types";
import { esc, fmt, month, btn, badge, groupNames } from "./helpers";
import { monthlyChart, chartPanel } from "./charts";
import { networkMap } from "./map";
import { economicsScreen } from "./economics";
import { difference, plantName, unitName } from "./business-helpers";
export function overview(c: Context) {
  const { ui, w, d } = c,
    p = w.plan;
  if (!p) return "";
  const s: Slice = {
      month: ui.month,
      months: ui.months,
      plant: ui.plant,
      group: ui.group,
      unit: ui.analyticsUnit || "M3",
    },
    m = metrics(d, p, s),
    bp = budgetPlan(d)!,
    b = metrics(d, bp, s),
    otif = service(d, w, s),
    target = serviceTarget(d, ui.month, ui.plant),
    u = unitName(s.unit);
  const months = Array.from(
      { length: 12 },
      (_, i) => `2027-${String(i + 1).padStart(2, "0")}`,
    ),
    series = months.map((month) =>
      metrics(d, p, { ...s, month, months: [month] }),
    ),
    bs = months.map((month) =>
      metrics(d, bp, { ...s, month, months: [month] }),
    );
  const loads = resourceLoads(d, p, s),
    avg = percent(
      sum(loads, (r) => r.used),
      sum(loads, (r) => r.available),
    ),
    peak = Math.max(0, ...loads.map((r) => r.rate || 0));
  const shortage = p.demand
    .filter(
      (r) =>
        inPeriod(r.month, ui) &&
        r.unit === s.unit &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === r.item)?.itemgroup === ui.group) &&
        r.requested - r.covered > 0.1,
    )
    .sort((a, b) => b.requested - b.covered - (a.requested - a.covered));
  const first = shortage[0],
    cause = first ? demandCauses(d, first)[0] : null;
  const card = (
    id: string,
    title: string,
    value: string,
    unit: string,
    delta: string,
    foot: string,
    action: string,
  ) =>
    `<button class="kpi executive-kpi" data-testid="kpi-${id}" data-action="navigate" data-id="${action}"><div class="kpi-label">${title} ↗</div><div class="kpi-value">${value}<small>${unit}</small></div><div class="kpi-delta">${delta}</div><div class="kpi-foot">${foot}</div></button>`;
  return `<section class="executive-context"><div><span class="eyebrow">УПРАВЛЕНЧЕСКИЙ ОБЗОР</span><h2>${periodLabel(ui)} · ${ui.plant === "ALL" ? "Весь дивизион" : plantName(c, ui.plant)} · ${groupNames[ui.group]}</h2><p>Единая база отклонений: Бизнес-план 2027 · учебный прогноз на 01.01.2027</p></div></section><div class="kpis executive-kpis">${card("shipments", "План отгрузок", fmt(m.shipments), u, difference(m.shipments, b.shipments, u), `БП ${fmt(b.shipments)} ${u}`, "plan")}${card("revenue", "Выручка", fmt(m.revenue / 1e6, 1), "млн ₽", difference(m.revenue / 1e6, b.revenue / 1e6, "млн ₽", "up"), `БП ${fmt(b.revenue / 1e6, 1)} млн ₽ · выбранная продукция и единица`, "economics")}${card("margin", "Маржинальный доход", fmt(m.margin / 1e6, 1), "млн ₽", difference(m.margin / 1e6, b.margin / 1e6, "млн ₽", "up"), `БП ${fmt(b.margin / 1e6, 1)} млн ₽ · после хранения и энергии`, "economics")}${card("otif", "OTIF · прогноз", otif.rate === null ? "—" : fmt(otif.rate, 1), otif.rate === null ? "" : "%", otif.rate === null ? "Нет обязательств" : `${otif.rate >= target ? "✓" : "!"} ${fmt(otif.rate - target, 1)} п.п. к БП ${fmt(target, 1)}%`, `${otif.good} из ${otif.total} заказов вовремя и полностью`, "service")}</div><section class="executive-pulse"><button data-action="navigate" data-id="shortage"><span class="pulse-label">${ui.plant === "ALL" ? "Покрытие спроса" : "Вклад площадки в спрос сети"}</span><strong>${fmt(m.coverage || 0, 1)}%</strong><span>БП ${fmt(b.coverage || 0, 1)}% · ${ui.plant === "ALL" ? fmt(m.uncovered || 0, 1) + " " + u + " не обеспечено" : "Знаменатель — спрос всей сети"}</span></button><button data-action="navigate" data-id="loads"><span class="pulse-label">Загрузка · ресурсы выбранной продукции</span><strong>${fmt(avg || 0, 1)}% <small>физическая, по часам</small></strong><span>Пик ${fmt(peak, 1)}% · ${loads.filter((r) => (r.rate || 0) >= 99.9).length} ресурсов загружены на 100% · вклад среза ${fmt(
    sum(loads, (r) => r.selectedUsed),
    1,
  )} ч</span></button><button data-action="navigate" data-id="stocks"><span class="pulse-label">Конечный запас · ${u}</span><strong>${fmt(m.stock)} ${u}</strong><span>БП ${fmt(b.stock)} ${u} · ${difference(m.stock, b.stock, u)}</span></button></section><section class="panel management-focus"><div class="panel-head"><div><h2>${first ? "! Требуют решения" : "✓ Спрос обеспечен"}</h2><p>Объект → причина → проверяемое действие</p></div></div><div class="focus-actions"><button data-action="navigate" data-id="shortage"><strong>${first ? `${fmt(first.requested - first.covered, 1)} ${u}: ${esc(d.item.find((i) => i.item === first.item)?.proddescr)}` : "Нет дефицита спроса"}</strong><span>${cause ? esc(cause.title) : "Открыть полный баланс спроса"}</span><small>${cause ? esc(cause.action) : "Проверить изменение запасов"} →</small></button><button data-action="navigate" data-id="service"><strong>Сервис: ${otif.atRisk} заказов требуют проверки</strong><span>Причины: дата выпуска, неразмещённые партии, дневные лимиты маршрутов.</span><small>Открыть заказы и исходные обещания →</small></button><button data-action="navigate" data-id="loads"><strong>Узкие места: ${loads.filter((l) => (l.rate || 0) >= 95).length} ресурсов</strong><span>${loads[0] ? esc(loads[0].plantName + " · " + loads[0].name) + " · " + fmt(loads[0].rate || 0, 1) + "%" : "Нет данных"}</span><small>Проверить дополнительную смену или перераспределение →</small></button></div></section><div class="analytics-grid">${chartPanel(
    "volume-panel",
    "Выпуск и отгрузки относительно БП",
    "Нажмите столбец или точку — период изменится во всех разделах",
    monthlyChart(
      "volume",
      "Выпуск и отгрузки",
      u,
      [
        {
          name: "Выпуск · БП",
          values: bs.map((m) => m.production),
          color: "#a1a9b7",
          dashed: true,
        },
        {
          name: "Выпуск · план",
          values: series.map((m) => m.production),
          color: "#4769ff",
        },
        {
          name: "Отгрузки · БП",
          values: bs.map((m) => m.shipments),
          color: "#59667f",
          line: true,
          dashed: true,
        },
        {
          name: "Отгрузки · план",
          values: series.map((m) => m.shipments),
          color: "#a5246c",
          line: true,
        },
      ],
      selectedMonths(ui),
    ),
  )}${chartPanel(
    "finance-panel",
    "Выручка и маржинальный доход",
    "млн ₽ · полная сопоставимая структура затрат",
    monthlyChart(
      "finance",
      "Экономика относительно БП",
      "млн ₽",
      [
        {
          name: "Выручка · БП",
          values: bs.map((m) => m.revenue / 1e6),
          color: "#a1a9b7",
          dashed: true,
        },
        {
          name: "Выручка · план",
          values: series.map((m) => m.revenue / 1e6),
          color: "#4769ff",
        },
        {
          name: "МД · БП",
          values: bs.map((m) => m.margin / 1e6),
          color: "#59667f",
          line: true,
          dashed: true,
        },
        {
          name: "МД · план",
          values: series.map((m) => m.margin / 1e6),
          color: "#a5246c",
          line: true,
        },
      ],
      selectedMonths(ui),
    ),
  )}</div>${economicsScreen(c)}<section class="panel"><div class="panel-head"><div><h2>Схема дивизиона и распределительных центров</h2><p>Схематичная цепочка: комбинат → РЦ → покупатель. Объекты и объёмы синхронизированы с фильтрами; географические координаты не используются.</p></div></div>${networkMap(c)}</section>`;
}
