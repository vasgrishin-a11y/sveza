import type { Context } from "./context";
import {
  fmt,
  esc,
  icon,
  badge,
  btn,
  month,
  empty,
  date,
  groupNames,
} from "./helpers";
import { networkMap } from "./map";
import { sum } from "../model/types";
import {
  metrics,
  comparison,
  service,
  resourceLoads,
  percent,
  SERVICE_TARGET,
  type Slice,
} from "../model/analytics";
import { monthlyChart, chartPanel } from "./charts";

function delta(value: number, base: number | undefined, unit: string) {
  if (base === undefined) return "Нет базы сравнения";
  const diff = value - base,
    rate = percent(diff, Math.abs(base));
  return `${diff > 0 ? "↑ +" : diff < 0 ? "↓ " : "= "}${fmt(diff, 1)} ${unit}${rate === null ? " · база 0" : ` (${diff > 0 ? "+" : ""}${fmt(rate, 1)}%)`}`;
}
function kpi(
  id: string,
  label: string,
  value: string,
  unit: string,
  foot: string,
  detail: string,
  action = "plan",
  tone = "",
) {
  return `<button class="kpi executive-kpi ${tone}" data-testid="kpi-${id}" data-action="navigate" data-id="${action}"><div class="kpi-label">${label}<span aria-hidden="true">↗</span></div><div class="kpi-value">${value}<small>${unit}</small></div><div class="kpi-delta">${foot}</div><div class="kpi-foot">${detail}</div></button>`;
}
export function overview(c: Context) {
  const { w, d, ui } = c,
    p = w.plan;
  if (!p)
    return empty("Расчёт сети", "Загружаем данные и строим месячные балансы…");
  const s: Slice = {
    month: ui.month,
    plant: ui.plant,
    group: ui.group,
    unit: ui.analyticsUnit || "M3",
  };
  const u = s.unit === "T" ? "т" : "м³",
    m = metrics(d, p, s),
    base = comparison(d, w, s),
    otif = service(d, w, s);
  const months = Array.from(
    { length: 12 },
    (_, i) => `2027-${String(i + 1).padStart(2, "0")}`,
  );
  const series = months.map((month) => metrics(d, p, { ...s, month }));
  const published = w.versions.at(-1);
  const siteName = (plant: string) =>
    d.loc.find((l) => l.loc === plant)?.locdescr.replace("Свеза ", "") || plant;
  const resource = resourceLoads(d, p, s);
  const currentSite = ui.plant === "ALL" ? "Весь дивизион" : siteName(ui.plant);
  const selectedRows = p.rows.filter(
    (r) =>
      r.month === ui.month &&
      r.unit === s.unit &&
      (s.group === "ALL" || r.group === s.group) &&
      (s.plant === "ALL" || r.plant === s.plant),
  );
  const noVolume = !selectedRows.some(
    (r) => r.production || r.shipments || r.reference || r.opening,
  );
  const coverageLabel =
    ui.plant === "ALL" ? "Покрытие спроса" : "Вклад площадки в спрос сети";
  const capacityUsed = sum(resource, (l) => l.used),
    capacityAvailable = sum(resource, (l) => l.available);
  const capacityRate = percent(capacityUsed, capacityAvailable);
  const bottlenecks = resource.filter(
    (l) =>
      l.status === "Узкое место" ||
      l.status === "Перегрузка" ||
      l.status === "Нет мощности",
  );
  const context = `${month(ui.month)} · ${currentSite} · ${groupNames[ui.group] || ui.group}`;
  const serviceStatus =
    otif.rate === null
      ? "Нет обязательств"
      : otif.rate >= SERVICE_TARGET
        ? "✓ В пределах цели"
        : "! Ниже цели";
  const cards =
    kpi(
      "shipments",
      "План отгрузок",
      fmt(m.shipments),
      u,
      delta(m.shipments, base?.metrics.shipments, u),
      base ? esc(base.label) : "Первый месяц без сравнения",
      "plan",
    ) +
    kpi(
      "revenue",
      "Плановая выручка",
      fmt(m.revenue / 1e6, 1),
      "млн ₽",
      delta(
        m.revenue / 1e6,
        base ? base.metrics.revenue / 1e6 : undefined,
        "млн ₽",
      ),
      `Все единицы выбранной группы · ${base ? esc(base.label) : "нет базы"}`,
      "economics",
    ) +
    kpi(
      "margin",
      "Маржинальный доход",
      fmt(m.margin / 1e6, 1),
      "млн ₽",
      delta(
        m.margin / 1e6,
        base ? base.metrics.margin / 1e6 : undefined,
        "млн ₽",
      ),
      `Доля в выручке: ${m.marginRate === null ? "нет выручки" : fmt(m.marginRate, 1) + "%"} · после затрат и доставки`,
      "economics",
    ) +
    kpi(
      "otif",
      "OTIF · прогноз",
      otif.rate === null ? "—" : fmt(otif.rate, 1),
      otif.rate === null ? "" : "%",
      `${serviceStatus} · цель ≥ ${SERVICE_TARGET}%*`,
      `${otif.good} из ${otif.total} заказов вовремя и полностью · не факт`,
      "service",
      otif.rate !== null && otif.rate < SERVICE_TARGET ? "needs-attention" : "",
    );
  const shortageText =
    m.uncovered === null
      ? "Не является дефицитом завода: знаменатель — спрос всей сети"
      : `${fmt(m.uncovered, 1)} ${u} не покрыто · цель 100%`;
  const balance = monthlyChart(
    "volume",
    "Выпуск и отгрузки",
    u,
    [
      {
        name: "Ориентир выпуска CSV",
        values: series.map((r) => r.reference),
        color: "#a1a9b7",
        dashed: true,
      },
      {
        name: "Расчётный выпуск",
        values: series.map((r) => r.production),
        color: "#4769ff",
      },
      {
        name: "План отгрузок",
        values: series.map((r) => r.shipments),
        color: "#a5246c",
        line: true,
      },
    ],
    ui.month,
  );
  const financialSeries = [
    {
      name: "Выручка",
      values: series.map((r) => r.revenue / 1e6),
      color: "#4769ff",
    },
    {
      name: "Маржинальный доход",
      values: series.map((r) => r.margin / 1e6),
      color: "#a5246c",
      line: true,
    },
  ];
  if (published)
    financialSeries.push({
      name: "Выручка · утверждённая",
      values: months.map(
        (month) => metrics(d, published.plan, { ...s, month }).revenue / 1e6,
      ),
      color: "#59667f",
      line: true,
      dashed: true,
    } as (typeof financialSeries)[number]);
  const finance = monthlyChart(
    "finance",
    "Экономика плана",
    "млн ₽",
    financialSeries,
    ui.month,
  );
  const coverage = m.coverage === null ? "—" : fmt(m.coverage, 1) + "%";
  const risks = otif.rows.filter((r) => !r.good);
  const demoLoaded = w.orders.some((o) => o.id.startsWith("DEMO-"));
  const watch = risks.length || bottlenecks.length || !!m.uncovered;
  return `<section class="executive-context" aria-label="Контекст обзора"><div><span class="eyebrow">УПРАВЛЕНЧЕСКИЙ ОБЗОР</span><h2>${esc(context)}</h2><p>Плановый горизонт 2027 · фактические отгрузки не загружены · сравнение: ${esc(base?.label || "нет базы")}</p></div><div class="unit-switch" role="group" aria-label="Единицы объёмных показателей"><button data-action="analytics-unit" data-id="M3" aria-pressed="${s.unit === "M3"}">Продукция · м³</button><button data-action="analytics-unit" data-id="T" aria-pressed="${s.unit === "T"}">Биопродукты · т</button></div></section>
 ${ui.mode === "control" ? '<div class="callout warn"><div><strong>Контрольный стенд Д‑104</strong><p>Финансовая модель и годовые мощности в контрольном стенде не заданы. Нулевые финансовые суммы здесь не являются оценкой доходности; используйте сетевой режим для экономики дивизиона.</p></div></div>' : ""}
 <div class="kpis executive-kpis">${cards}</div>
 <section class="executive-pulse" aria-label="Сигналы управления"><button data-action="navigate" data-id="shortage"><span class="pulse-label">${coverageLabel} · ${u}</span><strong>${coverage}</strong><span>${shortageText}</span></button><button data-action="navigate" data-id="loads"><span class="pulse-label">Загрузка ресурсов · все группы</span><strong>${capacityRate === null ? "—" : fmt(capacityRate, 1) + "%"} <small>средняя по часам</small></strong><span>${bottlenecks.length} узких мест ≥ 95%* · пик ${resource.some((r) => r.rate !== null) ? fmt(Math.max(...resource.map((r) => r.rate ?? 0)), 1) + "%" : "—"}</span></button><button data-action="navigate" data-id="stocks"><span class="pulse-label">Запас на конец месяца · ${u}</span><strong>${fmt(m.stock, 1)} ${u}</strong><span>${delta(m.stock, base?.metrics.stock, u)} · не оценка нормы</span></button></section>
 ${noVolume ? `<div class="callout warn">${icon("help")}<div><strong>Нет объёмов в выбранной единице</strong><p>М³ и тонны не складываются. Переключите единицу или продуктовую группу. Финансы учитывают все единицы выбранной группы.</p></div></div>` : ""}
 <section class="management-focus panel"><div class="panel-head"><div><h2>${watch ? "! Требуют внимания" : "✓ Основные сигналы проверены"}</h2><p>От показателя — к причине — к решению</p></div>${badge("План, не факт", "blue")}</div><div class="focus-actions"><button data-action="navigate" data-id="shortage"><strong>01 · Сбалансировать спрос</strong><span>${m.uncovered === null ? "Посмотреть ограничения сети" : m.uncovered > 0 ? fmt(m.uncovered) + " " + u + " без покрытия" : "Дефицита в выбранном срезе нет"} →</span></button><button data-action="navigate" data-id="service"><strong>02 · Проверить обязательства</strong><span>${otif.total ? otif.atRisk + " из " + otif.total + " заказов под риском" : "Нет подтверждённых заказов в периоде"} →</span></button><button data-action="navigate" data-id="loads"><strong>03 · Разгрузить узкие места</strong><span>${bottlenecks.length} ресурсов требуют проверки →</span></button></div></section>
 <div class="analytics-grid">${chartPanel("volume-panel", "Выпуск, референс и отгрузки", "2027 · референс CSV — ориентир, не утверждённый бизнес-план", balance)}${chartPanel("finance-panel", "Экономика плана", "2027 · все единицы выбранной группы · переменные затраты и доставка учтены", finance)}</div>
 <div class="analytics-grid"><section class="panel capacity-overview"><div class="panel-head"><div><h2>Где ограничена мощность</h2><p>${month(ui.month)} · 6 наиболее загруженных ресурсов · все группы</p></div><button class="panel-link" data-action="navigate" data-id="loads">Все ресурсы →</button></div><div class="capacity-rank">${
   resource
     .slice(0, 6)
     .map(
       (l) =>
         `<button class="capacity-row" data-action="resource" data-id="${esc(l.plant)}"><span><strong>${esc(l.name)}</strong><small>${esc(l.plantName)} · ${fmt(l.used)} / ${fmt(l.available)} ч · ${l.available > 0 ? "резерв " + fmt(Math.max(0, l.available - l.used)) + " ч" : "нет доступных часов"}</small></span><span class="capacity-meter"><i style="width:${Math.min(100, l.rate ?? 0)}%"></i></span><span><b>${l.rate === null ? "—" : fmt(l.rate, 1) + "%"}</b><small>${esc(l.status)}</small></span></button>`,
     )
     .join("") || empty("Нет ресурсов", "В этом срезе нет ресурсных часов.")
 }</div><p class="panel-note">* Учебные пороги: наблюдение ≥ 85%, узкое место ≥ 95%. Это сигналы, не норматив компании. Средняя загрузка = Σ занятых / Σ доступных часов.</p></section>
 <section class="panel service-overview"><div class="panel-head"><div><h2>Клиентский сервис</h2><p>OTIF — вовремя и полностью · прогноз по целому заказу</p></div>${badge(serviceStatus, otif.rate === null ? "" : otif.rate >= SERVICE_TARGET ? "green" : "amber")}</div><div class="service-score"><strong>${otif.rate === null ? "—" : fmt(otif.rate, 1) + "%"}</strong><div>${otif.good} из ${otif.total} заказов<span>Цель ≥ ${SERVICE_TARGET}%* · отменённые, заявки и отгруженные исключены</span></div></div><p class="panel-note">Расчёт по датам отгрузки, не доставки клиенту. Период — месяц последнего исходного обещания. Заказ успешен, только если весь объём размещён и все партии прогнозируются не позже исходных сроков. При выборе завода оценивается весь связанный заказ, включая другие площадки.</p>${
   risks.length
     ? `<div class="service-risk-list">${risks
         .slice(0, 3)
         .map(
           (r) =>
             `<button data-action="open-order" data-id="${esc(r.order.id)}"><strong>${esc(r.order.id)} · ${esc(d.loc.find((l) => l.loc === r.order.customer)?.locdescr)}</strong><span>! ${r.missing ? "Нет прогноза" : r.incomplete ? "Объём не обеспечен" : date(r.due) + " → " + date(r.forecast)} →</span></button>`,
         )
         .join("")}</div>`
     : empty(
         otif.total ? "Все обязательства в срок" : "Пока нечего оценивать",
         otif.total
           ? "Прогноз сохраняет исходные обещания."
           : "Подтвердите заказы или загрузите живой демо-портфель ниже.",
       )
 }<button class="panel-link" data-action="navigate" data-id="service">Расчёт OTIF и все обязательства →</button></section></div>
 <section class="panel demo-launch"><div><span class="eyebrow">ЖИВОЙ ПРИМЕР · ЯВНОЕ ДЕЙСТВИЕ</span><h2>От месячного плана к риску заказа</h2><p>${demoLoaded ? "Демо-портфель загружен: заказы DEMO-* и учебный ремонт пресса видны в расписании." : "7 демо-заказов → реальные квоты → производственные партии → ремонт пресса → новый прогноз сервиса. Исходный Д‑104 остаётся отдельным контрольным кейсом."}</p></div><div>${ui.mode === "network" && w.scenario === "BASE" ? btn(demoLoaded ? "Портфель загружен" : "Загрузить демо-портфель", "demo-portfolio", "primary", demoLoaded || c.busy ? "disabled" : "") : ""}${btn("Контрольный Д‑104 →", "control-demo", "outline")}</div></section>
 <div class="dashboard-grid"><section class="panel map-panel"><div class="panel-head"><div><h2>География дивизиона</h2><p>Семь площадок · нажмите на комбинат для перехода к его плану</p></div>${badge(w.scenario === "TM_RESTART" ? "Перезапуск Тюмени" : "Тюмень на консервации")}</div>${networkMap(c)}<p class="panel-note">Координаты — loc.csv. Связи — демонстрационные. Мощности и источники с периодом — в разделе «Данные и источники».</p></section><section class="panel plants-panel"><div class="panel-head"><div><h2>Площадки и резерв</h2><p>${month(ui.month)} · ресурсы всех продуктовых групп</p></div></div><div class="plant-list">${d.loc
   .filter((l) => l.loc_type === "PLANT")
   .map((l) => {
     const loads = resourceLoads(d, p, { month: ui.month, plant: l.loc });
     const avg = percent(
       sum(loads, (r) => r.used),
       sum(loads, (r) => r.available),
     );
     const peak = Math.max(0, ...loads.map((r) => r.rate ?? 0));
     const idle = l.loc === "TM" && w.scenario !== "TM_RESTART";
     return `<button class="plant-row" data-action="plant" data-id="${esc(l.loc)}"><div class="plant-info"><strong>${esc(siteName(l.loc))}</strong><span>${idle ? "Консервация · 0 м³/год" : l.loc === "TM" ? "Перезапуск · 40 000 м³/год" : `Пик ресурса ${fmt(peak, 1)}% · ${peak >= 95 ? "узкое место" : "есть резерв"}`}</span></div><div class="plant-util"><strong>${avg === null ? "—" : fmt(avg, 1) + "%"}</strong><small>средняя</small></div>${icon("chevron", 14)}</button>`;
   })
   .join("")}</div></section></div>
 <details class="panel metric-method"><summary>Методика KPI, сравнения и термины</summary><div><p><b>Объёмы</b> — только выбранная единица (м³ или т). <b>Финансы</b> — все единицы выбранной группы. Отсутствие базы — прочерк, а не нулевой факт. Дельта сравнивает последний утверждённый снимок того же месяца; до первой публикации — предыдущий месяц. Рост объёма сам по себе не означает улучшение.</p><p><b>OTIF</b> (On Time In Full) — доля целых заказов вовремя и полностью; здесь только прогноз отгрузки, не фактический уровень сервиса и не своевременность доставки клиенту. * Цель 95% — демонстрационное допущение. Обещание и прогноз не подменяют друг друга.</p><p><b>IBP</b> — согласование продаж, выпуска и ресурсов. <b>aATP</b> — проверка доступности и квоты перед обещанием клиенту. <b>SKU</b> — точная товарная позиция. <b>BOM</b> — состав и нормы расхода материалов. Маржинальный доход не является чистой прибылью; постоянные расходы не учтены.</p></div></details>`;
}
