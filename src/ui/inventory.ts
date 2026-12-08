import { inventoryMetrics, coverageBand } from "../model/inventory-metrics";
import { productTree } from "./product-tree";
import { materialStockNorm } from "../model/inventory-norm";
import { stockIndicator } from "./variance";
import type { Context } from "./context";
import {
  selectedMonths,
  lastPeriod,
  firstPeriod,
  inPeriod,
  periodDays,
} from "../model/selection";
import { subgroup } from "../model/presentation";
import { inventoryAging, inventoryPrice } from "../model/inventory-analytics";
import { budgetPlan } from "../model/business-plan";
import { sum } from "../model/types";
import { monthlyChart, chartPanel } from "./charts";
import { esc, fmt, month, th, groupNames } from "./helpers";
export function inventoryScreen(c: Context) {
  const { d, w, ui } = c,
    p = w.plan!,
    bp = budgetPlan(d)!;
  const level = "subgroup" as string,
    echelon = ui.stockEchelon || "all",
    location = ui.stockLocation || "ALL";
  const item = (id: string) => d.item.find((i) => i.item === id);
  const eligible = (r: (typeof p.materials)[number]) =>
    (ui.plant === "ALL" ||
      r.loc.startsWith(ui.plant + "_") ||
      r.loc.startsWith("W_")) &&
    (ui.group === "ALL" || item(r.item)?.itemgroup === ui.group) &&
    (echelon === "all" ||
      (echelon === "dc" ? r.loc.startsWith("W_") : r.loc.endsWith("_FG"))) &&
    (location === "ALL" || r.loc === location) &&
    item(r.item)?.itemtype === "FG";
  const all = p.materials.filter(eligible),
    rows = all.filter((r) => inPeriod(r.month, ui));
  const locations = [
    ...new Set(
      p.materials
        .filter((r) => item(r.item)?.itemtype === "FG")
        .map((r) => r.loc),
    ),
  ];
  const name = (r: (typeof rows)[number]) =>
    level === "sku"
      ? item(r.item)?.proddescr || r.item
      : level === "location"
        ? d.loc.find((l) => l.loc === r.loc)?.locdescr || r.loc
        : level === "subgroup"
          ? subgroup(d, r.item)
          : groupNames[item(r.item)?.itemgroup || ""] || "Продукция";
  const agingRows = rows.filter(
    (r) => ui.agingItems === undefined || ui.agingItems.includes(r.item),
  );
  const groups = [...new Set(agingRows.map(name))];
  const agingTree = productTree(
    { ...c, ui: { ...ui, items: ui.agingItems } },
    true,
  )
    .replaceAll("data-sku-set", "data-aging-set")
    .replaceAll("data-sku=", "data-aging-sku=")
    .replaceAll("data-product-branch", "data-aging-branch")
    .replace("Продукция ·", "Фильтр таблицы ·");
  const u = ui.analyticsUnit === "T" ? "т" : "м³",
    months = selectedMonths(ui),
    age = inventoryAging(p);
  const end = rows.filter((r) => r.month === lastPeriod(ui)),
    start = rows.filter((r) => r.month === firstPeriod(ui));
  const stock = sum(end, (r) => r.closing),
    avg = sum(rows, (r) => (r.opening + r.closing) / 2) / months.length,
    flow =
      echelon === "all" && location === "ALL"
        ? sum(
            p.allocations.filter(
              (a) =>
                inPeriod(a.month, ui) &&
                (ui.plant === "ALL" || a.plant === ui.plant) &&
                end.some((e) => e.item === a.item),
            ),
            (a) => a.qty,
          )
        : sum(rows, (r) => r.consumed),
    dio = flow ? (avg / flow) * periodDays(ui) : null;
  const obsolete = sum(
      age.filter(
        (r) =>
          r.month === lastPeriod(ui) &&
          end.some((e) => e.loc === r.loc && e.item === r.item),
      ),
      (r) => r.obsolete,
    ),
    slow = sum(
      age.filter(
        (r) =>
          r.month === lastPeriod(ui) &&
          end.some((e) => e.loc === r.loc && e.item === r.item),
      ),
      (r) => r.slow,
    );
  const controls = `${productTree(c)}<div class="inventory-controls"><label>Эшелон<select id="stock-echelon">${[
    ["all", "Вся сеть"],
    ["plant", "Склады заводов"],
    ["dc", "Распределительные центры"],
  ]
    .map(
      ([v, l]) =>
        `<option value="${v}" ${echelon === v ? "selected" : ""}>${l}</option>`,
    )
    .join(
      "",
    )}</select></label><label>Объект<select id="stock-location"><option value="ALL">Все объекты</option>${locations.map((loc) => `<option value="${loc}" ${location === loc ? "selected" : ""}>${esc(d.loc.find((l) => l.loc === loc)?.locdescr || loc)}</option>`).join("")}</select></label></div>`;
  const monthly = (m: string, field: "closing" | "consumed") =>
    sum(
      all.filter((r) => r.month === m),
      (r) => r[field],
    );
  let html = `<div class="panel-head"><div><h2>Запасы и покрытие</h2><p>Готовая продукция · заводы и РЦ · страховой запас входит в остаток, но не является свободным ATP. При выборе заводов доля общего запаса РЦ распределяется пропорционально их потокам за горизонт.</p></div></div>${controls}<div class="inventory-chart-pair">${chartPanel(
    "inventory-dynamics",
    "Запас против БП",
    "Остаток на конец каждого месяца · " + u,
    monthlyChart(
      "stock-dynamic",
      "Запас и БП",
      u,
      [
        {
          name: "БП",
          color: "#94a3b8",
          dashed: true,
          values: Array.from({ length: 12 }, (_, i) =>
            sum(
              bp.materials.filter(
                (r) =>
                  eligible(r) &&
                  r.month === `2027-${String(i + 1).padStart(2, "0")}`,
              ),
              (r) => r.closing,
            ),
          ),
        },
        {
          name: "Текущая версия",
          color: "#4769ff",
          values: Array.from({ length: 12 }, (_, i) =>
            monthly(`2027-${String(i + 1).padStart(2, "0")}`, "closing"),
          ),
        },
      ],
      months,
    ),
  )}${turnoverComparison(c, eligible)}</div><section class="panel inventory-aging" id="inventory-aging"><div class="panel-head"><h3>Оборачиваемость запасов и неликвиды · на конец ${month(lastPeriod(ui))}</h3></div><p class="panel-note">DIO за выбранный период = среднемесячный запас / среднесуточный расход всего периода, не среднее месячных DIO. FIFO-оценка возраста. Движения программы снижения старых запасов отражены отдельно; остатки не омолаживаются.</p><div class="aging-tree">${agingTree}<button data-action="aging-all" class="btn subtle">Выбрать всё</button><button data-action="aging-none" class="btn subtle">Очистить всё</button></div><div class="table-wrap"><table>${th(["Подгруппа", "Конечный запас · " + u, "Δ запаса к БП", "Норматив / Δ", "Оборотов / год", "Δ оборотов к БП", "DIO · дней", "Возрастная структура · " + u, "Риск"])}<tbody>${groups
    .map((g) => {
      const rr = end.filter(
          (r) =>
            name(r) === g &&
            (ui.agingItems === undefined || ui.agingItems.includes(r.item)),
        ),
        balance = agingRows.filter((r) => name(r) === g),
        average =
          sum(balance, (r) => (r.opening + r.closing) / 2) / months.length;
      const aging = age.filter(
        (a) =>
          a.month === lastPeriod(ui) &&
          rr.some((r) => r.loc === a.loc && r.item === a.item),
      );
      const slow = sum(aging, (a) => a.slow),
        obsolete = sum(aging, (a) => a.obsolete),
        total = sum(rr, (r) => r.closing);
      const out =
        echelon === "all" && location === "ALL"
          ? sum(
              p.allocations.filter(
                (a) =>
                  inPeriod(a.month, ui) &&
                  balance.some((r) => r.item === a.item),
              ),
              (a) => a.qty,
            )
          : sum(balance, (r) => r.consumed);
      const budgetRows = bp.materials.filter(
        (r) =>
          eligible(r) &&
          inPeriod(r.month, ui) &&
          name(r) === g &&
          (ui.agingItems === undefined || ui.agingItems.includes(r.item)),
      );
      const budgetEnd = sum(
        budgetRows.filter((r) => r.month === lastPeriod(ui)),
        (r) => r.closing,
      );
      const budgetAvg =
        sum(budgetRows, (r) => (r.opening + r.closing) / 2) / months.length;
      const budgetOut =
        echelon === "all" && location === "ALL"
          ? sum(
              bp.allocations.filter(
                (a) =>
                  inPeriod(a.month, ui) &&
                  balance.some((r) => r.item === a.item),
              ),
              (a) => a.qty,
            )
          : sum(budgetRows, (r) => r.consumed);
      const turnover = average
          ? ((out / average) * 365) / periodDays(ui)
          : null,
        budgetTurnover = budgetAvg
          ? ((budgetOut / budgetAvg) * 365) / periodDays(ui)
          : null;
      const policies = rr.map((r) =>
        d.inventory_policy?.find(
          (x) => x.month === r.month && x.loc === r.loc && x.item === r.item,
        ),
      );
      const norm =
        rr.length &&
        policies.every(
          (p) =>
            p &&
            p.target_qty?.trim() !== "" &&
            Number.isFinite(Number(p.target_qty)),
        )
          ? sum(policies, (p) => Number(p!.norm_target_qty ?? p!.target_qty))
          : null;
      const delta = total - budgetEnd,
        deltaTurnover =
          turnover !== null && budgetTurnover !== null
            ? turnover - budgetTurnover
            : null;
      const risks = [
        ...(obsolete > 0.01 ? ["Возраст >180 дней"] : []),
        ...(slow > 0.01 ? ["Медленный запас"] : []),
        ...(turnover !== null &&
        budgetTurnover !== null &&
        turnover < budgetTurnover * 0.9
          ? ["Оборачиваемость ниже БП"]
          : []),
        ...(norm !== null && total < norm * 0.9 ? ["Ниже норматива"] : []),
        ...(norm !== null && total > norm * 1.2 ? ["Избыточный запас"] : []),
      ];
      const riskClass =
        obsolete > 0.01 || (norm !== null && total < norm * 0.9)
          ? "risk-high"
          : risks.length
            ? "risk-watch"
            : "risk-ok";
      const deltaCell = (
        v: number | null,
        base: number | null,
        unit: string,
      ) =>
        v === null
          ? "Нет базы"
          : `<span class="variance-pill ${v > 0.001 ? "delta-up" : v < -0.001 ? "delta-down" : "delta-flat"}">${v >= 0 ? "+" : ""}${fmt(v, 1)} ${unit}</span><small>${base !== null && base > 0 ? `${fmt((100 * v) / base, 1)}%` : "% не рассчитывается"}</small>`;
      return `<tr class="${riskClass}"><th scope="row">${esc(g)}</th><td><strong>${fmt(total, 1)}</strong><small>БП ${fmt(budgetEnd, 1)} · средний ${fmt(average, 1)}</small></td><td>${deltaCell(delta, budgetEnd, u)}</td><td>${stockIndicator(total, norm, u)}</td><td><strong>${turnover === null ? "—" : fmt(turnover, 1)}</strong><small>БП ${budgetTurnover === null ? "—" : fmt(budgetTurnover, 1)}</small></td><td>${deltaCell(deltaTurnover, budgetTurnover, "раз/год")}</td><td>${out ? fmt((average / out) * periodDays(ui), 1) : "Нет расхода"}</td><td><div class="age-composition" aria-label="До 90 дней ${fmt(Math.max(0, total - slow - obsolete), 1)}, 91–180 дней ${fmt(slow, 1)}, свыше 180 дней ${fmt(obsolete, 1)}">${[
        [Math.max(0, total - slow - obsolete), "fresh"],
        [slow, "slow"],
        [obsolete, "obsolete"],
      ]
        .map(
          ([value, cls]) =>
            `<i class="${cls}" style="width:${total ? (100 * Number(value)) / total : 0}%"></i>`,
        )
        .join(
          "",
        )}</div><small><span class="age-fresh">До 90: ${fmt(Math.max(0, total - slow - obsolete), 1)}</span> · <span class="age-slow">91–180: ${fmt(slow, 1)}</span> · <span class="age-obsolete">&gt;180: ${fmt(obsolete, 1)}</span></small></td><td><span class="risk-badge ${riskClass}">${risks.length ? esc(risks.join(" · ")) : norm === null ? "Норматив не задан" : "В пределах норматива"}</span></td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div></section><div class="kpis"><div class="kpi"><div class="kpi-label">Конечный запас</div><div class="kpi-value">${fmt(stock)}<small>${u}</small></div><p>На конец ${month(lastPeriod(ui))}</p></div><div class="kpi"><div class="kpi-label">Дни запаса · DIO</div><div class="kpi-value">${dio === null ? "—" : fmt(dio, 1)}<small>дней</small></div><p>Среднемесячный запас / внешний расход за день</p></div><div class="kpi"><div class="kpi-label">Оборачиваемость</div><div class="kpi-value">${avg ? fmt(((flow / avg) * 365) / periodDays(ui), 1) : "—"}<small>раз / год</small></div><p>Годовой эквивалент · внутренние перемещения не удваиваются</p></div><div class="kpi"><div class="kpi-label">Медленные / неликвиды</div><div class="kpi-value">${fmt(slow)} / ${fmt(obsolete)}<small>${u}</small></div><p>На конец ${month(lastPeriod(ui))}, не на сегодня · FIFO 91–180 / &gt;180 дней · оценка неликвидов ${fmt(
    sum(
      age.filter(
        (r) =>
          r.month === lastPeriod(ui) &&
          end.some((e) => e.loc === r.loc && e.item === r.item),
      ),
      (r) => r.obsolete * inventoryPrice(d, r.item),
    ) / 1e6,
    2,
  )} млн ₽</p></div></div><h3>Тепловая карта покрытия · ${level === "sku" ? "SKU" : level === "location" ? "склады" : "продуктовые направления"} × месяцы</h3><p class="panel-note">DIO = средний запас / среднесуточный расход месяца; та же формула, что в таблице оборачиваемости. Красный — ниже 3 дней, зелёный — 3–12, янтарный — выше 12. Отсутствие расхода выделено отдельно.</p><div class="table-wrap"><table class="coverage-heatmap" data-no-selection>${th(["Разрез", ...months.map(month)])}<tbody>${[
    ...new Set(rows.map(name)),
  ]
    .map(
      (g) =>
        `<tr><th scope="row">${esc(g)}</th>${months
          .map((m) => {
            const rr = rows.filter((r) => name(r) === g && r.month === m),
              closing = sum(rr, (r) => r.closing),
              v = inventoryMetrics(
                p,
                rr,
                [m],
                echelon === "all" && location === "ALL",
              ).dio;
            return `<td><span class="heat-cell ${coverageBand(v)}" title="${esc(g)} · ${month(m)} · запас ${fmt(closing)} ${u}">${v === null ? "Нет расхода" : fmt(v, 1)}</span></td>`;
          })
          .join("")}</tr>`,
    )
    .join(
      "",
    )}</tbody></table></div><h3>Помесячный баланс и страховой запас</h3><div class="table-wrap"><table>${th(["Месяц", "Объект", "Подгруппа / SKU", "Начальный", "Поступило", "Произведено", "Расход", "Конечный, " + u, "Страховой, " + u, "Выбытие программы", "Возраст >180 дней"])}<tbody>${rows
    .filter(
      (r) =>
        r.opening + r.receipts + r.produced + r.consumed + r.closing > 0.01,
    )
    .map((r) => {
      const policy = d.inventory_policy?.find(
        (x) => x.month === r.month && x.loc === r.loc && x.item === r.item,
      );
      const a = age.find(
        (x) => x.month === r.month && x.loc === r.loc && x.item === r.item,
      );
      return `<tr><td>${month(r.month)}</td><td>${esc(d.loc.find((l) => l.loc === r.loc)?.locdescr || r.loc)}</td><td>${esc(subgroup(d, r.item))}<small>${esc(item(r.item)?.proddescr)}</small></td><td>${fmt(r.opening, 1)}</td><td>${fmt(r.receipts, 1)}</td><td>${fmt(r.produced, 1)}</td><td>${fmt(r.consumed, 1)}</td><td>${stockIndicator(r.closing, policy ? Number(policy.norm_target_qty ?? policy.target_qty) : null, u)}</td><td>${policy ? stockIndicator(Number(policy.safety_qty), Number(policy.norm_safety_qty ?? policy.safety_qty), u) : "—"}</td><td>${fmt(r.clearance || 0, 1)}</td><td>${fmt(a?.obsolete || 0, 1)}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div><details open class="subsection material-aging"><summary>Сырьё и НЗП · материальные единицы показаны отдельно</summary><p class="panel-note">Учебный норматив по расходу следующего передела: древесина 10 дней; покупные материалы 15; полуфабрикаты 3; межоперационный НЗП 1. Цвет — отклонение, не списание. При нулевом расходе процент не рассчитывается.</p><div class="table-wrap"><table>${th(["Месяц", "Склад", "Материал", "Ед.", "Конечный / БП", "Δ к БП", "Норматив / Δ", "Оборотов / год", "DIO · дней", "Возраст 0–90 / 91–180 / >180", "Риск"])}<tbody>${p.materials
    .filter(
      (r) =>
        inPeriod(r.month, ui) &&
        item(r.item)?.itemtype !== "FG" &&
        (ui.plant === "ALL" || r.loc.startsWith(ui.plant + "_")),
    )
    .map((r) => {
      const n = materialStockNorm(d, r);
      const base = bp.materials.find(
        (x) => x.month === r.month && x.loc === r.loc && x.item === r.item,
      )?.closing;
      const met = inventoryMetrics(p, [r], [r.month], false),
        aged = age.find(
          (x) => x.month === r.month && x.loc === r.loc && x.item === r.item,
        );
      return `<tr><td>${month(r.month)}</td><td>${esc(r.loc)}</td><td>${esc(item(r.item)?.proddescr || r.item)}</td><td>${esc(r.unit)}</td><td>${fmt(r.closing, 1)}<small>БП ${base === undefined ? "—" : fmt(base, 1)}</small></td><td>${base === undefined ? "Нет базы" : (r.closing - base >= 0 ? "+" : "") + fmt(r.closing - base, 1)}</td><td><span class="material-norm">${stockIndicator(r.closing, n.norm, r.unit)}<small>Δ ${n.delta >= 0 ? "+" : ""}${fmt(n.delta, 1)} ${esc(r.unit)}</small></span></td><td>${met.turnover === null ? "—" : fmt(met.turnover, 1)}</td><td>${met.dio === null ? "Нет расхода" : fmt(met.dio, 1)}</td><td>${fmt(aged?.fresh || 0, 1)} / ${fmt(aged?.slow || 0, 1)} / ${fmt(aged?.obsolete || 0, 1)}</td><td>${aged?.obsolete ? "Возраст >180 дней" : n.delta < 0 ? "Ниже нормы" : "В пределах / выше нормы"}</td></tr>`;
    })
    .join("")}</tbody></table></div></details>`;
  const kpiStart = html.indexOf('<div class="kpis">'),
    heatStart = html.indexOf("<h3>Тепловая карта"),
    balanceStart = html.indexOf("<h3>Помесячный баланс"),
    agingStart = html.indexOf('<section class="panel inventory-aging"'),
    chartsStart = html.indexOf('<div class="inventory-chart-pair">');
  const kpis = html.slice(kpiStart, heatStart),
    heat = html.slice(heatStart, balanceStart),
    aging = html.slice(agingStart, kpiStart);
  html =
    html.slice(0, chartsStart) +
    kpis +
    html.slice(chartsStart, agingStart) +
    heat +
    aging +
    html.slice(balanceStart);
  const actions = (p.stockActions || []).filter(
    (a) =>
      inPeriod(a.month, ui) &&
      eligible({
        ...a,
        unit: u,
        opening: 0,
        receipts: 0,
        produced: 0,
        consumed: 0,
        closing: 0,
      }),
  );
  const ledger = actions.length
    ? `<details class="subsection stock-program"><summary>Программа снижения старых запасов · движения и экономика</summary><p>Учебная программа: 60% выбывающего объёма реализуется по 70% балансовой стоимости, 40% списывается. Пополнение до целевого остатка с апреля — отдельная внешняя закупка. Эти потоки не являются клиентскими заказами и не увеличивают их покрытие.</p><p>Выручка от уценки ${fmt(sum(actions, (a) => a.proceeds) / 1e6, 2)} млн ₽; балансовые потери и закупки ${fmt(sum(actions, (a) => a.cost) / 1e6, 2)} млн ₽. Показаны отдельно от МД клиентских заказов.</p><div class="table-wrap"><table>${th(["Месяц", "Объект / SKU", "Продано", "Списано", "Внешнее пополнение", "Выручка, млн ₽", "Балансовая стоимость выбытия + закупки, млн ₽"])}<tbody>${actions.map((a) => `<tr><td>${month(a.month)}</td><td>${esc(a.loc)} / ${esc(a.item)}</td><td>${fmt(a.sold, 1)}</td><td>${fmt(a.writtenOff, 1)}</td><td>${fmt(a.receipt, 1)}</td><td>${fmt(a.proceeds / 1e6, 3)}</td><td>${fmt(a.cost / 1e6, 3)}</td></tr>`).join("")}</tbody></table></div></details>`
    : "";
  html = html.replace(
    "<h3>Помесячный баланс",
    ledger + "<h3>Помесячный баланс",
  );
  return html;
}

function turnoverComparison(
  c: Context,
  materialEligible: (
    r: NonNullable<Context["w"]["plan"]>["materials"][number],
  ) => boolean,
) {
  const { d, w, ui } = c,
    year = ui.turnoverYear || "2027";
  const eligible = (r: { item: string; plant: string }) =>
    (ui.plant === "ALL" || r.plant === ui.plant) &&
    (!ui.plants?.length || ui.plants.includes(r.plant)) &&
    (!ui.items?.length || ui.items.includes(r.item)) &&
    (ui.group === "ALL" ||
      d.item.find((i) => i.item === r.item)?.itemgroup === ui.group);
  const historical = (table: string) =>
    Array.from({ length: 12 }, (_, i) => {
      const m = `2026-${String(i + 1).padStart(2, "0")}`;
      const rows = (
        d[
          table === "historical_budget"
            ? "historical_inventory_budget"
            : "historical_inventory_actual"
        ] || []
      ).filter((r) => r.month === m && materialEligible(r as any));
      const average = sum(
        rows,
        (r) => (Number(r.opening) + Number(r.closing)) / 2,
      );
      const network =
        (ui.stockEchelon || "all") === "all" &&
        (ui.stockLocation || "ALL") === "ALL";
      const flow = network
        ? sum(
            d[table].filter((r) => r.month === m && eligible(r as any)),
            (r) => Number(r.shipments),
          )
        : sum(rows, (r) => Number(r.consumed));
      return average > 0
        ? ((flow / average) * 365) / new Date(2026, i + 1, 0).getDate()
        : null;
    });
  const metric = (plan: NonNullable<Context["w"]["plan"]>, m: string) =>
    inventoryMetrics(
      plan,
      plan.materials.filter(materialEligible),
      [m],
      (ui.stockEchelon || "all") === "all" &&
        (ui.stockLocation || "ALL") === "ALL",
    ).turnover;
  const planned = Array.from({ length: 12 }, (_, i) =>
    metric(w.plan!, `2027-${String(i + 1).padStart(2, "0")}`),
  );
  const bp =
    year === "2026"
      ? historical("historical_budget")
      : Array.from({ length: 12 }, (_, i) =>
          metric(budgetPlan(d)!, `2027-${String(i + 1).padStart(2, "0")}`),
        );
  return `<section class="panel turnover-comparison"><div class="panel-head"><div><h3>Оборачиваемость по месяцам · ${year}</h3><p>Расход выбранных объектов / средний запас × 365 / дни месяца. Учебные данные; нулевой запас — нет значения. БП РЦ и детализация 2026 — учебные оценки по потокам и целевым дням запаса.</p></div><label>Сравнение<select id="turnover-year"><option value="2027" ${year === "2027" ? "selected" : ""}>2027 · план / БП</option><option value="2026" ${year === "2026" ? "selected" : ""}>2026 · учебный факт / БП</option></select></label></div>${monthlyChart(
    "monthly-turnover",
    "Оборачиваемость " + year,
    "оборотов/год",
    [
      {
        name: year === "2026" ? "Учебный факт 2026" : "План 2027",
        values: year === "2026" ? historical("historical_actual") : planned,
        color: "#4769ff",
        line: true,
      },
      {
        name: "БП " + year,
        values: bp,
        color: "#b5791f",
        line: true,
        dashed: true,
      },
    ],
    selectedMonths(ui),
    true,
  )}</section>`;
}
