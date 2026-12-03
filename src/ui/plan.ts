import type { Context } from "./context";
import {
  fmt,
  esc,
  icon,
  badge,
  btn,
  th,
  empty,
  month,
  groupNames,
  scenarioNames,
} from "./helpers";
import { sum, num } from "../model/types";
import { controlIBP } from "../model/ibp";
import { forecastDeviations } from "../model/orders";
import {
  resourceLoads,
  dailyWorkload,
  percent,
  metrics,
} from "../model/analytics";
export function planScreen(c: Context) {
  const { w, ui, d } = c,
    p = w.plan;
  const tab = ui.detailTab || "plan";
  const tabs = [
    ["plan", "Баланс плана"],
    ["stocks", "Материалы и запасы"],
    ["loads", "Загрузка ресурсов"],
    ["shortage", "Непокрытый спрос"],
    ["versions", "Версии и отклонения"],
  ];
  const toolbar = `<div class="tabbar">${tabs.map(([id, label]) => `<button class="${tab === id ? "active" : ""}" data-action="plan-tab" data-id="${id}">${label}</button>`).join("")}</div>`;
  if (ui.mode === "control" && tab === "plan") {
    const result = controlIBP(ui.redistributed, w.config.capacityFactor * 580);
    return `<div class="callout"><span class="decision-icon green">${icon("route")}</span><div><strong>Контрольный стенд · апрель 2027</strong><p>Группа FILM, две площадки. Агрегированный запас относится к другим SKU, не к спецификации Д‑104.</p></div>${badge("Эталон ТЗ §3", "green")}</div>${toolbar}<div class="control-flow"><div class="flow-step ${!ui.redistributed ? "active" : ""}"><b>01</b><div><strong>Исходная рекомендация</strong><span>Кострома 680 / лимит 580 м³</span></div></div>${icon("arrow")}<div class="flow-step ${ui.redistributed ? "active" : ""}"><b>02</b><div><strong>Согласованный план</strong><span>Кострома 580 · Мантурово 400 м³</span></div></div>${btn("Перераспределить " + icon("arrow", 16), "redistribute", "primary", ui.redistributed ? "disabled" : "")}</div><div class="kpis small"><div class="kpi"><span class="kpi-label">Выпуск</span><strong class="kpi-value">${fmt(result.production)} <small>м³</small></strong></div><div class="kpi"><span class="kpi-label">Отгрузки</span><strong class="kpi-value">${fmt(result.shipments)} <small>м³</small></strong></div><div class="kpi"><span class="kpi-label">Конечный запас</span><strong class="kpi-value">${fmt(result.closing)} <small>м³</small></strong></div><div class="kpi"><span class="kpi-label">Перегрузка Костромы</span><strong class="kpi-value ${ui.redistributed ? "positive" : "warning"}">${ui.redistributed ? "0" : fmt(result.overload)} <small>м³</small></strong></div></div><section class="panel"><div class="panel-head"><div><h2>Месячный материальный баланс</h2><p>Начальный запас + выпуск − отгрузки = конечный запас</p></div>${btn("Утвердить версию", "approve", "primary", !ui.redistributed ? "disabled" : "")}</div><div class="table-wrap"><table>${th(["Площадка", "Нач. запас, м³", "Выпуск, м³", "Лимит, м³", "Отгрузки, м³", "Кон. запас, м³", "Статус", ""])}<tbody>${result.rows.map((r) => `<tr><td><strong>${r.plant === "KS" ? "Кострома" : "Мантурово"}</strong></td><td>${fmt(r.opening)}</td><td class="${r.production > r.capacity ? "warning" : ""}">${fmt(r.production)}</td><td>${fmt(r.capacity)}</td><td>${fmt(r.shipments)}</td><td>${fmt(r.closing)}</td><td>${badge(r.production > r.capacity ? "Перегрузка" : "Сбалансирован", r.production > r.capacity ? "amber" : "green")}</td><td><button class="text-btn" data-action="quota-from-plan" data-id="${r.plant}">К квоте ${icon("arrow", 14)}</button></td></tr>`).join("")}</tbody></table></div></section><div class="callout ${ui.redistributed ? "success" : "warn"}">${icon(ui.redistributed ? "check" : "alert")}<div><strong>${ui.redistributed ? "100 м³ перенесены в Мантурово" : "Исходный план превышает лимит Костромы на 100 м³"}</strong><p>${ui.redistributed ? "Выпуск 980 м³, отгрузки 1 000 м³, конечный запас 100 м³. Можно утвердить версию и перейти к Д‑104." : "Нажмите «Перераспределить», чтобы сохранить суммарный выпуск без перегрузки."}</p></div>${ui.redistributed ? btn("Открыть Д‑104 " + icon("arrow", 15), "open-order", "", 'data-id="D-104"') : ""}</div>`;
  }
  if (!p)
    return empty("Нет расчёта", "Запустите расчёт, чтобы просмотреть план.");
  const match = (r: { month: string; plant: string; group?: string }) =>
    r.month === ui.month &&
    (ui.plant === "ALL" || r.plant === ui.plant) &&
    (ui.group === "ALL" || !r.group || r.group === ui.group);
  let content = "";
  if (tab === "plan") {
    const rows = p.rows
      .filter(match)
      .filter((r) => r.production || r.opening || r.shipments || r.reference);
    content = `<div class="panel-head"><div><h2>План продаж, выпуска и запасов</h2><p>Референс — ориентир CSV, не ограничение расчёта. Клик по строке открывает квоты.</p></div>${btn("Утвердить план", "approve", "primary")}</div><div class="table-wrap"><table>${th(["Площадка / SKU", "Группа", "Ед.", "Нач. запас", "Выпуск", "Референс", "Отгрузки", "Кон. запас", ""])}<tbody>${rows.map((r) => `<tr><td><strong>${esc(d.loc.find((l) => l.loc === r.plant)?.locdescr.replace("Свеза ", ""))}</strong><small>${esc(r.item)} · ${esc(d.item_attributes.find((i) => i.item === r.item)?.grade || "")}</small></td><td>${esc(groupNames[r.group])}</td><td>${r.unit === "T" ? "т" : "м³"}</td><td>${fmt(r.opening, 1)}</td><td class="bold">${fmt(r.production, 1)}</td><td class="secondary">${fmt(r.reference, 1)}</td><td>${fmt(r.shipments, 1)}</td><td>${fmt(r.closing, 1)}</td><td><button class="icon-btn" data-action="quota-from-plan" data-id="${r.plant}" title="К квотам">${icon("arrow", 16)}</button></td></tr>`).join("")}</tbody></table>${!rows.length ? empty("Пустая выборка", "Измените фильтры периода, завода или группы.") : ""}</div>`;
  }
  if (tab === "stocks") {
    const rows = p.materials.filter(
      (r) =>
        r.month === ui.month &&
        (ui.plant === "ALL" || r.loc.startsWith(ui.plant + "_")) &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === r.item)?.itemgroup === ui.group),
    );
    content = `<div class="panel-head"><div><h2>Сквозной баланс материалов</h2><p>BOM нормирован на годный выход. Лицевой и внутренний шпон учитываются раздельно.</p></div>${badge("Все уровни BOM", "green")}</div><div class="table-wrap"><table>${th(["Склад / материал", "Ед.", "Нач. запас", "Поступления", "Произведено", "Потреблено", "Кон. запас", "Баланс"])}<tbody>${rows
      .filter((r) => r.opening || r.receipts || r.produced || r.consumed)
      .map(
        (r) =>
          `<tr><td><strong>${esc(r.item)}</strong><small>${esc(r.loc)} · ${esc(d.item.find((i) => i.item === r.item)?.proddescr)}</small></td><td>${r.unit}</td><td>${fmt(r.opening, 1)}</td><td>${fmt(r.receipts, 1)}</td><td>${fmt(r.produced, 1)}</td><td>${fmt(r.consumed, 1)}</td><td class="bold">${fmt(r.closing, 1)}</td><td>${badge(Math.abs(r.opening + r.receipts + r.produced - r.consumed - r.closing) < 0.01 ? "Верно" : "Разрыв", "green")}</td></tr>`,
      )
      .join(
        "",
      )}</tbody></table>${rows.length ? "" : empty("Нет материалов в срезе", "Выберите все группы для просмотра сырья и полуфабрикатов.")}</div>`;
  }
  if (tab === "loads") {
    const rows = resourceLoads(d, p, ui);
    const daily = dailyWorkload(w, ui);
    const maxDaily = Math.max(1, ...daily.map((r) => r.hours));
    const hoursUsed = sum(rows, (r) => r.used),
      hoursAvailable = sum(rows, (r) => r.available);
    const avg = percent(hoursUsed, hoursAvailable);
    const dailyPanel = `<div class="subsection"><h3>Детальный график: занятые часы подтверждённых заказов</h3><p class="panel-note">Отдельный срез расписания, не дополнительная нагрузка поверх месячного плана. Все группы · только текущий портфель · суммарные линейные часы, не процент загрузки пула. Нажмите день для перехода к расписанию.</p>${daily.length ? `<div class="daily-work">${daily.map((r) => `<button style="height:${Math.max(5, (r.hours / maxDaily) * 70)}px" data-action="workload-day" data-id="${r.day}" aria-label="${r.day}: ${fmt(r.hours, 1)} линейных часов"><span>${r.day.slice(8)}</span><title>${r.day}: ${fmt(r.hours, 1)} ч</title></button>`).join("")}</div><details class="chart-data"><summary>Дневные часы · точные значения</summary><table>${th(["День", "Занято, линейных ч"])}<tbody>${daily.map((r) => `<tr><td>${r.day}</td><td>${fmt(r.hours, 2)}</td></tr>`).join("")}</tbody></table></details>` : empty("Нет подтверждённых операций", "Загрузите живой пример в обзоре или подтвердите заказ. Месячная модель при этом уже использует все CSV-нормы и мощности.")}</div>`;
    content =
      `<div class="capacity-summary"><strong>${avg === null ? "—" : fmt(avg, 1) + "%"} средняя загрузка</strong><span>${fmt(hoursUsed)} из ${fmt(hoursAvailable)} ч · ${rows.filter((r) => (r.rate ?? 0) >= 95).length} узких мест ≥ 95% · ${rows.filter((r) => r.available === 0).length} ресурсов без доступных часов</span></div>` +
      `<div class="panel-head"><div><h2>Загрузка переделов</h2><p>Все продуктовые группы: мощности общие, фильтр группы не делит часы пула. Часы включают полуфабрикаты. ДСП / ЛДСП используют общий пресс. Пороги 85% и 95% — учебные.</p></div>${btn("Открыть Гант " + icon("arrow", 15), "navigate", "", 'data-id="gantt"')}</div><div class="table-wrap"><table>${th(["Ресурс", "Площадка", "Использовано, ч", "Доступно, ч", "Свободно, ч", "Загрузка", "Линий в пуле"])}<tbody>${rows
        .map((r) => {
          const pct = r.rate;
          return `<tr><td><strong>${esc(d.res.find((x) => x.res === r.res)?.resdescr)}</strong><small>${esc(r.res)}</small></td><td>${esc(r.plantName)}</td><td>${fmt(r.used, 1)}</td><td>${fmt(r.available, 1)}</td><td>${fmt(r.available - r.used, 1)}</td><td><div class="util-cell"><span>${pct === null ? "—" : fmt(pct, 1) + "%"}</span><div class="mini-progress"><i class="${(pct ?? 0) >= 95 ? "amber" : ""}" style="width:${Math.min(100, pct ?? 0)}%"></i></div><small>${esc(r.status)}</small></div></td><td>${d.capacity_model_notes.find((x) => x.res === r.res)?.equivalent_parallel_units || 1}</td></tr>`;
        })
        .join("")}</tbody></table></div>`;
    content += dailyPanel;
  }
  if (tab === "shortage") {
    const rows = p.demand
      .filter(
        (r) =>
          r.month === ui.month &&
          (ui.group === "ALL" ||
            d.item.find((i) => i.item === r.item)?.itemgroup === ui.group),
      )
      .filter((r) => r.requested - r.covered > 0.05);
    content = `<div class="panel-head"><div><h2>Непокрытый спрос и ограничения</h2><p>Дефицит спроса сети, не отдельного завода: нераспределённый спрос не имеет площадки. Сначала приоритет сегмента, затем маржа после затрат и доставки. Дефицит не переносится автоматически.</p></div>${badge(rows.length + " строк", "amber")}</div><div class="table-wrap"><table>${th(["SKU / покупатель", "Сегмент", "Ед.", "Спрос", "Покрыто", "Дефицит", "Причина"])}<tbody>${rows.map((r) => `<tr><td><strong>${esc(d.item.find((i) => i.item === r.item)?.proddescr || r.item)}</strong><small>${esc(r.item)} · ${esc(d.loc.find((x) => x.loc === r.customer)?.locdescr)}</small></td><td>${esc(d.demand_stream.find((x) => x.dmdstream === r.segment)?.descr)}</td><td>${r.unit}</td><td>${fmt(r.requested, 1)}</td><td>${fmt(r.covered, 1)}</td><td class="warning bold">${fmt(r.requested - r.covered, 1)}</td><td>${esc(r.reason)}</td></tr>`).join("")}</tbody></table>${rows.length ? "" : empty("Спрос покрыт", "В выбранном периоде нет непокрытого прогнозного спроса.")}</div>`;
  }
  if (tab === "versions") {
    const dev = forecastDeviations(w);
    content = `<div class="panel-head"><div><h2>Утверждённые версии и обратная связь</h2><p>Пересчёт прогноза не меняет утверждённый план и клиентское обязательство.</p></div>${badge(w.versions.at(-1)?.id || "Исходная публикация CSV", "green")}</div><div class="table-wrap"><table>${th(["Версия", "Название", "Утверждена", "Квот", "Превышения"])}<tbody>${w.versions.map((v) => `<tr><td><strong>${esc(v.id)}</strong></td><td>${esc(v.name)}</td><td>${esc(new Date(v.approvedAt).toLocaleString("ru-RU"))}</td><td>${v.quotas.length}</td><td>${v.overrides.length ? `<details><summary>${v.overrides.length} превышений</summary>${v.overrides.map(esc).join("<br>")}</details>` : badge("Нет", "green")}</td></tr>`).join("")}</tbody></table></div><div class="subsection"><h3>Отклонения прогноза от месячного обязательства</h3>${dev.length ? `<table>${th(["Месяц", "Площадка", "Изменение отгрузки, м³"])}<tbody>${dev.map((r) => `<tr><td>${month(r.month)}</td><td>${r.plant}</td><td class="${r.delta < 0 ? "warning" : "positive"}">${r.delta > 0 ? "+" : ""}${fmt(r.delta)}</td></tr>`).join("")}</tbody></table>` : empty("Межмесячного сдвига нет", "Перенос внутри апреля меняет риск заказа, но не месячный объём.")}</div><details class="subsection"><summary>Журнал решений · ${w.journal.length}</summary>${w.journal
      .slice()
      .reverse()
      .map(
        (j) =>
          `<div class="journal-entry"><b>${esc(j.action)}</b><span>${esc(j.detail)}</span><small>${esc(j.date)}</small></div>`,
      )
      .join("")}</details>`;
  }
  return `${toolbar}<section class="panel">${content}</section>`;
}
export function compareScreen(c: Context) {
  const a = c.w.plan,
    b = c.comparison;
  if (!a) return empty("Нет плана", "Сначала выполните расчёт.");
  const unit = c.ui.analyticsUnit || "M3";
  const unitLabel = unit === "T" ? "т" : "м³";
  const slice = {
    month: c.ui.month,
    plant: c.ui.plant,
    group: c.ui.group,
    unit,
  };
  const ma = metrics(c.d, a, slice),
    mb = b ? metrics(c.d, b, slice) : undefined;
  const filter = (p: typeof a) =>
    p.rows.filter(
      (r) =>
        r.month === c.ui.month &&
        r.unit === unit &&
        (c.ui.plant === "ALL" || r.plant === c.ui.plant) &&
        (c.ui.group === "ALL" || r.group === c.ui.group),
    );
  return `<div class="compare-picker"><div><span class="version-letter">A</span><div><small>Текущий черновик</small><strong>${esc(a.config.name)} · ${esc(scenarioNames[a.config.scenario])}</strong></div></div>${icon("compare", 24)}<div><span class="version-letter pale">B</span><label>Сценарий сравнения<select id="compare-scenario">${["BASE", "TM_RESTART", "LAM_OUTAGE"].map((s) => `<option value="${s}" ${c.ui.compare === s ? "selected" : ""}>${esc(scenarioNames[s])}</option>`).join("")}${c.w.versions.map((v) => `<option value="VERSION:${esc(v.id)}" ${c.ui.compare === "VERSION:" + v.id ? "selected" : ""}>${esc(v.id)} · ${esc(v.name)}</option>`).join("")}</select></label></div>${btn(c.busy ? "Считаем…" : "Рассчитать B", "compare-calc", "primary", c.busy ? "disabled" : "")}</div>${
    !b
      ? `<section class="panel">${empty("Сравните решения, а не только цифры", "Выберите сценарий B. Расчёт не изменит текущую версию и не спишет квоты.")}</section>`
      : `<section class="panel"><div class="panel-head"><div><h2>Сравнение A / B</h2><p>${month(c.ui.month)} · изменения B к A · Δ — арифметическая разница, не оценка лучше/хуже</p></div>${badge(scenarioNames[b.config.scenario], "green")}</div><table>${th(["Показатель", "A · " + esc(a.config.name), "B · " + esc(b.config.name), "Δ B − A"])}<tbody>${[
          [
            `Выпуск, ${unitLabel}`,
            sum(filter(a), (r) => r.production),
            sum(filter(b), (r) => r.production),
          ],
          [
            `Отгрузки, ${unitLabel}`,
            sum(filter(a), (r) => r.shipments),
            sum(filter(b), (r) => r.shipments),
          ],
          [
            `Конечный запас, ${unitLabel}`,
            sum(filter(a), (r) => r.closing),
            sum(filter(b), (r) => r.closing),
          ],
          [
            "Выручка выбранного месяца, млн ₽",
            ma.revenue / 1e6,
            mb!.revenue / 1e6,
          ],
          [
            "Маржинальный доход выбранного месяца, млн ₽",
            ma.margin / 1e6,
            mb!.margin / 1e6,
          ],
        ]
          .map(
            ([label, x, y]) =>
              `<tr><td><strong>${label}</strong></td><td>${fmt(x as number, 1)}</td><td>${fmt(y as number, 1)}</td><td class="secondary">${(y as number) > (x as number) ? "+" : ""}${fmt((y as number) - (x as number), 1)}</td></tr>`,
          )
          .join(
            "",
          )}</tbody></table><div class="subsection"><h3>Распределение выпуска по площадкам · ${unitLabel}</h3><table>${th(["Площадка", "A", "B", "Изменение"])}<tbody>${c.d.loc
          .filter((l) => l.loc_type === "PLANT")
          .map((l) => {
            const x = sum(
                filter(a).filter((r) => r.plant === l.loc),
                (r) => r.production,
              ),
              y = sum(
                filter(b).filter((r) => r.plant === l.loc),
                (r) => r.production,
              );
            return `<tr><td>${esc(l.locdescr)}</td><td>${fmt(x, 1)}</td><td>${fmt(y, 1)}</td><td>${y > x ? "+" : ""}${fmt(y - x, 1)}</td></tr>`;
          })
          .join("")}</tbody></table></div></section>`
  }`;
}
