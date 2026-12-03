import type { Context } from "./context";
import { fmt, esc, icon, badge, btn, month, empty } from "./helpers";
import { networkMap } from "./map";
import { sum, num } from "../model/types";
import { risk } from "../model/orders";
export function overview(c: Context) {
  const { w, d, ui } = c,
    p = w.plan;
  if (!p)
    return empty(
      "Расчёт сети",
      "Загружаем входные данные и строим месячные балансы…",
    );
  const selected = p.rows.filter(
    (r) =>
      r.month === ui.month &&
      (ui.plant === "ALL" || r.plant === ui.plant) &&
      (ui.group === "ALL" || r.group === ui.group),
  );
  const demand = p.demand.filter(
    (r) =>
      r.month === ui.month &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === r.item)?.itemgroup === ui.group),
  );
  const m3 = sum(
      selected.filter((r) => r.unit === "M3"),
      (r) => r.production,
    ),
    tons = sum(
      selected.filter((r) => r.unit === "T"),
      (r) => r.production,
    );
  const requested = sum(
      demand.filter((r) => r.unit === "M3"),
      (r) => r.requested,
    ),
    covered = sum(
      demand.filter((r) => r.unit === "M3"),
      (r) =>
        ui.plant === "ALL"
          ? r.covered
          : sum(
              r.allocations.filter((a) => a.plant === ui.plant),
              (a) => a.qty,
            ),
    );
  const percent = requested ? Math.min(100, (covered / requested) * 100) : 100;
  const uncovered = Math.max(0, requested - covered);
  const margin = sum(
    p.allocations.filter(
      (a) =>
        a.month === ui.month &&
        (ui.plant === "ALL" || a.plant === ui.plant) &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === a.item)?.itemgroup === ui.group),
    ),
    (a) => a.margin,
  );
  const months = Array.from(
    { length: 12 },
    (_, i) => `2027-${String(i + 1).padStart(2, "0")}`,
  );
  const series = months.map((m) => {
    const r = p.rows.filter(
      (r) =>
        r.month === m &&
        r.unit === "M3" &&
        (ui.plant === "ALL" || r.plant === ui.plant) &&
        (ui.group === "ALL" || r.group === ui.group),
    );
    return {
      month: m,
      production: sum(r, (r) => r.production),
      ship: sum(r, (r) => r.shipments),
    };
  });
  const max = Math.max(...series.flatMap((r) => [r.production, r.ship]), 1);
  const risks = risk(w);
  return `<div class="kpis"><button class="kpi" data-action="navigate" data-id="plan"><div class="kpi-label">План выпуска <span class="icon-circle">${icon("factory", 17)}</span></div><div class="kpi-value">${fmt(m3)} <small>м³</small></div><div class="kpi-foot"><span class="positive">12 месяцев · 2027</span><span>${tons ? "+ " + fmt(tons) + " т биопродуктов" : "Выбранный ассортимент"}</span></div></button><button class="kpi" data-action="navigate" data-id="shortage"><div class="kpi-label">Покрытие спроса <span class="icon-circle">${icon("check", 17)}</span></div><div class="kpi-value">${fmt(percent, 1)}<small>%</small></div><div class="mini-progress"><i style="width:${percent}%"></i></div><div class="kpi-foot"><span>${fmt(uncovered, 1)} м³ не покрыто</span>${icon("arrow", 15)}</div></button><button class="kpi" data-action="navigate" data-id="stocks"><div class="kpi-label">Конечный запас <span class="icon-circle">${icon("box", 17)}</span></div><div class="kpi-value">${fmt(
    sum(
      selected.filter((r) => r.unit === "M3"),
      (r) => r.closing,
    ),
  )} <small>м³</small></div><div class="kpi-foot"><span>Баланс по SKU и площадке</span>${icon("arrow", 15)}</div></button><button class="kpi" data-action="navigate" data-id="compare"><div class="kpi-label">Маржинальный доход <span class="icon-circle">₽</span></div><div class="kpi-value">${fmt(margin / 1e6, 1)} <small>млн ₽</small></div><div class="kpi-foot"><span>После переменных затрат и доставки</span></div></button></div>
 <div class="dashboard-grid"><section class="panel map-panel"><div class="panel-head"><div><h2>География дивизиона</h2><p>Семь комбинатов. Единый план.</p></div>${badge(w.scenario === "TM_RESTART" ? "7 площадок доступны" : "6 площадок доступны", "green")}</div>${networkMap(c)}<div class="map-note">${icon("help", 14)} Нажмите на площадку для просмотра её плана. Связи отгрузки — демонстрационные.</div></section>
 <section class="panel plants-panel"><div class="panel-head"><div><h2>Производственные площадки</h2><p>Загрузка переделов · ${month(ui.month)}</p></div>${icon("factory", 19)}</div><div class="plant-list">${d.loc
   .filter((l) => l.loc_type === "PLANT")
   .map((l) => {
     const ls = p.loads.filter(
       (r) => r.month === ui.month && r.plant === l.loc,
     );
     const load = Math.max(
       ...ls
         .filter((r) => r.available)
         .map((r) => (r.used / r.available) * 100),
       0,
     );
     const idle = l.loc === "TM" && w.scenario !== "TM_RESTART";
     return `<button class="plant-row" data-action="plant" data-id="${l.loc}"><div class="plant-code ${idle ? "idle" : ""}">${l.loc}</div><div class="plant-info"><strong>${esc(l.locdescr.replace("Свеза ", ""))}</strong><span>${idle ? "Консервация · 0 м³/год" : l.loc === "TM" ? "Перезапуск · 40 000 м³/год" : "Доступна в модели"}</span></div><div class="plant-util"><strong>${idle ? "—" : fmt(load) + "%"}</strong><div class="mini-progress"><i class="${load > 95 ? "amber" : ""}" style="width:${Math.min(100, load)}%"></i></div></div>${icon("chevron", 14)}</button>`;
   })
   .join(
     "",
   )}</div><button class="panel-link" data-action="navigate" data-id="loads">Открыть загрузку ресурсов ${icon("arrow", 16)}</button></section></div>
 <div class="bottom-grid"><section class="panel"><div class="panel-head"><div><h2>Баланс плана по месяцам</h2><p>Выпуск и отгрузки · тыс. м³</p></div><div class="chart-legend"><span><i class="square"></i>Выпуск</span><span><i class="square pale"></i>Отгрузки</span></div></div><div class="bar-chart">${series.map((r, i) => `<button class="bar-group ${r.month === ui.month ? "active" : ""}" data-action="month" data-id="${r.month}" title="${month(r.month)}: выпуск ${fmt(r.production)}, отгрузки ${fmt(r.ship)} м³"><span class="bar-value">${fmt(r.production / 1000, 1)}</span><div class="bars"><i style="height:${(r.production / max) * 115}px"></i><i class="pale" style="height:${(r.ship / max) * 115}px"></i></div><small>${["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"][i]}</small></button>`).join("")}</div></section><section class="panel decisions"><div class="panel-head"><div><h2>В фокусе планировщика</h2><p>Отклонения и следующий шаг</p></div>${badge(String((uncovered > 0 ? 1 : 0) + risks.length + 1), "amber")}</div><button class="decision" data-action="navigate" data-id="shortage"><span class="decision-icon amber">${icon("alert", 18)}</span><div><strong>${uncovered > 0 ? "Есть непокрытый спрос" : "Спрос обеспечен"}</strong><p>${uncovered > 0 ? fmt(uncovered, 1) + " м³ · раскрыть ограничения" : "Просмотрите загрузку узких мест"}</p></div>${icon("chevron", 16)}</button><button class="decision" data-action="control-demo"><span class="decision-icon green">${icon("route", 18)}</span><div><strong>Сквозной заказ Д‑104</strong><p>От месячного плана до партий на Ганте</p></div>${icon("chevron", 16)}</button><button class="decision" data-action="navigate" data-id="orders"><span class="decision-icon ${risks.length ? "red" : "blue"}">${icon("clock", 18)}</span><div><strong>${risks.length ? risks.length + " строк заказа под риском" : "Обязательства под контролем"}</strong><p>Обещанный срок и прогноз — раздельно</p></div>${icon("chevron", 16)}</button></section></div>`;
}
