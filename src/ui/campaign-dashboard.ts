import { budgetPlan } from "../model/business-plan";
import { campaignSequence } from "../model/campaign-sequence";
import { processGroup } from "../model/processes";
import { campaignSequences } from "./campaign-sequences";
import type { Context } from "./context";
import { sum } from "../model/types";
import { inPeriod, selectedMonths } from "../model/selection";
import { processOrder } from "../model/processes";
import { quantityFactor } from "../model/presentation";
import { settingValue } from "../model/settings";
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
  const kpi = (name: string, value: number, unit: string, foot: string) =>
    `<div class="kpi"><div class="kpi-label">${name}</div><div class="kpi-value">${fmt(value, 1)}<small>${unit}</small></div><p>${foot}</p></div>`;
  const transitionTotals = loads.reduce(
    (acc, l) => {
      const seq = campaignSequence(d, w, l.month, l.res, ui.group),
        policy = d.process_policy.find(
          (r) => r.process === processGroup(l.res)[0],
        ),
        rate = Number(policy?.service_rub_hour || 0),
        bp =
          ((budgetPlan(d)?.loads.find(
            (b) => b.month === l.month && b.res === l.res,
          )?.available || 0) *
            Number(policy?.bp_setup_fund_pct || 0)) /
          100;
      return {
        hours: acc.hours + seq.setupHours,
        cost: acc.cost + seq.setupHours * rate,
        bpHours: acc.bpHours + bp,
        bpCost: acc.bpCost + bp * rate,
      };
    },
    { hours: 0, cost: 0, bpHours: 0, bpCost: 0 },
  );
  const delta = (v: number) => `${v >= 0 ? "+" : ""}${fmt(v, 1)}`;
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
  return `<div class="action-row campaign-controls"><label>Завод<select id="campaign-plant">${plants.map((p) => `<option value="${p.loc}" ${p.loc === current ? "selected" : ""}>${esc(p.locdescr)}</option>`).join("")}</select></label>${btn("Открыть Гант", "campaign-gantt", "outline", `data-id="${current}"`)}</div><div class="kpis campaign-kpis">${kpi("Общий объём производства", total, u, "Выпуск IBP выбранного периода")}${kpi("Сформировано в кампании", formed, u, cc.length + " производственных кампаний")}${kpi("Не сформировано", unformed, u, fmt(total ? (100 * unformed) / total : 0, 2) + "% · остатки ниже минимума / кратности запуска")}${kpi("Загрузка ключевых ресурсов", sum(loads, (l) => l.available) ? (100 * sum(loads, (l) => l.used)) / sum(loads, (l) => l.available) : 0, "%", "Не ограничивается 100% в отображении; считается по часам")}${kpi("Время переходов / Δ к БП", transitionTotals.hours, "ч", `Δ ${delta(transitionTotals.hours - transitionTotals.bpHours)} ч · стоимость ${fmt(transitionTotals.cost / 1e6, 2)} млн ₽ · Δ ${delta((transitionTotals.cost - transitionTotals.bpCost) / 1e6)} млн ₽. БП переходов — учебная оценка.`)}</div><section class="panel"><div class="panel-head"><div><h2>Формирование производственных кампаний</h2><p>Общий выпуск = сформировано + не сформировано. Формирование выполняется при расчёте версии. Это ещё не размещение в Ганте и не подтверждение исполнимости.</p></div></div><div class="material-ribbon">${[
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
    )}</div><details><summary>Не сформировано · SKU и причины · ${residuals.length} строк</summary><div class="table-wrap"><table data-no-selection>${th(["Месяц", "Завод", "Продукт", "Выпуск", "В кампаниях", "Остаток", "Причина"])}<tbody>${residuals.map((r) => `<tr><td>${month(r.month)}</td><td>${esc(d.loc.find((l) => l.loc === r.plant)?.locdescr)}</td><td>${esc(d.item.find((i) => i.item === r.item)?.proddescr)}</td><td>${fmt(q(r.item, r.production), 1)}</td><td>${fmt(q(r.item, r.production - r.left), 1)}</td><td>${fmt(q(r.item, r.left), 1)} ${u}</td><td>Остаток ${fmt(r.left, 2)} ${r.unit === "T" ? "т" : "м³"} меньше минимума ${settingValue(d, w.config, "campaignMin", { month: r.month, plant: r.plant, item: r.item }, 10)} либо не кратен запуску 10 ед. SKU. Сохраняется в потребностях, не считается выпуском кампаний.</td></tr>`).join("")}</tbody></table></div></details></section><section class="panel"><div class="panel-head"><div><h2>Заводы → ключевые переделы → ресурсы</h2><p>Потребные часы месячного IBP, а не выполненные операции. Непрерывные операции сохраняют нагрузку, но не формируют кампании.</p></div></div><div class="resource-tree">${plants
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
    )}</div></section>${campaignSequences(c, current, selectedMonths(ui))}`;
}
