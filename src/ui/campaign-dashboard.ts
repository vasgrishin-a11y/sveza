import type { Context } from "./context";
import type { Operation } from "../model/types";
import { sum, diffDays } from "../model/types";
import { selectedMonths, inPeriod } from "../model/selection";
import { budgetPlan } from "../model/business-plan";
import { quantityFactor } from "../model/presentation";
import { esc, fmt, month, th, btn } from "./helpers";
import { monthlyChart, chartPanel } from "./charts";
const phases = [
  ["Подготовка сырья", /RECV|STORE|HYD|THERM|MEAS|DEBARK|GRADELOG|BUCK/],
  ["Лущение и шпон", /PEEL|SORTV|SPLICE|EDGE|REPAIR/],
  ["Сушка", /DRY/],
  ["Набор и прессование", /LAY|PRESS|MIX/],
  ["Отделка и покрытия", /TRIM|SAND|SORT|LAM|SAW|UV/],
  ["Биотопливо и переработка", /BRI|PYRO|CHIP/],
  ["Упаковка и выпуск", /PACK/],
] as const;
function phase(pool: string) {
  return phases.findIndex(([, rx]) => rx.test(pool));
}
export function campaignDashboard(c: Context) {
  const { d, w, ui } = c;
  const unit = ui.analyticsUnit || "M3",
    u = unit === "T" ? "т" : "м³",
    q = (item: string, n: number) => n * quantityFactor(d, item, unit);
  const selected = (plant: string) => ui.plant === "ALL" || plant === ui.plant;
  const product = (item: string) =>
    ui.group === "ALL" ||
    d.item.find((i) => i.item === item)?.itemgroup === ui.group;
  const rows = w.plan!.rows.filter(
    (r) => inPeriod(r.month, ui) && selected(r.plant) && product(r.item),
  );
  const programs = selectedMonths(ui)
    .map((m) => w.campaignPrograms?.[m])
    .filter((p) => !!p);
  const campaigns = programs
    .filter((p) => p.status !== "stale")
    .flatMap((p) => p.campaigns)
    .filter((g) => selected(g.plant) && product(g.item));
  const ids = new Set(campaigns.map((g) => g.id));
  const summaries = programs
    .filter((p) => p.status === "scheduled")
    .flatMap((p) => p.summaries || [])
    .filter((s) => ids.has(s.id));
  const total = sum(rows, (r) => q(r.item, r.production)),
    formed = sum(campaigns, (g) => q(g.item, g.qty)),
    placed = sum(summaries, (s) =>
      q(campaigns.find((g) => g.id === s.id)!.item, s.scheduled),
    );
  const bpVolume = sum(
    budgetPlan(d)!.rows.filter(
      (r) => inPeriod(r.month, ui) && selected(r.plant) && product(r.item),
    ),
    (r) => q(r.item, r.production),
  );
  const setup = sum(summaries, (s) => s.setup),
    setupCost = sum(summaries, (s) => s.setupCost || 0);
  const bp = d.campaign_bp.filter(
      (r) => inPeriod(r.month, ui) && selected(r.plant),
    ),
    bpShare = (r: Record<string, string>) => {
      const rr = d.business_plan.filter(
        (x) => x.plant === r.plant && x.month === r.month,
      );
      const total = sum(
        rr,
        (x) => Number(x.production) * quantityFactor(d, x.item, "M3"),
      );
      return ui.group === "ALL"
        ? 1
        : sum(
            rr.filter((x) => product(x.item)),
            (x) => Number(x.production) * quantityFactor(d, x.item, "M3"),
          ) / (total || 1);
    },
    bpHours = sum(bp, (r) => Number(r.setup_hours) * bpShare(r)),
    bpCost = sum(bp, (r) => Number(r.setup_cost_rub) * bpShare(r));
  const validMonths = programs
    .filter((p) => p.status === "scheduled")
    .map((p) => p.month);
  const complete = selectedMonths(ui).every((m) => validMonths.includes(m));
  const kpi = (label: string, value: string, unit: string, foot: string) =>
    `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}<small>${unit}</small></div><p>${foot}</p></div>`;
  const ops = w.operations.filter(
    (o) =>
      inPeriod(o.start, ui) &&
      selected(o.plant) &&
      product(w.campaigns?.find((l) => l.id === o.batch)?.item || o.item),
  );
  const plants = d.loc.filter(
    (l) =>
      l.loc_type === "PLANT" &&
      selected(l.loc) &&
      (ui.plants?.length ? ui.plants.includes(l.loc) : true),
  );
  const current = plants.some((p) => p.loc === ui.campaignPlant)
    ? ui.campaignPlant!
    : plants.find((p) => ops.some((o) => o.plant === p.loc))?.loc ||
      plants[0]?.loc ||
      "KS";
  const opUnit = (o: Operation) =>
    ["M3", "T"].includes(d.item.find((i) => i.item === o.item)?.baseuom || "")
      ? u
      : d.item.find((i) => i.item === o.item)?.baseuom || "ед.";
  const opQuantity = (o: Operation) => q(o.item, o.qty);
  const units = (oo: Operation[]) =>
    [...new Set(oo.map((o) => o.item))].map((item) => ({
      item,
      unit: opUnit(oo.find((o) => o.item === item)!),
      qty: sum(
        oo.filter((o) => o.item === item),
        (o) => opQuantity(o),
      ),
    }));
  const resourceSummary = programs
    .filter((p) => p.status === "scheduled")
    .flatMap((p) => p.resourceSummaries || [])
    .filter((r) => selected(r.plant) && product(r.product));
  const resources = [...new Set(resourceSummary.map((r) => r.resource))].map(
    (res) => {
      const rr = resourceSummary.filter((r) => r.resource === res),
        pool = rr[0].pool;
      return {
        res,
        pool,
        plant: rr[0].plant,
        stage: Math.max(0, phase(pool)),
        count: new Set(rr.flatMap((r) => r.planningIds)).size,
        hours: sum(rr, (r) => r.hours),
        setup: sum(rr, (r) => r.setup),
        volumes: [...new Set(rr.map((r) => r.item))].map((item) => ({
          item,
          unit: ["M3", "T"].includes(
            d.item.find((i) => i.item === item)?.baseuom || "",
          )
            ? u
            : d.item.find((i) => i.item === item)?.baseuom || "ед.",
          qty: sum(
            rr.filter((r) => r.item === item),
            (r) => q(item, r.qty),
          ),
        })),
      };
    },
  );
  const summaryFor = (ids: Set<string>) => {
    const cc = campaigns.filter((c) => ids.has(c.id));
    return {
      qty: sum(cc, (c) => q(c.item, c.qty)),
      unplaced: sum(cc, (c) =>
        q(
          c.item,
          c.qty - (summaries.find((s) => s.id === c.id)?.scheduled || 0),
        ),
      ),
    };
  };
  const resourceRow = (r: (typeof resources)[number]) => {
    const capacity =
      sum(
        d.daily_calendar.filter(
          (x) =>
            x.scenario === w.scenario &&
            inPeriod(x.date, ui) &&
            x.res === r.pool,
        ),
        (x) =>
          Number(x.available_hours) *
          ((w.config.horizon === "year" || x.date.startsWith(w.config.month)) &&
          (w.config.plant === "ALL" || x.res.startsWith(w.config.plant + "_"))
            ? w.config.capacityFactor
            : 1),
      ) /
      Math.max(
        1,
        Number(
          d.capacity_model_notes.find((x) => x.res === r.pool)
            ?.equivalent_parallel_units,
        ) || 1,
      );
    const unplaced = summaryFor(
      new Set(
        resourceSummary
          .filter((x) => x.resource === r.res)
          .flatMap((x) => x.planningIds),
      ),
    ).unplaced;
    const rate = capacity ? (100 * r.hours) / capacity : 0;
    return `<div class="resource-tree-row"><span>${esc(d.res.find((x) => x.res === r.pool)?.resdescr || r.pool)}<small>${esc(r.res)}</small></span><b>${r.count} камп.</b><span>${r.volumes.map((v) => `${esc(d.item.find((i) => i.item === v.item)?.proddescr || v.item)}: ${fmt(v.qty)} ${v.unit}`).join("<br>")}</span><div class="resource-load"><i style="width:${Math.min(100, rate)}%"></i><strong>${fmt(rate, 1)}%</strong></div><small>${fmt(r.hours, 1)} ч · наладки ${fmt(r.setup, 1)} ч · не размещено ${fmt(unplaced)} ${u}</small></div>`;
  };
  const stageSections = phases
    .map(([title], stage) => {
      const rr = resources.filter(
        (r) => r.stage === stage && r.plant === current,
      );
      const oo = ops.filter(
        (o) => o.plant === current && phase(o.pool) === stage,
      );
      if (!rr.length) return "";
      return `<section class="panel production-stage"><div class="panel-head"><div><span class="eyebrow">ПЕРЕДЕЛ ${stage + 1} · ${esc(current)}</span><h2>${title}</h2><p>Только операции выбранного завода · подробный график рассчитан для ${[...new Set(ops.map((o) => o.start.slice(0, 7)))].map(month).join(", ") || "нераcсчитанного периода"}</p></div>${btn("Открыть Гант", "campaign-gantt", "outline", `data-id="${current}"`)}</div><div class="stage-metrics"><div><small>Кампании</small><strong>${new Set(resourceSummary.filter((r) => r.plant === current && phase(r.pool) === stage).flatMap((r) => r.planningIds)).size}</strong></div><div><small>Работа и наладки</small><strong>${fmt(
        sum(rr, (r) => r.hours),
        1,
      )} ч</strong></div><div><small>Переналадки</small><strong>${fmt(
        sum(rr, (r) => r.setup),
        1,
      )} ч</strong></div><div><small>Агрегаты</small><strong>${rr.length}</strong></div></div><div class="stage-process">${rr.map((r) => `<article><span>${esc(r.res)}</span><b>${esc(d.res.find((x) => x.res === r.pool)?.resdescr || r.pool)}</b><small>${r.count} кампаний · ${fmt(r.hours, 1)} ч</small></article>`).join('<span class="process-divider">→</span>')}</div>${chartPanel(
        "phase-" + stage,
        "Рабочие часы и переналадки по месяцам",
        "ч · сохранённые расчёты выбранного завода",
        monthlyChart(
          "phase-" + stage,
          title,
          "ч",
          [
            {
              name: "Работа и наладки",
              color: "#4769ff",
              values: Array.from({ length: 12 }, (_, i) => {
                const m = "2027-" + String(i + 1).padStart(2, "0");
                return validMonths.includes(m)
                  ? sum(
                      resourceSummary.filter(
                        (r) =>
                          r.plant === current &&
                          r.month === m &&
                          phase(r.pool) === stage,
                      ),
                      (r) => r.hours,
                    )
                  : null;
              }),
            },
            {
              name: "Переналадки",
              color: "#c68823",
              line: true,
              values: Array.from({ length: 12 }, (_, i) => {
                const m = "2027-" + String(i + 1).padStart(2, "0");
                return validMonths.includes(m)
                  ? sum(
                      resourceSummary.filter(
                        (r) =>
                          r.plant === current &&
                          r.month === m &&
                          phase(r.pool) === stage,
                      ),
                      (r) => r.setup,
                    )
                  : null;
              }),
            },
          ],
          selectedMonths(ui),
        ),
      )}${rr.map(resourceRow).join("")}<details><summary>Кампании и операции передела · ${oo.length}</summary><div class="table-wrap"><table>${th(["Кампания", "Ресурс", "Продукт / полуфабрикат", "Объём / единица", "Начало", "Окончание", "Наладка, ч"])}<tbody>${oo.map((o) => `<tr><td><button class="text-btn" data-action="planning-card" data-id="${esc(o.planningId)}">${esc(o.planningId)}</button></td><td>${esc(o.res)}</td><td>${esc(d.item.find((i) => i.item === o.item)?.proddescr || o.item)}</td><td>${fmt(opQuantity(o), 1)} ${esc(opUnit(o))}</td><td>${esc(o.start.replace("T", " "))}</td><td>${esc(o.end.replace("T", " "))}</td><td>${fmt(o.setup, 2)}</td></tr>`).join("")}</tbody></table></div></details></section>`;
    })
    .join("");
  return `<div class="kpis campaign-kpis">${kpi("Общий объём производства", fmt(total), u, `БП ${fmt(bpVolume)} ${u} · Δ ${fmt(total - bpVolume)} ${u} / ${bpVolume ? fmt((100 * (total - bpVolume)) / bpVolume, 1) : "—"}%`)}${kpi("Сформировано в кампании", fmt(formed), u, `Не сформировано ${fmt(Math.max(0, total - formed))} ${u} · ${fmt(total ? (100 * Math.max(0, total - formed)) / total : 0, 1)}%`)}${kpi("Размещено в графике", fmt(placed), u, complete ? `Не размещено ${fmt(Math.max(0, total - placed))} ${u}` : `Рассчитано месяцев ${validMonths.length} из ${selectedMonths(ui).length}`)}${kpi("Переналадки против БП", fmt(setup, 1), "ч", `БП ${fmt(bpHours)} ч · Δ ${fmt(setup - bpHours, 1)} ч / ${bpHours ? fmt((100 * (setup - bpHours)) / bpHours, 1) : "—"}%${complete ? "" : " · расчёт неполный"}`)}${kpi("Стоимость переналадок", fmt(setupCost / 1e6, 2), "млн ₽", `БП ${fmt(bpCost / 1e6, 2)} · Δ ${fmt((setupCost - bpCost) / 1e6, 2)} млн ₽ / ${bpCost ? fmt((100 * (setupCost - bpCost)) / bpCost, 1) : "—"}%${complete ? "" : " · расчёт неполный"}`)}</div><section class="panel"><div class="panel-head"><div><h2>Материальный поток периода</h2><p>Заказы и прогноз → потребность IBP → кампании → лоты → переделы → выпуск. Часы и количества берутся из связанных операций, не из самостоятельной схемы.</p></div></div><div class="material-ribbon">${[
    ["IBP", total, "#4769ff"],
    ["В кампаниях", formed, "#8055a7"],
    ["Размещено", placed, "#16998b"],
    ["Осталось разместить", Math.max(0, total - placed), "#c68823"],
  ]
    .map(
      ([label, value, color]) =>
        `<div style="--flow-color:${color}"><small>${label}</small><strong>${fmt(Number(value))} ${u}</strong><i style="width:${100 * Math.min(1, Number(value) / (total || 1))}%"></i></div>`,
    )
    .join("<span>→</span>")}</div><div class="stage-flow-grid">${phases
    .map(([title], i) => {
      const rr = resources.filter((r) => r.stage === i);
      return `<div style="--stage-color:${["#4769ff", "#8055a7", "#ad5e81", "#16998b", "#bc8534", "#537a55", "#416ea0"][i]}"><small>0${i + 1}</small><b>${title}</b><strong>${rr.length} агрегатов</strong><span>${fmt(
        sum(rr, (r) => r.hours),
        1,
      )} ч · ${fmt(
        sum(rr, (r) => r.setup),
        1,
      )} ч наладок</span></div>`;
    })
    .join(
      "",
    )}</div><p class="panel-note">Количество на разных переделах не складывается: один выпуск проходит несколько ресурсов. Нерассчитанные месяцы не считаются выполненными. БП наладок для группы — доля фиксированного БП по объёму в эквивалентных м³; фактическая стоимость — по ставкам ресурсов.</p></section><section class="panel"><div class="panel-head"><div><h2>Кампании по заводам и ресурсам</h2><p>Плоское дерево · завод → передел → агрегат. Число уникальных кампаний и объём указаны на ресурсе; между переделами не суммируются.</p></div></div><div class="resource-tree">${plants
    .map(
      (p) =>
        `<details open><summary><b>${esc(p.locdescr.replace("Свеза ", ""))}</b><span>${new Set(resourceSummary.filter((r) => r.plant === p.loc).flatMap((r) => r.planningIds)).size} кампаний</span></summary>${
          phases
            .map(([title], stage) => {
              const rr = resources.filter(
                (r) => r.plant === p.loc && r.stage === stage,
              );
              return rr.length
                ? `<details class="resource-tree-stage"><summary>${title} · ${rr.length} агрегатов · ${new Set(resourceSummary.filter((r) => r.plant === p.loc && phase(r.pool) === stage).flatMap((r) => r.planningIds)).size} камп. · ${fmt(
                    sum(rr, (r) => r.hours),
                    1,
                  )} ч / наладки ${fmt(
                    sum(rr, (r) => r.setup),
                    1,
                  )} ч</summary>${rr.map(resourceRow).join("")}</details>`
                : "";
            })
            .join("") ||
          '<p class="panel-note">Нет операций в рассчитанном месяце. Откройте один месяц и разместите программу.</p>'
        }</details>`,
    )
    .join(
      "",
    )}</div></section><section class="panel campaign-local"><div><h2>Производственные переделы и загрузка агрегатов</h2><p>Локальный выбор влияет только на подробные переделы ниже. Верхняя сводка — общий выбранный контур заводов.</p></div><label>Завод детализации<select id="campaign-plant">${plants.map((p) => `<option value="${p.loc}" ${p.loc === current ? "selected" : ""}>${esc(p.locdescr.replace("Свеза ", ""))}</option>`).join("")}</select></label></section>${stageSections || '<section class="panel"><p>Нет размещённых операций выбранного завода. Откройте один месяц и выполните предпросмотр размещения в реестре управления.</p></section>'}`;
}
