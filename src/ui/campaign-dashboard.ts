import { campaignSequence } from "../model/campaign-sequence";
import { operationStage } from "../model/campaign-planning";
import type { Context } from "./context";
import { sum, num } from "../model/types";
import { inPeriod, selectedMonths } from "../model/selection";
import { processOrder, processGroup } from "../model/processes";
import { quantityFactor } from "../model/presentation";
import { settingValue } from "../model/settings";
import { monthlyChart, chartPanel } from "./charts";
import { esc, fmt, month, th, btn } from "./helpers";
export function campaignDashboard(c: Context) {
  const { d, w, ui } = c,
    u = ui.analyticsUnit === "T" ? "т" : "м³",
    q = (item: string, n: number) =>
      n * quantityFactor(d, item, ui.analyticsUnit || "M3"),
    selected = (plant: string) => ui.plant === "ALL" || ui.plant === plant,
    product = (item: string) =>
      ui.group === "ALL" ||
      d.item.find((i) => i.item === item)?.itemgroup === ui.group;
  const rows = w.plan!.rows.filter(
    (r) => inPeriod(r.month, ui) && selected(r.plant) && product(r.item),
  );
  const cc = Object.values(w.campaignPrograms || {})
    .filter((p) => inPeriod(p.month, ui))
    .flatMap((p) => p.campaigns)
    .filter((g) => selected(g.plant) && product(g.item));
  const total = sum(rows, (r) => q(r.item, r.production)),
    formed = sum(cc, (g) => q(g.item, g.qty)),
    unformed = Math.max(0, total - formed);
  const loads = w.plan!.loads.filter(
    (l) =>
      inPeriod(l.month, ui) &&
      selected(l.plant) &&
      (ui.group === "ALL" ||
        w.plan!.loadDetails?.some(
          (r) =>
            r.month === l.month &&
            r.res === l.res &&
            r.group === ui.group &&
            r.used > 0,
        )),
  );
  const plants = d.loc.filter(
    (l) =>
      l.loc_type === "PLANT" &&
      selected(l.loc) &&
      (!ui.plants?.length || ui.plants.includes(l.loc)),
  );
  const current = plants.some((p) => p.loc === ui.campaignPlant)
    ? ui.campaignPlant!
    : plants[0]?.loc || "KS";
  // A technological monthly launch norm (50 native units), not executed setups.
  const setupNorm = (m: string, pool: string, base = false) =>
    sum(
      w.plan!.materials.filter(
        (r) =>
          r.month === m &&
          r.loc.startsWith(pool.split("_")[0] + "_") &&
          r.produced > 0,
      ),
      (r) => {
        const source = d.prodsource_sp.find(
          (p) => p.loc === pool.split("_")[0] && p.item === r.item,
        );
        if (!source) return 0;
        const req = d.prod_cap_req_sp.find(
          (x) => x.prodsource === source.prodsource && x.res === pool,
        );
        if (!req) return 0;
        const policy = d.campaign_policy?.find(
          (p) => p.stage === operationStage({ pool }),
        );
        const norm = num(req.setup_hours) + num(policy?.change_hours);
        return (
          Math.ceil(r.produced / 50) *
          norm *
          (base
            ? 0.985
            : settingValue(d, w.config, "setup", {
                month: m,
                plant: source.loc,
                res: pool,
                item: r.item,
              }))
        );
      },
    );
  const kpi = (name: string, value: number, unit: string, foot: string) =>
    `<div class="kpi"><div class="kpi-label">${name}</div><div class="kpi-value">${fmt(value, 1)}<small>${unit}</small></div><p>${foot}</p></div>`;
  const residuals = rows
    .map((r) => ({
      ...r,
      left:
        r.production -
        sum(
          cc.filter(
            (g) =>
              g.month === r.month && g.plant === r.plant && g.item === r.item,
          ),
          (g) => g.qty,
        ),
    }))
    .filter((r) => r.left > 0.011);
  return `<div class="kpis campaign-kpis">${kpi("Общий объём производства", total, u, "Выпуск IBP выбранного периода")}${kpi("Сформировано в кампании", formed, u, cc.length + " производственных кампаний")}${kpi("Не сформировано", unformed, u, fmt(total ? (100 * unformed) / total : 0, 2) + "% · остатки ниже минимума / кратности запуска")}${kpi("Загрузка ключевых ресурсов", sum(loads, (l) => l.available) ? (100 * sum(loads, (l) => l.used)) / sum(loads, (l) => l.available) : 0, "%", "Не ограничивается 100% в отображении; считается по часам")}</div><section class="panel"><div class="panel-head"><div><h2>Формирование производственных кампаний</h2><p>Общий выпуск = сформировано + не сформировано. Формирование выполняется при расчёте версии. Это ещё не размещение в Ганте и не подтверждение исполнимости.</p></div></div><div class="material-ribbon">${[
    ["Выпуск IBP", total],
    ["В кампаниях", formed],
    ["Остаток к формированию", unformed],
  ]
    .map(
      ([l, n]) =>
        `<div style="--flow-color:#4769ff"><small>${l}</small><strong>${fmt(Number(n), 1)} ${u}</strong><i style="width:${(100 * Number(n)) / (total || 1)}%"></i></div>`,
    )
    .join(
      "<span>→</span>",
    )}</div><details><summary>Не сформировано · SKU и причины · ${residuals.length} строк</summary><div class="table-wrap"><table data-no-selection>${th(["Месяц", "Завод", "Продукт", "Выпуск", "В кампаниях", "Остаток", "Причина"])}<tbody>${residuals.map((r) => `<tr><td>${month(r.month)}</td><td>${esc(d.loc.find((l) => l.loc === r.plant)?.locdescr)}</td><td>${esc(d.item.find((i) => i.item === r.item)?.proddescr)}</td><td>${fmt(q(r.item, r.production), 1)}</td><td>${fmt(q(r.item, r.production - r.left), 1)}</td><td>${fmt(q(r.item, r.left), 1)} ${u}</td><td>Остаток ${fmt(r.left, 2)} ${r.unit === "T" ? "т" : "м³"} меньше минимума ${settingValue(d, w.config, "campaignMin", { month: r.month, plant: r.plant, item: r.item }, 10)} либо не кратен запуску 10 ед. SKU. Сохраняется в потребностях, не считается выпуском кампаний.</td></tr>`).join("")}</tbody></table></div></details></section><section class="panel"><div class="panel-head"><div><h2>Заводы → ключевые переделы → ресурсы</h2><p>Потребные часы месячного IBP, а не выполненные операции. Вспомогательные приёмка, замеры, контроль и складирование исключены из самостоятельных переделов.</p></div></div><div class="resource-tree">${plants
    .map((p) => {
      const ll = loads.filter((l) => l.plant === p.loc);
      return `<details open><summary><b>${esc(p.locdescr)}</b><span>${cc.filter((g) => g.plant === p.loc).length} кампаний</span></summary>${[
        ...new Set(ll.map((l) => l.res)),
      ]
        .sort((a, b) => processOrder(a) - processOrder(b))
        .map((pool) => {
          const rr = ll.filter((l) => l.res === pool),
            used = sum(rr, (l) => l.used),
            available = sum(rr, (l) => l.available),
            rate = available ? (100 * used) / available : 0;
          return `<div class="resource-tree-row"><b>${esc(d.res.find((r) => r.res === pool)?.resdescr || pool)}</b><span>${esc(pool)}</span><span>${fmt(used, 1)} / ${fmt(available, 1)} ч</span><div class="resource-load"><i style="width:${Math.min(100, rate)}%"></i><strong>${fmt(rate, 1)}%</strong></div><small>Норматив загрузки ${fmt(available, 1)} ч · отклонение ${fmt(used - available, 1)} ч</small></div>`;
        })
        .join("")}</details>`;
    })
    .join(
      "",
    )}</div></section><section class="panel"><div class="panel-head"><div><h2>Работа и переналадки по ключевым переделам</h2><p>Один завод · месяцы верхнего фильтра. Полосы — последовательность сформированных кампаний в эквивалентных часах пула по BOM и маршрутам, сверенная с загрузкой IBP; не календарное расписание. Подсказка раскрывает SKU, объём и назначения. Нажатие месяца выбирает период. Переналадки — оценка сериями до 50 ед.; учебная цель на 1,5% ниже базовой нормы, не факт исполнения.</p></div><label>Завод<select id="campaign-plant">${plants.map((p) => `<option value="${p.loc}" ${p.loc === current ? "selected" : ""}>${esc(p.locdescr)}</option>`).join("")}</select></label>${btn("Открыть Гант", "campaign-gantt", "outline", `data-id="${current}"`)}</div></section>${[
    ...new Set(loads.filter((l) => l.plant === current).map((l) => l.res)),
  ]
    .sort((a, b) => processOrder(a) - processOrder(b))
    .map((pool) => {
      const rr = loads.filter((l) => l.res === pool),
        working = sum(rr, (l) => l.used),
        norm = sum(rr, (l) => l.available),
        set = sum(selectedMonths(ui), (m) => setupNorm(m, pool)),
        base = sum(selectedMonths(ui), (m) => setupNorm(m, pool, true));
      const colors = [
        "#4769ff",
        "#27a47b",
        "#9b58be",
        "#ff8c00",
        "#1597ad",
        "#bf5472",
      ];
      const items = [
        ...new Set(cc.filter((g) => g.plant === current).map((g) => g.item)),
      ].sort();
      return chartPanel(
        "key-" + pool,
        "Последовательность кампаний · " +
          (d.res.find((r) => r.res === pool)?.resdescr || pool),
        `Рабочие часы ${fmt(working, 1)} / фонд ${fmt(norm, 1)} · Δ ${fmt(working - norm, 1)} ч; переналадки ${fmt(set, 1)} / целевой норматив ${fmt(base, 1)} · Δ ${fmt(set - base, 1)} ч (${fmt(base ? (set / base - 1) * 100 : 0, 2)}%)`,
        `<section class="campaign-stage embedded"><div class="flow-legend campaign-sequence-legend">${items.map((item, i) => `<span><i style="background:${colors[i % colors.length]}"></i>${esc(d.item.find((r) => r.item === item)?.proddescr || item)}</span>`).join("")}<span><i style="background:#e6b14f"></i>недоступный фонд</span></div><div class="campaign-machine"><h4>${esc(pool)} · ${esc(d.loc.find((l) => l.loc === current)?.locdescr)}</h4>${selectedMonths(
          ui,
        )
          .map((m) => {
            const seq = campaignSequence(d, w, m, pool, ui.group),
              blocked = sum(
                d.daily_calendar.filter(
                  (r) =>
                    r.scenario === w.scenario &&
                    r.res === pool &&
                    r.date.startsWith(m),
                ),
                (r) => num(r.blocked_hours),
              ),
              calendar = Math.max(1, seq.available + blocked),
              setup = setupNorm(m, pool),
              reserve = seq.available - seq.used;
            return `<button class="campaign-month ${ui.month === m ? "selected" : ""}" data-action="month" data-id="${m}" aria-label="Выбрать кампании ${month(m)}"><span>${month(m).split(" ")[0]}</span><div class="timeline">${seq.blocks.map((g) => `<i style="background:${colors[items.indexOf(g.item) % colors.length]};width:${calendar ? (g.hours / calendar) * 100 : 0}%" title="${esc(g.id + " · " + (d.item.find((i) => i.item === g.item)?.proddescr || g.item) + " · очередь " + (g.sequence + 1) + " · " + fmt(q(g.item, g.qty), 1) + " " + u + " · " + fmt(g.hours, 1) + " экв. ч · назначения: " + g.assignments.map((a) => a.orderId || "Прогноз IBP").join(", "))}"></i>`).join("")}${seq.used > seq.scopedUsed ? `<i class="other" style="width:${calendar ? ((seq.used - seq.scopedUsed) / calendar) * 100 : 0}%" title="Другие группы: ${fmt(seq.used - seq.scopedUsed, 1)} ч"></i>` : ""}${!seq.blocks.length && seq.scopedUsed ? `<i class="unformed" style="width:${calendar ? (seq.scopedUsed / calendar) * 100 : 0}%" title="${fmt(seq.scopedUsed, 1)} ч · подготовка полуфабрикатов / нет сформированных кампаний на этом переделе"></i>` : ""}${blocked ? `<i class="repair" style="width:${(blocked / calendar) * 100}%" title="Недоступный фонд по календарю · ${fmt(blocked, 1)} ч"></i>` : ""}</div><small>${fmt(seq.scopedUsed, 1)} ч занято (вкл. наладки) · ${fmt(setup, 1)} ч переходов (оценка) · ${reserve < 0 ? `<b class="warning">дефицит ${fmt(-reserve, 1)} ч</b>` : `резерв ${fmt(reserve, 1)} ч`}</small></button>`;
          })
          .join(
            "",
          )}</div><p class="panel-note">Длина полосы = доля доступного фонда; цвет = SKU. Янтарное — недоступные часы календаря. Свободное место — резерв, серое — прочий ассортимент / подготовка без кампаний. Порядок берётся из программы, часы распределены по маршрутным весам. Для конкретных дат, ремонтов, связей и проверки исполнимости используйте Гант.</p></section>`,
      );
    })
    .join("")}`;
}
