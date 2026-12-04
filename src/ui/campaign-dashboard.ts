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
            ? 1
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
    )}</div></section><section class="panel"><div class="panel-head"><div><h2>Работа и переналадки по ключевым переделам</h2><p>Подраздел ниже всегда для одного выбранного завода. Только месяцы верхнего фильтра. Переналадки — технологический норматив запуска сериями до 50 ед. SKU, не выполненные наладки.</p></div><label>Завод<select id="campaign-plant">${plants.map((p) => `<option value="${p.loc}" ${p.loc === current ? "selected" : ""}>${esc(p.locdescr)}</option>`).join("")}</select></label>${btn("Открыть Гант", "campaign-gantt", "outline", `data-id="${current}"`)}</div></section>${[
    ...new Set(loads.filter((l) => l.plant === current).map((l) => l.res)),
  ]
    .sort((a, b) => processOrder(a) - processOrder(b))
    .map((pool) => {
      const rr = loads.filter((l) => l.res === pool),
        working = sum(rr, (l) => l.used),
        norm = sum(rr, (l) => l.available),
        set = sum(selectedMonths(ui), (m) => setupNorm(m, pool)),
        base = sum(selectedMonths(ui), (m) => setupNorm(m, pool, true));
      return chartPanel(
        "key-" + pool,
        d.res.find((r) => r.res === pool)?.resdescr || pool,
        `Рабочие часы ${fmt(working, 1)} / норматив ${fmt(norm, 1)} · Δ ${fmt(working - norm, 1)} ч; переналадки ${fmt(set, 1)} / норматив ${fmt(base, 1)} · Δ ${fmt(set - base, 1)} ч`,
        monthlyChart(
          "key-" + pool,
          pool,
          "ч",
          [
            {
              name: "Рабочие часы",
              color: "#4769ff",
              values: Array.from({ length: 12 }, (_, i) =>
                sum(
                  rr.filter(
                    (l) => l.month === "2027-" + String(i + 1).padStart(2, "0"),
                  ),
                  (l) => l.used,
                ),
              ),
            },
            {
              name: "Норматив фонда",
              color: "#a9b6d1",
              dashed: true,
              values: Array.from({ length: 12 }, (_, i) =>
                sum(
                  rr.filter(
                    (l) => l.month === "2027-" + String(i + 1).padStart(2, "0"),
                  ),
                  (l) => l.available,
                ),
              ),
            },
            {
              name: "Переналадки · правая ось",
              color: "#bf882f",
              line: true,
              secondary: true,
              values: Array.from({ length: 12 }, (_, i) =>
                setupNorm("2027-" + String(i + 1).padStart(2, "0"), pool),
              ),
            },
            {
              name: "Норматив переналадок · правая ось",
              color: "#81744f",
              line: true,
              dashed: true,
              secondary: true,
              values: Array.from({ length: 12 }, (_, i) =>
                setupNorm("2027-" + String(i + 1).padStart(2, "0"), pool, true),
              ),
            },
          ],
          selectedMonths(ui),
        ),
      );
    })
    .join("")}`;
}
