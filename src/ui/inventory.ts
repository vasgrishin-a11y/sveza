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
  const level = ui.stockLevel || "subgroup",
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
  const groups = [...new Set(rows.map(name))];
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
  const controls = `<div class="chip-list">${[
    ["group", "Группы"],
    ["subgroup", "Подгруппы"],
    ["sku", "SKU"],
  ]
    .map(
      ([id, l]) =>
        `<button data-action="stock-level" data-id="${id}" aria-pressed="${level === id}">${l}</button>`,
    )
    .join(
      "",
    )}</div><div class="inventory-controls"><label>Детализация<select id="stock-level">${[
    ["group", "Группы"],
    ["subgroup", "Подгруппы"],
    ["location", "Склады"],
    ["sku", "SKU"],
  ]
    .map(
      ([v, l]) =>
        `<option value="${v}" ${level === v ? "selected" : ""}>${l}</option>`,
    )
    .join("")}</select></label><label>Эшелон<select id="stock-echelon">${[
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
  return `<div class="panel-head"><div><h2>Запасы и покрытие</h2><p>Готовая продукция · заводы и РЦ · страховой запас входит в остаток, но не является свободным ATP. При выборе заводов доля общего запаса РЦ распределяется пропорционально их потокам за горизонт.</p></div></div>${controls}<div class="kpis"><div class="kpi"><div class="kpi-label">Конечный запас</div><div class="kpi-value">${fmt(stock)}<small>${u}</small></div><p>На конец ${month(lastPeriod(ui))}</p></div><div class="kpi"><div class="kpi-label">Дни запаса · DIO</div><div class="kpi-value">${dio === null ? "—" : fmt(dio, 1)}<small>дней</small></div><p>Среднемесячный запас / внешний расход за день</p></div><div class="kpi"><div class="kpi-label">Оборачиваемость</div><div class="kpi-value">${avg ? fmt(((flow / avg) * 365) / periodDays(ui), 1) : "—"}<small>раз / год</small></div><p>Годовой эквивалент · внутренние перемещения не удваиваются</p></div><div class="kpi"><div class="kpi-label">Медленные / неликвиды</div><div class="kpi-value">${fmt(slow)} / ${fmt(obsolete)}<small>${u}</small></div><p>FIFO · 91–180 / &gt;180 дней · оценка неликвидов ${fmt(
    sum(
      age.filter(
        (r) =>
          r.month === lastPeriod(ui) &&
          end.some((e) => e.loc === r.loc && e.item === r.item),
      ),
      (r) => r.obsolete * inventoryPrice(d, r.item),
    ) / 1e6,
    2,
  )} млн ₽</p></div></div><div class="analytics-grid">${chartPanel(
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
  )}${chartPanel(
    "inventory-aging",
    "Оборачиваемость запасов и неликвиды",
    "Возраст остатков по FIFO · " + u,
    monthlyChart(
      "inventory-obsolete",
      "Неликвиды по месяцам",
      u,
      [
        {
          name: "91–180 дней",
          color: "#b5791f",
          values: Array.from({ length: 12 }, (_, i) =>
            sum(
              age.filter(
                (a) =>
                  a.month === `2027-${String(i + 1).padStart(2, "0")}` &&
                  all.some((r) => r.loc === a.loc && r.item === a.item),
              ),
              (a) => a.slow,
            ),
          ),
        },
        {
          name: "Более 180 дней",
          color: "#bd3659",
          values: Array.from({ length: 12 }, (_, i) =>
            sum(
              age.filter(
                (a) =>
                  a.month === `2027-${String(i + 1).padStart(2, "0")}` &&
                  all.some((r) => r.loc === a.loc && r.item === a.item),
              ),
              (a) => a.obsolete,
            ),
          ),
        },
      ],
      months,
      true,
    ) +
      `<div class="aging-bars">${groups
        .map((g) => {
          const rr = end.filter((r) => name(r) === g),
            total = sum(rr, (r) => r.closing),
            aged = age.filter(
              (a) =>
                a.month === lastPeriod(ui) &&
                rr.some((r) => r.loc === a.loc && r.item === a.item),
            ),
            slow = sum(aged, (a) => a.slow),
            obsolete = sum(aged, (a) => a.obsolete);
          const balance = rows.filter((r) => name(r) === g),
            average =
              sum(balance, (r) => (r.opening + r.closing) / 2) / months.length;
          // Network uses external shipments; a single echelon/object uses its own outflow.
          const flow =
            echelon === "all" && location === "ALL"
              ? sum(
                  p.allocations.filter(
                    (a) =>
                      inPeriod(a.month, ui) &&
                      (ui.plant === "ALL" || a.plant === ui.plant) &&
                      balance.some((r) => r.item === a.item),
                  ),
                  (a) => a.qty,
                )
              : sum(balance, (r) => r.consumed);
          return `<section><h4>${esc(g)}<small> · ${average ? fmt(((flow / average) * 365) / periodDays(ui), 1) : "—"} оборотов/год · ${flow ? fmt((average / flow) * periodDays(ui), 1) : "—"} дней запаса</small></h4>${[
            ["До 90 дней", Math.max(0, total - slow - obsolete), "#16998b"],
            ["91–180 дней", slow, "#c68823"],
            ["Более 180 дней", obsolete, "#cc486a"],
          ]
            .map(
              ([l, v, color]) =>
                `<div><b>${l}</b><i style="width:${(100 * Number(v)) / (total || 1)}%;background:${color}"></i><strong>${fmt(Number(v), 1)} ${u}</strong></div>`,
            )
            .join("")}</section>`;
        })
        .join(
          "",
        )}</div><p class="panel-note">Начальные когорты учебного остатка: 65% свежие, 25% — 90 дней, 10% — 180 дней. Далее возраст и выбытие пересчитываются помесячно, а не задаются процентом на графике.</p>`,
  )}</div>${turnoverComparison(c)}<h3>Тепловая карта покрытия · ${level === "sku" ? "SKU" : level === "location" ? "склады" : "продуктовые направления"} × месяцы</h3><p class="panel-note">Покрытие = конечный остаток / среднесуточный расход месяца. Красный — ниже 3 дней, зелёный — 3–12, янтарный — выше 12. Отсутствие расхода выделено отдельно.</p><div class="table-wrap"><table class="coverage-heatmap" data-no-selection>${th(["Разрез", ...months.map(month)])}<tbody>${groups
    .map(
      (g) =>
        `<tr><th scope="row">${esc(g)}</th>${months
          .map((m) => {
            const rr = rows.filter((r) => name(r) === g && r.month === m),
              cons = sum(rr, (r) => r.consumed),
              closing = sum(rr, (r) => r.closing),
              days = new Date(2027, Number(m.slice(5)), 0).getDate(),
              v = cons ? (closing / cons) * days : null;
            return `<td><span class="heat-cell ${v === null ? "" : v < 3 ? "low" : v > 12 ? "high" : "normal"}" title="${esc(g)} · ${month(m)} · запас ${fmt(closing)} ${u}">${v === null ? "Нет расхода" : fmt(v, 1)}</span></td>`;
          })
          .join("")}</tr>`,
    )
    .join(
      "",
    )}</tbody></table></div><h3>Помесячный баланс и страховой запас</h3><div class="table-wrap"><table>${th(["Месяц", "Объект", "Подгруппа / SKU", "Начальный", "Поступило", "Произведено", "Расход", "Конечный, " + u, "Страховой, " + u, "Возраст >180 дней"])}<tbody>${rows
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
      return `<tr><td>${month(r.month)}</td><td>${esc(d.loc.find((l) => l.loc === r.loc)?.locdescr || r.loc)}</td><td>${esc(subgroup(d, r.item))}<small>${esc(item(r.item)?.proddescr)}</small></td><td>${fmt(r.opening, 1)}</td><td>${fmt(r.receipts, 1)}</td><td>${fmt(r.produced, 1)}</td><td>${fmt(r.consumed, 1)}</td><td>${stockIndicator(r.closing, policy ? Number(policy.target_qty) : null, u)}</td><td>${policy ? stockIndicator(Number(policy.safety_qty), Number(policy.norm_safety_qty ?? policy.safety_qty), u) : "—"}</td><td>${fmt(a?.obsolete || 0, 1)}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div><details class="subsection"><summary>Сырьё и НЗП · материальные единицы показаны отдельно</summary><div class="table-wrap"><table>${th(["Месяц", "Склад", "Материал", "Ед.", "Начальный", "Поступило", "Произведено", "Расход", "Конечный"])}<tbody>${p.materials
    .filter(
      (r) =>
        inPeriod(r.month, ui) &&
        item(r.item)?.itemtype !== "FG" &&
        (ui.plant === "ALL" || r.loc.startsWith(ui.plant + "_")),
    )
    .map(
      (r) =>
        `<tr><td>${month(r.month)}</td><td>${esc(r.loc)}</td><td>${esc(item(r.item)?.proddescr || r.item)}</td><td>${esc(r.unit)}</td><td>${fmt(r.opening, 1)}</td><td>${fmt(r.receipts, 1)}</td><td>${fmt(r.produced, 1)}</td><td>${fmt(r.consumed, 1)}</td><td>${fmt(r.closing, 1)}</td></tr>`,
    )
    .join("")}</tbody></table></div></details>`;
}

function turnoverComparison(c: Context) {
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
      const m = year + "-" + String(i + 1).padStart(2, "0"),
        rows = d[table].filter((r) => r.month === m && eligible(r as any));
      const avg = sum(rows, (r) => (Number(r.opening) + Number(r.closing)) / 2),
        flow = sum(rows, (r) => Number(r.shipments));
      return avg > 0
        ? ((flow / avg) * 365) / new Date(Number(year), i + 1, 0).getDate()
        : null;
    });
  const planned = Array.from({ length: 12 }, (_, i) => {
    const rows = w.plan!.rows.filter(
      (r) =>
        r.month === `2027-${String(i + 1).padStart(2, "0")}` && eligible(r),
    );
    const avg = sum(rows, (r) => (r.opening + r.closing) / 2),
      flow = sum(rows, (r) => r.shipments);
    return avg > 0
      ? ((flow / avg) * 365) / new Date(2027, i + 1, 0).getDate()
      : null;
  });
  const bp =
    year === "2026"
      ? historical("historical_budget")
      : Array.from({ length: 12 }, (_, i) => {
          const rows = d.business_plan.filter(
            (r) =>
              r.month === `2027-${String(i + 1).padStart(2, "0")}` &&
              eligible(r as any),
          );
          const avg = sum(
              rows,
              (r) => (Number(r.opening) + Number(r.closing)) / 2,
            ),
            flow = sum(rows, (r) => Number(r.shipments));
          return avg > 0
            ? ((flow / avg) * 365) / new Date(2027, i + 1, 0).getDate()
            : null;
        });
  return `<section class="turnover-comparison"><div class="panel-head"><div><h3>Оборачиваемость по месяцам · ${year}</h3><p>Отгрузка / средний запас ГП на комбинатах × 365 / дни месяца; оборотов в год. Без повторного счёта транзита РЦ. Нулевой средний запас — нет значения. Факт 2026 и БП — синтетические учебные данные, не отчётность компании.</p></div><label>Сравнение<select id="turnover-year"><option value="2027" ${year === "2027" ? "selected" : ""}>2027 · план / БП</option><option value="2026" ${year === "2026" ? "selected" : ""}>2026 · учебный факт / БП</option></select></label></div>${monthlyChart(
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
