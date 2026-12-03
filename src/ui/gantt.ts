import type { Context } from "./context";
import { fmt, esc, icon, badge, btn, th, empty, date } from "./helpers";
import { addDays, diffDays, num, sum } from "../model/types";
import { checkSchedule } from "../model/scheduler";
import { risk } from "../model/orders";
export function ganttScreen(c: Context) {
  const { ui, w, d } = c;
  const start = ui.ganttStart,
    end = addDays(start, 14);
  const operations = w.operations.filter(
    (o) =>
      (ui.plant === "ALL" || o.plant === ui.plant) &&
      (!ui.ganttOnly || o.order === ui.orderId),
  );
  const visible = operations.filter(
    (o) => o.start.slice(0, 10) < end && o.end.slice(0, 10) >= start,
  );
  const pools = d.res.filter(
    (r) =>
      (ui.plant === "ALL"
        ? ["KS", "MN"].includes(r.loc)
        : r.loc === ui.plant) &&
      ["LAY", "PRESS", "TRIM", "SAND", "SORT", "LAM", "PACK"].includes(
        r.res.split("_").slice(1).join("_"),
      ),
  );
  const resources = [
    ...new Set([
      ...visible.map((o) => o.res),
      ...pools
        .filter((r) => !visible.some((o) => o.pool === r.res))
        .map((r) => r.res),
    ]),
  ].sort((a, b) => {
    const ai = [
        "LAY",
        "PRESS",
        "ALT_PRESS",
        "TRIM",
        "SAND",
        "SORT",
        "LAM",
        "PACK",
      ].indexOf(a.split("_").slice(1).join("_")),
      bi = [
        "LAY",
        "PRESS",
        "ALT_PRESS",
        "TRIM",
        "SAND",
        "SORT",
        "LAM",
        "PACK",
      ].indexOf(b.split("_").slice(1).join("_"));
    return a.slice(0, 2).localeCompare(b.slice(0, 2)) || ai - bi;
  });
  const allDowns = [
    ...w.downs,
    ...(w.scenario === "LAM_OUTAGE"
      ? d.calendar_exceptions
          .filter((e) => e.scenario === w.scenario)
          .map((e) => ({
            id: "SC",
            plant: e.loc,
            res: e.res,
            start: e.date + "T00:00",
            end: addDays(e.date, 1) + "T00:00",
            reason: e.reason,
          }))
      : []),
  ];
  const pct = (s: string) =>
    ((Date.parse(s + (s.length === 10 ? "T00:00Z" : "Z")) -
      Date.parse(start + "T00:00Z")) /
      (14 * 86400000)) *
    100;
  const errors = checkSchedule(w.operations, w.downs);
  const onlyOrder = w.orders.find((o) => o.id === ui.orderId);
  const outOfHorizon = operations.filter(
    (o) => o.end.slice(0, 10) >= end,
  ).length;
  return `<div class="gantt-toolbar"><div class="segmented"><button data-action="gantt-all" class="${!ui.ganttOnly ? "active" : ""}">Все партии</button><button data-action="gantt-order" class="${ui.ganttOnly ? "active" : ""}">${esc(ui.orderId || "D-104")}</button></div><div class="date-window">${btn("←", "gantt-prev", "icon-btn")}<label>${icon("calendar", 16)}<input type="date" id="gantt-start" value="${start}"/></label><span>— ${date(addDays(end, -1))} 2027</span>${btn("→", "gantt-next", "icon-btn")}</div><div class="gantt-legend"><span><i class="square"></i>Кострома</span><span><i class="square mint"></i>Мантурово</span><span><i class="square outage"></i>Простой</span><span>Пунктирная рамка — риск срока</span></div></div>
 <div class="callout"><span class="decision-icon green">${icon("gantt")}</span><div><strong>Конкретные линии, свободные окна, материальное обеспечение</strong><p>${ui.mode === "control" ? "Контрольные скорости и окна ТЗ §6. Один час переналадки ламинирования включён в слот." : "Сетевой календарь CSV. Пулы раскрываются в параллельные линии #1…#N; новый выпуск размещается по BOM."}</p></div>${badge(errors.length ? errors.length + " ошибок" : "Без пересечений", errors.length ? "red" : "green")}</div>
 <section class="panel gantt-panel"><div class="panel-head"><div><h2>Производственный календарь</h2><p>${visible.length} операций в окне · ${operations.length} в выбранном портфеле · время площадки</p></div>${btn(icon("alert", 16) + " Добавить простой", "downtime", "outline")}</div><div class="gantt-scroll"><div class="gantt-grid"><div class="gantt-header"><div class="gantt-label">Ресурс / линия</div><div class="gantt-timeline">${Array.from(
   { length: 14 },
   (_, i) => {
     const dt = addDays(start, i),
       weekend = [0, 6].includes(new Date(dt + "T00:00Z").getUTCDay());
     return `<div class="gantt-day ${weekend ? "weekend" : ""}"><strong>${dt.slice(8)}</strong><small>${["вс", "пн", "вт", "ср", "чт", "пт", "сб"][new Date(dt + "T00:00Z").getUTCDay()]}</small></div>`;
   },
 ).join("")}</div></div>${resources
   .map((res) => {
     const pool = res.split("#")[0],
       r = d.res.find((r) => r.res === pool);
     return `<div class="gantt-row"><div class="gantt-label"><strong>${esc(r?.resdescr || res)}</strong><small>${esc(res)} · ${esc(d.loc.find((l) => l.loc === (r?.loc || res.slice(0, 2)))?.locdescr.replace("Свеза ", ""))}</small></div><div class="gantt-track">${Array.from({ length: 14 }, (_, i) => `<i class="gantt-gridline" style="left:${(i / 14) * 100}%"></i>`).join("")}${allDowns
       .filter(
         (x) =>
           (x.res === res || x.res === pool) && x.start < end && x.end > start,
       )
       .map((x) => {
         const l = Math.max(0, pct(x.start)),
           right = Math.min(100, pct(x.end));
         return `<div class="down-block" style="left:${l}%;width:${right - l}%" title="${esc(x.reason)}">Простой</div>`;
       })
       .join("")}${visible
       .filter((o) => o.res === res)
       .map(
         (o) =>
           `<button class="gantt-op ${o.plant === "MN" ? "mint" : ""} ${w.orders.find((order) => order.id === o.order)?.lines.some((l) => l.batch === o.batch && (!l.forecast || l.forecast > (l.baselineShip || l.promised))) ? "delayed" : ""}" style="left:${Math.max(0, pct(o.start))}%;width:${Math.min(100 - pct(o.start), Math.max(0.7, pct(o.end) - pct(o.start)))}%" data-action="operation" data-id="${o.id}" aria-label="${esc(o.order + " · " + o.name + " · " + o.start + " — " + o.end)}" title="${esc(o.order + " · " + o.name + " · " + o.start + " — " + o.end)}"><span>${esc(o.order)} · ${fmt(o.qty)}</span></button>`,
       )
       .join("")}</div></div>`;
   })
   .join(
     "",
   )}<div class="gantt-row shipping-row"><div class="gantt-label"><strong>Отгрузки с площадки</strong><small>Готовность + 1 календарный день</small></div><div class="gantt-track">${w.orders.flatMap((o) => o.lines.filter((l) => (ui.plant === "ALL" || l.plant === ui.plant) && (!ui.ganttOnly || o.id === ui.orderId) && l.forecast >= start && l.forecast < end).map((l) => `<button class="ship-marker" style="left:${pct(l.forecast)}%" data-action="open-order" data-id="${o.id}" title="${esc(o.id)} · ${date(l.forecast)}">◆ <span>${fmt(l.qty)} ${d.item.find((i) => i.item === o.item)?.baseuom === "T" ? "т" : "м³"}</span></button>`)).join("")}</div></div></div></div>${visible.length ? "" : empty("В выбранном окне нет операций", "Подтвердите заказ или измените период / фильтры. Предварительная проверка не создаёт постоянных партий.")}</section>
 ${outOfHorizon ? `<div class="callout warn">${icon("clock")}<div><strong>${outOfHorizon} операций за пределами окна</strong><p>Горизонт экрана — 14 дней. Можно перейти к последней операции заказа.</p></div>${btn("Показать дальние даты", "gantt-latest")}</div>` : ""}
 <div class="bottom-grid"><section class="panel"><div class="panel-head"><div><h2>Прогноз выполнения заказов</h2><p>Обязательство не перезаписывается при пересчёте</p></div></div><table>${th(["Заказ / площадка", "Обещано", "Прогноз", "Риск", ""])}<tbody>${w.orders
   .filter((o) => o.status === "CONFIRMED")
   .flatMap((o) =>
     o.lines.map(
       (l) =>
         `<tr><td><strong>${esc(o.id)}</strong><small>${l.plant} · ${fmt(l.qty)} м³</small></td><td>${date(l.promised)}</td><td>${date(l.forecast)}</td><td>${!l.forecast ? badge("Не размещено", "red") : l.forecast > l.promised ? badge("+" + diffDays(l.forecast, l.promised) + " дня", "amber") : badge("В срок", "green")}</td><td><button class="text-btn" data-action="open-order" data-id="${o.id}">Заказ ${icon("arrow", 14)}</button></td></tr>`,
     ),
   )
   .join(
     "",
   )}</tbody></table></section><section class="panel"><div class="panel-head"><div><h2>Проверка устойчивости</h2><p>Воспроизводимые действия демонстратора</p></div></div><div class="scenario-actions">${btn("Остановка 18–19 апреля", "preset-outage", "outline")}${btn("Длинный простой → май", "preset-may", "outline")}<p>Сначала подтвердите Д‑104. При простое прогноз вернётся в заказ, межмесячный сдвиг — в отклонения IBP.</p><button class="text-btn" data-action="navigate" data-id="versions">Отклонения месячного плана ${icon("arrow", 15)}</button></div></section></div>
 <details class="panel daily-load"><summary>Суточная загрузка конкретных линий · часы</summary><div class="table-wrap"><table>${th(["Линия", ...Array.from({ length: 14 }, (_, i) => addDays(start, i).slice(5))])}<tbody>${resources
   .filter((res) => visible.some((o) => o.res === res))
   .map(
     (res) =>
       `<tr><td>${esc(res)}</td>${Array.from({ length: 14 }, (_, i) => {
         const day = addDays(start, i),
           a = Date.parse(day + "T00:00Z"),
           b = a + 86400000;
         const hours = sum(
           visible.filter((o) => o.res === res),
           (o) =>
             Math.max(
               0,
               Math.min(b, Date.parse(o.end + "Z")) -
                 Math.max(a, Date.parse(o.start + "Z")),
             ) / 3600000,
         );
         return `<td class="${hours ? "positive" : ""}">${hours ? fmt(hours, 1) : "—"}</td>`;
       }).join("")}</tr>`,
   )
   .join("")}</tbody></table></div></details>`;
}
