import { monthlySchedulingData, configuredData } from "../model/business-data";
import { concreteLineNorm, concreteLineCount } from "../model/line-calendar";
import { orderOTIF } from "../model/order-service";
import { processOrder } from "../model/processes";
import type { Context } from "./context";
import { esc, fmt, btn, th, date, badge, empty } from "./helpers";
import { addDays, sum } from "../model/types";
import { checkSchedule } from "../model/scheduler";
import { plantName, productName, unitName } from "./business-helpers";
export function ganttScreen(c: Context) {
  const { w, d, ui } = c,
    first = ui.month + "-01",
    last = new Date(Number(ui.month.slice(0, 4)), Number(ui.month.slice(5)), 0)
      .toISOString()
      .slice(0, 10),
    start =
      ui.ganttStart >= first && ui.ganttStart <= last ? ui.ganttStart : first,
    hour = ui.ganttHour || 0,
    startTime = start + "T" + String(hour).padStart(2, "0") + ":00",
    days = Math.min(
      ui.ganttDays || 31,
      Math.round(
        (Date.parse(last + "T00:00Z") - Date.parse(start + "T00:00Z")) /
          86400000,
      ) +
        1 -
        hour / 24,
    ),
    end = new Date(Date.parse(startTime + "Z") + days * 86400000)
      .toISOString()
      .slice(0, 16),
    calendarDays = Math.ceil(days + hour / 24),
    tickHours = days <= 1 ? 1 : days <= 3 ? 8 : 24,
    ticks = Math.ceil((days * 24) / tickHours),
    tickTime = (i: number) =>
      new Date(
        Date.parse(startTime + "Z") + i * tickHours * 3600000,
      ).toISOString(),
    selected = ui.ganttSelected || [],
    filters = ui.ganttPools || [];
  if (ui.plant === "ALL")
    return empty(
      "Выберите один комбинат",
      "Диаграмма Ганта строится только для одного комбината и одного месяца.",
    );
  const calendarData = monthlySchedulingData(
    configuredData(d, w.config),
    w,
    ui.month,
  );
  const campaigns = new Map((w.campaigns || []).map((a) => [a.id, a]));
  const directMatch = (o: (typeof w.operations)[number]) =>
    !!w.productionOrders?.some(
      (p) =>
        selected.includes(p.id) &&
        p.requirements.some((r) => r.operationId === o.id),
    ) ||
    selected.includes(o.order) ||
    selected.includes(o.planningId || "") ||
    !!campaigns
      .get(o.batch)
      ?.assignments?.some((a) => selected.includes(a.orderId));
  const highlighted = new Set(
    w.operations.filter(directMatch).map((o) => o.id),
  );
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const o of w.operations) {
      const predecessors = [o.predecessor, ...(o.dependencies || [])].filter(
        Boolean,
      );
      if (highlighted.has(o.id))
        for (const id of predecessors)
          if (!highlighted.has(id)) {
            highlighted.add(id);
            expanded = true;
          }
      if (
        predecessors.some((id) => highlighted.has(id)) &&
        !highlighted.has(o.id)
      ) {
        highlighted.add(o.id);
        expanded = true;
      }
    }
  }
  const matches = (o: (typeof w.operations)[number]) => highlighted.has(o.id);
  const inScope = w.operations.filter(
    (o) =>
      o.plant === ui.plant &&
      o.start.startsWith(ui.month) &&
      o.end.startsWith(ui.month) &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === campaigns.get(o.batch)?.item)
          ?.itemgroup === ui.group),
  );
  const visible = inScope.filter(
    (o) =>
      o.start < end &&
      o.end > startTime &&
      (!filters.length ||
        filters.includes(o.pool) ||
        (selected.length > 0 && matches(o))),
  );
  const resources = [
    ...new Set([
      ...visible.map((o) => o.res),
      ...calendarData.res
        .filter(
          (r) =>
            r.loc === ui.plant && (!filters.length || filters.includes(r.res)),
        )
        .flatMap((r) =>
          Array.from(
            { length: concreteLineCount(calendarData, r.res, w.config) },
            (_, i) =>
              concreteLineCount(calendarData, r.res, w.config) === 1
                ? r.res
                : r.res + "#" + (i + 1),
          ),
        ),
    ]),
  ]
    .sort(
      (a, b) =>
        processOrder(a) - processOrder(b) ||
        a.localeCompare(b, undefined, { numeric: true }),
    )
    .filter((res) => !(ui.ganttCollapsed || []).includes(res.split("#")[0]));
  const pools = [...new Set(inScope.map((o) => o.pool))].sort(
    (a, b) => processOrder(a) - processOrder(b) || a.localeCompare(b),
  );
  const pct = (dt: string) =>
    ((Date.parse(dt + (dt.length === 10 ? "T00:00Z" : "Z")) -
      Date.parse(startTime + "Z")) /
      (days * 86400000)) *
    100;
  const errors = [
    ...checkSchedule(w.operations, w.downs),
    ...(w.planningIssues || []),
  ];
  const lines = w.orders
    .filter(
      (o) =>
        o.status === "CONFIRMED" &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === o.item)?.itemgroup === ui.group) &&
        (!selected.length || selected.includes(o.id)),
    )
    .flatMap((o) =>
      o.lines
        .filter(
          (l) =>
            l.promised.startsWith(ui.month) &&
            (ui.plant === "ALL" || l.plant === ui.plant),
        )
        .map((l) => ({ o, l })),
    );
  const connections =
    (ui.ganttLinks || selected.length > 0) && selected.length
      ? visible
          .filter((o) => matches(o) && o.predecessor)
          .flatMap((o) =>
            [...new Set([o.predecessor, ...(o.dependencies || [])])]
              .filter(Boolean)
              .map((predecessor) => ({ ...o, predecessor })),
          )
          .map((o) => {
            const prev = visible.find((p) => p.id === o.predecessor);
            if (
              !prev ||
              !matches(prev) ||
              !resources.includes(prev.res) ||
              !resources.includes(o.res)
            )
              return "";
            const x1 = Math.max(0, Math.min(100, pct(prev.end))),
              x2 = Math.max(0, Math.min(100, pct(o.start))),
              y1 = resources.indexOf(prev.res) * 44 + 22,
              y2 = resources.indexOf(o.res) * 44 + 22;
            return `<path d="M${x1} ${y1}H${x1 + 0.4}V${y2}H${x2}"/>`;
          })
          .join("")
      : "";
  const windowUsed = sum(
    visible,
    (o) =>
      Math.max(
        0,
        Math.min(Date.parse(end + "Z"), Date.parse(o.end + "Z")) -
          Math.max(Date.parse(startTime + "Z"), Date.parse(o.start + "Z")),
      ) / 3600000,
  );
  const windowNorm = sum(resources, (res) =>
    sum(
      Array.from({ length: calendarDays }, (_, i) => addDays(start, i)),
      (dt) =>
        concreteLineNorm(
          calendarData,
          res,
          dt,
          w.scenario,
          w.config,
          w.downs,
          Date.parse(startTime + "Z"),
          Date.parse(end + "Z"),
        ),
    ),
  );
  return `<div class="action-row">${btn("← Планирование кампаний", "navigate", "outline", 'data-id="planning"')}</div><div class="gantt-toolbar"><div class="action-row">${btn(ui.ganttLinks ? "✓ Связи" : "Связи", "gantt-links", "outline")}${btn(ui.ganttCascade ? "✓ Каскад" : "Без каскада", "gantt-cascade", "outline")}${btn("Сбросить сдвиги", "gantt-reset", "outline")}${btn("Сброс фильтров", "gantt-clear", "subtle")}</div></div><div class="callout"><div><strong>${esc(plantName(c, ui.plant))} · ${ui.month} · один комбинат, один месяц</strong><p>Показаны только выбранный комбинат и месяц; переход за границы периода заблокирован. Партии делят единые часы и материалы. Входящие остатки — по IBP выбранного месяца, не факт выполнения предыдущих месяцев. Хранится одно месячное расписание. Каскад — зависимые операции маршрута, не автоматическое вытеснение чужих партий. Ручной сдвиг перестраивает связанную цепочку. Конфликты мощности и материалов сохраняются как предупреждения; такой вариант нельзя утвердить без решения конфликтов. Исходные обещания не меняются.</p></div>${badge(errors.length ? errors.length + " ошибок" : "✓ Без пересечений", errors.length ? "red" : "green")}</div><details class="panel gantt-filters"><summary>Переделы и выбор заказов · ${filters.length} ресурсов / ${selected.length} заказов</summary><h3>Ресурсные пулы</h3><div class="chip-list">${pools.map((pool) => `<button data-action="gantt-pool" data-id="${pool}" aria-pressed="${filters.includes(pool)}">${esc(plantName(c, d.res.find((r) => r.res === pool)?.loc || ""))} · ${esc(d.res.find((r) => r.res === pool)?.resdescr)}</button>`).join("")}</div><h3>Подсветить заказы (можно несколько)</h3><div class="chip-list order-chips">${[
    ...new Set(
      inScope.flatMap(
        (o) =>
          campaigns
            .get(o.batch)
            ?.assignments?.filter((a) => a.kind === "order")
            .map((a) => a.orderId) || [o.order],
      ),
    ),
  ]
    .filter((id) => !id.startsWith("ПРОГНОЗ") && !id.startsWith("ПК-"))
    .map(
      (id) =>
        `<button data-action="gantt-order" data-id="${id}" aria-pressed="${selected.includes(id)}">${esc(id)}</button>`,
    )
    .join(
      "",
    )}</div></details><div class="chip-list gantt-collapse">${pools.map((pool) => `<button data-action="gantt-collapse" data-id="${pool}" aria-pressed="${(ui.ganttCollapsed || []).includes(pool)}">${(ui.ganttCollapsed || []).includes(pool) ? "+" : "−"} ${esc(d.res.find((r) => r.res === pool)?.resdescr || pool)}</button>`).join("")}</div>${w.planningImpact?.month === ui.month ? `<div class="callout ${w.planningImpact.conflicts ? "warn" : ""}"><div><strong>Последний ручной сдвиг: ${w.planningImpact.hours > 0 ? "+" : ""}${w.planningImpact.hours} ч · ${w.planningImpact.operations} операций</strong><p>OTIF сети за месяц: ${w.planningImpact.beforeGood} → ${w.planningImpact.afterGood} из ${w.planningImpact.total} заказов (${w.planningImpact.total ? fmt((100 * w.planningImpact.afterGood) / w.planningImpact.total, 1) : "—"}%). Конфликтов мощности / материалов / переходов: ${w.planningImpact.conflicts}. ${w.planningImpact.conflicts ? "Вариант не является исполнимым; утверждение заблокировано." : "Дневные лимиты перевозок и складов перепроверены."}</p></div></div>` : ""}${
    errors.length
      ? `<details class="callout warn"><summary>Последствия ручного планирования · ${errors.length}</summary><ul>${errors
          .slice(0, 100)
          .map((e) => `<li>${esc(e)}</li>`)
          .join("")}</ul></details>`
      : ""
  }<div class="kpis scheduling-kpis"><div class="kpi"><div class="kpi-label">Размещено / не размещено</div><div class="kpi-value">${(w.campaigns || []).filter((x) => x.scheduled && x.plant === ui.plant).length} / ${(w.campaigns || []).filter((x) => !x.scheduled && x.plant === ui.plant).length}</div><p>Производственные партии месяца</p></div><div class="kpi"><div class="kpi-label">Загрузка линий в окне</div><div class="kpi-value">${fmt(windowNorm ? (100 * windowUsed) / windowNorm : 0, 1)}<small>%</small></div><p>${fmt(windowUsed, 1)} / ${fmt(windowNorm, 1)} календарных ч</p></div><div class="kpi"><div class="kpi-label">Переналадки / свободный фонд</div><div class="kpi-value">${fmt(
    sum(visible, (o) => o.transitionHours || 0),
    1,
  )} / ${fmt(Math.max(0, windowNorm - windowUsed), 1)}<small>ч</small></div><p>Свободный фонд не равен устранимым простоям</p></div><div class="kpi"><div class="kpi-label">OTIF / конфликты</div><div class="kpi-value">${lines.filter(({ o }) => orderOTIF(d, o).good).length} / ${errors.length}</div><p>Строки в срок / ошибки расписания</p></div></div><section class="panel gantt-panel"><div class="panel-head"><div><h2>Ресурсный график кампаний · конечные даты</h2><p>${visible.length} операций · ${resources.length} конкретных линий · ${date(start)} ${String(hour).padStart(2, "0")}:00 — ${date(end.slice(0, 10))} ${end.slice(11, 16)} · шаг ${tickHours === 8 ? "смена · 8 ч" : tickHours + " ч"}</p></div><span class="gantt-legend"><i class="square"></i> Заказы <i class="square mint"></i> Под прогноз · бледные — вне выбора</span></div><div class="date-window">${btn("←", "gantt-prev", "outline")}<label>Начало<input type="date" id="gantt-start" min="${first}" max="${last}" value="${start}"/></label><label>Час начала<select id="gantt-hour">${Array.from({ length: 24 }, (_, i) => `<option value="${i}" ${hour === i ? "selected" : ""}>${String(i).padStart(2, "0")}:00</option>`).join("")}</select></label><label>Конец периода<input type="date" id="gantt-end" min="${start}" max="${last}" value="${new Date(Date.parse(end + "Z") - 1).toISOString().slice(0, 10)}"/></label><label>Масштаб<select id="gantt-days">${ui.ganttDays && ![1 / 24, 1 / 3, 1, 3, 7, 14, 24, 31].includes(ui.ganttDays) ? `<option value="${ui.ganttDays}" selected>Диапазон · ${fmt(days * 24, 1)} ч</option>` : ""}${[1 / 24, 1 / 3, 1, 3, 7, 14, 24, 31].map((n) => `<option value="${n}" ${(ui.ganttDays || 31) === n ? "selected" : ""}>${n < 1 ? (n === 1 / 24 ? "1 час" : "1 смена · 8 ч") : n + " дней"}</option>`).join("")}</select></label>${btn("→", "gantt-next", "outline")}</div><p class="panel-note">Перетаскивайте пустую область графика для навигации; перетаскивание блока сдвигает кампанию.</p><div class="gantt-scroll" data-gantt-pan><div class="gantt-grid" style="min-width:${300 + ticks * 52}px"><div class="gantt-header"><div class="gantt-label">Комбинат / передел / линия</div><div class="gantt-timeline">${Array.from({ length: ticks }, (_, i) => `<button class="gantt-day" style="flex:0 0 ${(Math.min(tickHours, days * 24 - i * tickHours) / (days * 24)) * 100}%" data-action="workload-day" data-id="${tickTime(i).slice(0, 10)}"><strong>${tickHours === 24 ? tickTime(i).slice(8, 10) : tickTime(i).slice(11, 16)}</strong><small>${tickHours === 24 ? ["вс", "пн", "вт", "ср", "чт", "пт", "сб"][new Date(tickTime(i)).getUTCDay()] : tickTime(i).slice(5, 10) + (tickHours === 8 ? " · смена" : "")}</small></button>`).join("")}</div></div><div class="gantt-body">${resources
    .map((res) => {
      const pool = res.split("#")[0],
        r = d.res.find((r) => r.res === pool);
      return `<div class="gantt-row"><div class="gantt-label"><strong>${esc(r?.resdescr || res)}</strong><small>${esc(plantName(c, r?.loc || ""))} · линия ${res.split("#")[1] || "1"}</small></div><div class="gantt-track">${Array.from({ length: ticks }, (_, i) => `<i class="gantt-gridline" style="left:${((i * tickHours) / (days * 24)) * 100}%"></i>`).join("")}${w.downs
        .filter(
          (x) =>
            (x.res === res || x.res === pool) &&
            x.start < end &&
            x.end > startTime,
        )
        .map(
          (x) =>
            `<div class="down-block" style="left:${Math.max(0, pct(x.start))}%;width:${Math.min(100, pct(x.end)) - Math.max(0, pct(x.start))}%">${esc(x.reason)}</div>`,
        )
        .join("")}${visible
        .filter((o) => o.res === res)
        .map((o) => {
          const camp = campaigns.get(o.batch),
            left = Math.max(0, pct(o.start)),
            right = Math.min(100, pct(o.end));
          return `<button class="gantt-op ${camp?.kind === "forecast" ? "mint" : ""} ${selected.length && !matches(o) ? "dimmed" : ""} ${matches(o) ? "selected" : ""}" style="left:${left}%;width:${Math.max(0.2, right - left)}%" data-action="operation" data-id="${o.id}" data-drag-batch="${o.batch}" data-op-plant="${o.plant}" data-start="${o.start}" data-end="${o.end}" data-window-hours="${days * 24}" title="${esc(productName(c, o.item) + " · " + o.name + " · " + (o.campaignLabel || "Без кампаний") + " · " + o.order + " · " + o.start + " — " + o.end)}" aria-label="${esc(o.name + " · " + (o.campaignLabel || "Без кампаний") + " · " + o.order + " · " + o.start)}"><span>№${(w.campaignPrograms?.[ui.month]?.campaigns.find((c) => c.id === o.planningId)?.sequence ?? 0) + 1} · ${esc(productName(c, o.item))} · ${fmt(o.qty, 1)}</span></button>`;
        })
        .join("")}</div></div>`;
    })
    .join(
      "",
    )}${connections ? `<svg class="gantt-links" viewBox="0 0 100 ${Math.max(44, resources.length * 44)}" preserveAspectRatio="none" aria-hidden="true">${connections}</svg>` : ""}</div></div></div>${visible.length ? "" : empty("Нет операций в окне", "Измените период или снимите фильтры.")}</section><section class="panel"><div class="panel-head"><div><h2>Заказ → кампании → готовность → прогноз</h2><p>Прогноз отгрузки учитывает готовность и дневные лимиты логистики, не означает фактическую доставку.</p></div></div><div class="table-wrap portfolio-table"><table>${th(["Заказ / покупатель", "Продукция / площадка", "Объём", "Исходное обещание", "Готовность", "Отгрузка", "Требуемая поставка", "Прогноз поставки / OTIF", "Причина"])}<tbody>${lines.map(({ o, l }) => `<tr><td><button class="text-btn" data-action="open-order" data-id="${o.id}">${esc(o.id)}</button><small>${esc(d.loc.find((r) => r.loc === o.customer)?.locdescr)}</small></td><td>${esc(productName(c, o.item))}<small>${esc(plantName(c, l.plant))}</small></td><td>${fmt(l.qty, 1)} ${unitName(d.item.find((i) => i.item === o.item)?.baseuom || "M3")}</td><td>${date(l.baselineShip || l.promised)}</td><td>${date(l.ready)}</td><td>${l.forecast ? date(l.forecast) : badge("! Не размещено", "amber")}</td><td>${date(o.requested)}</td><td>${date(l.delivery || "")} ${orderOTIF(d, o).good ? badge("✓ OTIF", "green") : badge("! Вне OTIF", "red")}</td><td>${esc(l.cause) || "—"}</td></tr>`).join("")}</tbody></table></div></section><details class="panel daily-load"><summary>Суточная загрузка конкретных линий · часы</summary><p class="panel-note">Каждая ячейка: занято в выбранном срезе / календарная норма линии; Δ = занято − норма. Норма учитывает настройки мощности, простои и границы окна. Минус — свободный фонд, плюс — превышение.</p><div class="table-wrap"><table>${th(["Ресурс", ...Array.from({ length: calendarDays }, (_, i) => addDays(start, i).slice(5))])}<tbody>${resources
    .map(
      (res) =>
        `<tr><th>${esc(d.res.find((r) => r.res === res.split("#")[0])?.resdescr)} · ${res.split("#")[1] || 1}</th>${Array.from(
          { length: calendarDays },
          (_, i) => {
            const dt = addDays(start, i),
              a = Math.max(
                Date.parse(dt + "T00:00Z"),
                Date.parse(startTime + "Z"),
              ),
              b = Math.min(
                Date.parse(dt + "T00:00Z") + 86400000,
                Date.parse(end + "Z"),
              ),
              hours = sum(
                visible.filter((o) => o.res === res),
                (o) =>
                  Math.max(
                    0,
                    Math.min(b, Date.parse(o.end + "Z")) -
                      Math.max(a, Date.parse(o.start + "Z")),
                  ) / 3600000,
              );
            const norm = concreteLineNorm(
                calendarData,
                res,
                dt,
                w.scenario,
                w.config,
                w.downs,
                a,
                b,
              ),
              delta = hours - norm;
            return `<td><button class="heat-cell ${delta > 0.01 ? "high" : hours ? "normal" : ""}" data-action="workload-day" data-id="${dt}">${fmt(hours, 1)} / ${fmt(norm, 1)}<small>Δ ${delta >= 0 ? "+" : ""}${fmt(delta, 1)} ч</small></button></td>`;
          },
        ).join("")}</tr>`,
    )
    .join("")}</tbody></table></div></details>`;
}
