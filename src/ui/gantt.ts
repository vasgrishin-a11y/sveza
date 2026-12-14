import {
  orderOperationSelection,
  orderOperationScopes,
} from "../model/order-gantt";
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
  const highlighted = orderOperationSelection(w, selected);
  const scopes = orderOperationScopes(w, selected);
  const matches = (o: (typeof w.operations)[number]) => highlighted.has(o.id);
  const inScope = w.operations.filter(
    (o) =>
      o.plant === ui.plant &&
      o.start <
        new Date(Date.parse(last + "T00:00Z") + 86400000)
          .toISOString()
          .slice(0, 16) &&
      o.end > first + "T00:00" &&
      ((selected.length > 0 && matches(o)) ||
        ui.group === "ALL" ||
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
        o.status !== "CANCELLED" &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === o.item)?.itemgroup === ui.group),
    )
    .flatMap((o) =>
      o.lines
        .filter(
          (l) =>
            (selected.includes(o.id) || l.promised.startsWith(ui.month)) &&
            (selected.includes(o.id) ||
              ui.plant === "ALL" ||
              l.plant === ui.plant),
        )
        .map((l) => ({ o, l })),
    );
  const connections =
    (ui.ganttLinks || selected.length > 0) && selected.length
      ? visible
          .filter((o) => matches(o))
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
  return `${w.planningImpact?.month === ui.month ? `<div class="callout ${w.planningImpact.conflicts ? "warn" : ""}"><div><strong>Последний ручной сдвиг: ${w.planningImpact.hours > 0 ? "+" : ""}${w.planningImpact.hours} ч · ${w.planningImpact.operations} операций</strong><p>OTIF сети за месяц: ${w.planningImpact.beforeGood} → ${w.planningImpact.afterGood} из ${w.planningImpact.total} заказов (${w.planningImpact.total ? fmt((100 * w.planningImpact.afterGood) / w.planningImpact.total, 1) : "—"}%). Конфликтов мощности / материалов / переходов: ${w.planningImpact.conflicts}. ${w.planningImpact.conflicts ? "Вариант не является исполнимым; утверждение заблокировано." : "Дневные лимиты перевозок и складов перепроверены."}</p></div></div>` : ""}<div class="kpis scheduling-kpis"><div class="kpi"><div class="kpi-label">Размещено / не размещено</div><div class="kpi-value">${(w.campaigns || []).filter((x) => x.scheduled && x.plant === ui.plant).length} / ${(w.campaigns || []).filter((x) => !x.scheduled && x.plant === ui.plant).length}</div><p>Производственные партии месяца</p></div><div class="kpi"><div class="kpi-label">Загрузка линий в окне</div><div class="kpi-value">${fmt(windowNorm ? (100 * windowUsed) / windowNorm : 0, 1)}<small>%</small></div><p>${fmt(windowUsed, 1)} / ${fmt(windowNorm, 1)} календарных ч</p></div><div class="kpi"><div class="kpi-label">Переналадки / свободный фонд</div><div class="kpi-value">${fmt(
    sum(visible, (o) => o.transitionHours || 0),
    1,
  )} / ${fmt(Math.max(0, windowNorm - windowUsed), 1)}<small>ч</small></div><p>Свободный фонд не равен устранимым простоям</p></div><div class="kpi"><div class="kpi-label">OTIF / конфликты</div><div class="kpi-value">${lines.filter(({ o }) => orderOTIF(d, o).good).length} / ${errors.length}</div><p>Строки в срок / ошибки расписания</p>${
    errors.length
      ? `<details class="gantt-conflicts"><summary>⚠ Конфликты · ${errors.length}</summary><ul>${errors
          .slice(0, 100)
          .map((e) => `<li>${esc(e)}</li>`)
          .join("")}</ul></details>`
      : ""
  }</div></div><section class="panel gantt-panel"><div class="panel-head"><div><h2>Ресурсный график кампаний · конечные даты</h2><p>${visible.length} операций · ${resources.length} конкретных линий · ${date(start)} ${String(hour).padStart(2, "0")}:00 — ${date(end.slice(0, 10))} ${end.slice(11, 16)} · шаг ${tickHours === 8 ? "смена · 8 ч" : tickHours + " ч"}</p></div><span class="gantt-legend"><i class="square"></i> Заказы <i class="square mint"></i> Под прогноз · серые — вне выбранной цепочки</span></div><div class="gantt-toolbar"><div class="action-row">${btn(ui.ganttLinks ? "✓ Связи" : "Связи", "gantt-links", "outline")}${btn(ui.ganttCascade ? "✓ Каскад" : "Без каскада", "gantt-cascade", "outline")}${w.approvedCampaignCalendar ? btn("+ Создать кампанию", "campaign-create", "outline") : ""}${btn("Сбросить сдвиги", "gantt-reset", "outline")}${btn("Сброс фильтров", "gantt-clear", "subtle")}</div><details class="gantt-filters"><summary>Фильтры · ${filters.length} ресурсов / ${selected.length} заказов</summary><h3>Ресурсные пулы</h3><div class="chip-list">${pools.map((pool) => `<button data-action="gantt-pool" data-id="${pool}" aria-pressed="${filters.includes(pool)}">${esc(plantName(c, d.res.find((r) => r.res === pool)?.loc || ""))} · ${esc(d.res.find((r) => r.res === pool)?.resdescr)}</button>`).join("")}</div><h3>Подсветить заказы (можно несколько)</h3><div class="chip-list order-chips">${[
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
    )}</div></details></div><div class="date-window">${btn("←", "gantt-prev", "outline")}<label>Начало<input type="date" id="gantt-start" min="${first}" max="${last}" value="${start}"/></label><label>Час начала<select id="gantt-hour">${Array.from({ length: 24 }, (_, i) => `<option value="${i}" ${hour === i ? "selected" : ""}>${String(i).padStart(2, "0")}:00</option>`).join("")}</select></label><label>Конец периода<input type="date" id="gantt-end" min="${start}" max="${last}" value="${new Date(Date.parse(end + "Z") - 1).toISOString().slice(0, 10)}"/></label><label>Масштаб<select id="gantt-days">${ui.ganttDays && ![1 / 24, 1 / 3, 1, 3, 7, 14, 24, 31].includes(ui.ganttDays) ? `<option value="${ui.ganttDays}" selected>Диапазон · ${fmt(days * 24, 1)} ч</option>` : ""}${[1 / 24, 1 / 3, 1, 3, 7, 14, 24, 31].map((n) => `<option value="${n}" ${(ui.ganttDays || 31) === n ? "selected" : ""}>${n < 1 ? (n === 1 / 24 ? "1 час" : "1 смена · 8 ч") : n + " дней"}</option>`).join("")}</select></label>${btn("→", "gantt-next", "outline")}</div><p class="panel-note">Перетаскивайте пустую область графика для навигации; перетаскивание блока сдвигает кампанию.</p>${scopes.length ? `<div class="chain-scope-nav" aria-label="Части цепочки выбранного заказа"><span>Вся цепочка · ${highlighted.size} операций:</span>${scopes.map((s) => btn(`${plantName(c, s.plant)} · ${s.month} · ${s.count} оп.`, "gantt-chain-scope", "outline", `data-id="${esc(s.plant + "|" + s.month)}" aria-pressed="${s.plant === ui.plant && s.month === ui.month}"`)).join("")}</div>` : ""}${selected.length && !inScope.some(matches) ? `<p class="callout">${scopes.length ? "Операции цепочки находятся на другой площадке или в другом месяце. Выберите часть цепочки выше." : "У выбранного заказа нет размещённых производственных операций: обеспечение запасом либо неразмещённый выпуск. Источник обеспечения и причина — в таблице готовности."}</p>` : ""}<div class="gantt-scroll" data-gantt-pan><div class="gantt-grid" style="min-width:${300 + ticks * 52}px"><div class="gantt-header"><div class="gantt-label">Комбинат / передел / линия</div><div class="gantt-timeline">${Array.from({ length: ticks }, (_, i) => `<button class="gantt-day" style="flex:0 0 ${(Math.min(tickHours, days * 24 - i * tickHours) / (days * 24)) * 100}%" data-action="workload-day" data-id="${tickTime(i).slice(0, 10)}"><strong>${tickHours === 24 ? tickTime(i).slice(8, 10) : tickTime(i).slice(11, 16)}</strong><small>${tickHours === 24 ? ["вс", "пн", "вт", "ср", "чт", "пт", "сб"][new Date(tickTime(i)).getUTCDay()] : tickTime(i).slice(5, 10) + (tickHours === 8 ? " · смена" : "")}</small></button>`).join("")}</div></div><div class="gantt-body">${resources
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
            assignedOrders = [
              ...new Set(
                (camp?.assignments || [])
                  .filter((a) => a.kind === "order" && a.orderId)
                  .map((a) => a.orderId),
              ),
            ],
            orderLabel = [
              o.order,
              ...assignedOrders.filter((id) => id !== o.order),
            ].join(" · "),
            left = Math.max(0, pct(o.start)),
            right = Math.min(100, pct(o.end));
          const durationHours =
            (Date.parse(o.end + "Z") - Date.parse(o.start + "Z")) / 3600000;
          const setupEnd = new Date(
            Date.parse(o.start + "Z") + (o.setup || 0) * 3600000,
          )
            .toISOString()
            .slice(0, 16);
          const setupWidth =
            (Math.max(0, Math.min(right, pct(setupEnd)) - left) /
              (right - left || 1)) *
            100;
          return `<button class="gantt-op ${camp?.kind === "forecast" ? "mint" : ""} ${selected.length && !matches(o) ? "dimmed" : ""} ${matches(o) ? "selected" : ""}" style="left:${left}%;width:${Math.max(0.2, right - left)}%" data-action="operation" data-id="${o.id}" data-drag-batch="${o.batch}" data-op-plant="${o.plant}" data-start="${o.start}" data-end="${o.end}" data-window-hours="${days * 24}" title="${esc(productName(c, o.item) + " · " + o.name + " · " + (o.campaignLabel || "Без кампаний") + " · " + orderLabel + " · переход " + fmt(o.setup || 0, 2) + " ч · " + o.start + " — " + o.end)}" aria-label="${esc(o.name + " · " + (o.campaignLabel || "Без кампаний") + " · " + orderLabel + " · переход " + fmt(o.setup || 0, 2) + " ч · " + o.start)}">${o.setup > 0 ? `<i class="gantt-setup" style="width:${setupWidth}%" title="Пуск / переналадка / обслуживание: ${fmt(o.setup, 2)} ч из ${fmt(durationHours, 2)} ч"></i>` : ""}<span>№${(w.campaignPrograms?.[ui.month]?.campaigns.find((c) => c.id === o.planningId)?.sequence ?? 0) + 1} · ${esc(productName(c, o.item))} · ${fmt(o.qty, 1)}</span></button>`;
        })
        .join("")}</div></div>`;
    })
    .join(
      "",
    )}${connections ? `<svg class="gantt-links" viewBox="0 0 100 ${Math.max(44, resources.length * 44)}" preserveAspectRatio="none" aria-hidden="true">${connections}</svg>` : ""}</div></div></div>${visible.length ? "" : empty("Нет операций в окне", "Измените период или снимите фильтры.")}</section><section class="panel"><div class="panel-head"><div><h2>Заказ → кампании → готовность → прогноз</h2><p>Выберите строку или флажок — цепочка заказа и все её связи подсветятся в Ганте, остальные операции станут серыми. Номер заказа открывает карточку. Прогноз — не фактическая доставка.</p></div></div><div class="table-wrap portfolio-table"><table data-no-selection class="gantt-order-table">${th(["Заказ / покупатель", "Продукция / площадка", "Объём", "Исходное обещание", "Готовность", "Отгрузка", "Запрошенная дата клиента", "Прогноз поставки / OTIF", "Причина"])}<tbody>${lines.map(({ o, l }) => `<tr data-gantt-order-row="${esc(o.id)}" data-action="gantt-table-order" data-id="${esc(o.id)}" class="${selected.includes(o.id) ? "gantt-order-selected" : ""}" tabindex="0" aria-label="Подсветить цепочку заказа ${esc(o.id)}"><td><input type="checkbox" data-gantt-order-check="${esc(o.id)}" aria-label="Подсветить заказ ${esc(o.id)}" ${selected.includes(o.id) ? "checked" : ""}/><button class="text-btn" data-action="open-order" aria-label="Открыть заказ ${esc(o.id)}" title="Открыть заказ" data-id="${o.id}">${esc(o.id)}</button><small>${esc(d.loc.find((r) => r.loc === o.customer)?.locdescr)}</small></td><td>${esc(productName(c, o.item))}<small>${esc(plantName(c, l.plant))}</small></td><td>${fmt(l.qty, 1)} ${unitName(d.item.find((i) => i.item === o.item)?.baseuom || "M3")}</td><td>${date(l.baselineShip || l.promised)}</td><td>${date(l.ready)}</td><td>${l.forecast ? date(l.forecast) : badge("! Не размещено", "amber")}</td><td>${date(o.requested)}</td><td>${date(l.delivery || "")} ${orderOTIF(d, o).good ? badge("✓ OTIF", "green") : badge("! Вне OTIF", "red")}</td><td>${esc(l.cause) || "—"}</td></tr>`).join("")}</tbody></table></div></section><details class="panel daily-load"><summary>Суточная загрузка конкретных линий · часы</summary><p class="panel-note">Каждая ячейка: занято в выбранном срезе / календарная норма линии; Δ = занято − норма. Норма учитывает настройки мощности, простои и границы окна. Минус — свободный фонд, плюс — превышение.</p><div class="table-wrap"><table>${th(["Ресурс", ...Array.from({ length: calendarDays }, (_, i) => addDays(start, i).slice(5))])}<tbody>${resources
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
