import {
  demandPotential,
  demandMargin,
  defaultMarginTarget,
} from "../model/demand-economics";
import { stockIndicator } from "./variance";
import { shortageProposals } from "../model/decisions";
import { processOrder } from "../model/processes";
import { inventoryScreen } from "./inventory";
import {
  salesInsights,
  capacityInsights,
  versionSummary,
} from "./ibp-insights";
import {
  inPeriod,
  demandInPlants,
  selectedMonths,
  lastPeriod,
  firstPeriod,
  closingStock,
  openingStock,
  periodDays,
} from "../model/selection";
import { periodLabel } from "./periods";
import type { Context } from "./context";
import {
  budgetPlan,
  materialDays,
  serviceTarget,
} from "../model/business-plan";
import { resourceLoads, metrics, service } from "../model/analytics";
import { demandCauses } from "../model/diagnostics";
import { sum, num, type Plan } from "../model/types";
import { COST_LABELS, blankCosts } from "../model/economics";
import { esc, fmt, month, btn, badge, th, empty, groupNames } from "./helpers";
import {
  granularity,
  difference,
  productName,
  plantName,
  unitName,
} from "./business-helpers";
import { parameters } from "./workspace";
import { checkSchedule } from "../model/scheduler";
export function planScreen(c: Context) {
  const { d, w, ui } = c,
    p = w.plan;
  if (!p) return "";
  const bp = budgetPlan(d)!,
    tab = ui.detailTab || "plan";
  const tabs = [
    ["plan", "План продаж и операций"],
    ["stocks", "Запасы и покрытие"],
    ["loads", "Мощности и загрузка"],
    ["shortage", "Непокрытый спрос"],
    ["versions", "Версии и утверждение"],
  ];
  const toolbar = `<div class="tabbar">${tabs.map(([id, label]) => `<button data-action="plan-tab" data-id="${id}" class="${tab === id ? "active" : ""}">${label}</button>`).join("")}</div>`;
  const matches = (r: {
    month: string;
    plant: string;
    group?: string;
    unit?: string;
  }) =>
    inPeriod(r.month, ui) &&
    (ui.plant === "ALL" || r.plant === ui.plant) &&
    (ui.group === "ALL" || !r.group || r.group === ui.group) &&
    (!r.unit || r.unit === (ui.analyticsUnit || "M3"));
  let body = "";
  if (tab === "plan") {
    const rows = p.rows.filter(matches),
      groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const k =
        ui.granularity === "plant-sku"
          ? r.plant + "|" + r.item
          : ui.granularity === "sku"
            ? r.item
            : r.group;
      groups.set(k, [...(groups.get(k) || []), r]);
    }
    body = `<div class="panel-head"><div><h2>План продаж и операций</h2><p>Входной спрос сети, объём расчёта и месячное обеспечение заказов — разные показатели. Под обеспечением: Δ к спросу / активному портфелю для сети, вклад в % для площадок. Остальные Δ — к Бизнес-плану.</p></div>${granularity(c)}${btn("Утвердить версию", "approve", "primary")}</div><div class="table-wrap"><table>${th(["Продукция / площадка", "Ед.", "Входной спрос сети", "Обеспечение среза", "Заказы, обеспеченные IBP", "Выпуск / БП", "Δ выпуска", "Отгрузки / БП", "Конечный запас / БП / норматив", "Маржинальность / цель"])}<tbody>${[
      ...groups,
    ]
      .filter(([, rr]) =>
        rr.some((r) => r.production || r.shipments || r.reference || r.closing),
      )
      .map(([key, rr]) => {
        const items = new Set(rr.map((r) => r.item)),
          plants = new Set(rr.map((r) => r.plant));
        const bb = bp.rows.filter(
          (r) => matches(r) && items.has(r.item) && plants.has(r.plant),
        );
        const production = sum(rr, (r) => r.production),
          target = sum(bb, (r) => r.production),
          ship = sum(rr, (r) => r.shipments),
          stock = closingStock(rr, ui);
        const stockPolicies = d.inventory_policy.filter(
          (r) =>
            r.month === lastPeriod(ui) &&
            items.has(r.item) &&
            [...plants].some((p) => r.loc === p + "_FG"),
        );
        const stockNorm = stockPolicies.length
          ? sum(stockPolicies, (r) => Number(r.target_qty))
          : null;
        const demand = sum(
            p.demand.filter((r) => inPeriod(r.month, ui) && items.has(r.item)),
            (r) => r.requested,
          ),
          covered = sum(
            p.allocations.filter(
              (a) =>
                inPeriod(a.month, ui) &&
                items.has(a.item) &&
                plants.has(a.plant),
            ),
            (a) => a.qty,
          );
        const aa = p.allocations.filter(
          (a) =>
            inPeriod(a.month, ui) && items.has(a.item) && plants.has(a.plant),
        );
        const rate =
            (100 * sum(aa, (a) => a.margin)) /
            (sum(aa, (a) => a.cost + a.margin) || 1),
          marginTarget = 36;
        const portfolio = (c.networkOrders || w.orders).filter(
          (o) =>
            o.status !== "CANCELLED" &&
            items.has(o.item) &&
            inPeriod(o.requested, ui),
        );
        const totalOrders = sum(portfolio, (o) => o.qty);
        const firm = sum(portfolio, (o) =>
          !!w.approvedCalculation && w.approvedCalculation === w.calculatedAt
            ? sum(o.ibpCoverage || [], (l) => (plants.has(l.plant) ? l.qty : 0))
            : 0,
        );
        const contribution =
          (!!ui.plants?.length &&
            ui.plants.length <
              d.loc.filter((l) => l.loc_type === "PLANT").length) ||
          ui.plant !== "ALL" ||
          ui.granularity === "plant-sku";
        const comparison = (value: number, base: number, label: string) =>
          contribution
            ? `<small>${base > 0 ? fmt((value / base) * 100, 1) + "% " + label : "Нет базы сравнения"}</small>`
            : `<small>Δ ${value - base >= 0 ? "+" : ""}${fmt(value - base, 1)} ${unitName(rr[0].unit)} · ${label}</small>`;
        return `<tr><td><button class="text-btn" data-action="plan-product" data-id="${rr[0].item}">${esc((ui.granularity || "group") === "group" ? groupNames[rr[0].group] : productName(c, rr[0].item))}</button><small>${ui.granularity === "plant-sku" ? plantName(c, rr[0].plant) : plants.size + " площадок"}</small></td><td>${unitName(rr[0].unit)}</td><td>${fmt(demand, 1)}</td><td>${fmt(covered, 1)}${comparison(covered, demand, "спроса сети")}</td><td>${fmt(firm, 1)}${comparison(firm, totalOrders, "активного портфеля")}</td><td><b>${fmt(production, 1)}</b><small>БП ${fmt(target, 1)}</small></td><td>${difference(production, target)}</td><td>${fmt(ship, 1)}<small>БП ${fmt(
          sum(bb, (r) => r.shipments),
          1,
        )}</small>${difference(
          ship,
          sum(bb, (r) => r.shipments),
        )}</td><td>${stockIndicator(stock, stockNorm, unitName(rr[0].unit))}<small>БП ${fmt(
          closingStock(bb, ui),
          1,
        )}</small>${difference(
          stock,
          closingStock(bb, ui),
        )}</td><td><b>${fmt(rate, 1)}%</b><small>Демо цель ${marginTarget}%</small>${difference(rate, marginTarget, "п.п.", "up")}<div class="mini-progress"><i style="width:${Math.min(100, (rate / marginTarget) * 100)}%" class="${rate < marginTarget ? "amber" : ""}"></i></div></td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><p class="panel-note">При выборе площадки входной спрос остаётся спросом сети, а обеспеченный объём — её вкладом. Строки «площадка × SKU» не следует суммировать по колонке спроса сети.</p>`;
  }
  if (tab === "plan") {
    const key = (r: Plan["rows"][number]) =>
      ui.granularity === "plant-sku"
        ? r.plant + "|" + r.item
        : ui.granularity === "sku"
          ? r.item
          : r.group;
    const rr = p.rows.filter(matches),
      keys = [...new Set(rr.map(key))];
    body += `<section class="subsection"><h3>Месячный баланс · та же детализация</h3><div class="table-wrap"><table data-no-selection>${th(["Продукция / площадка", "Месяц", "Запас на начало", "Производство", "Отгрузки", "Запас на конец"])}<tbody>${keys
      .flatMap((k) =>
        selectedMonths(ui).map((m) => {
          const rows = rr.filter((r) => key(r) === k && r.month === m),
            r = rr.find((r) => key(r) === k)!;
          const label =
            ui.granularity === "plant-sku"
              ? plantName(c, r.plant) + " · " + productName(c, r.item)
              : ui.granularity === "sku"
                ? productName(c, r.item)
                : groupNames[r.group];
          return `<tr><td>${esc(label)}</td><td>${month(m)}</td>${[
            "opening",
            "production",
            "shipments",
            "closing",
          ]
            .map((f) => {
              const value = sum(rows, (r) => r[f as "opening"]);
              const norms = d.inventory_policy.filter(
                (p) =>
                  p.month === m &&
                  rows.some(
                    (r) => r.item === p.item && p.loc === r.plant + "_FG",
                  ),
              );
              return `<td>${f === "closing" ? stockIndicator(value, norms.length ? sum(norms, (r) => Number(r.target_qty)) : null, unitName(ui.analyticsUnit || "M3")) : fmt(value, 1)}</td>`;
            })
            .join("")}</tr>`;
        }),
      )
      .join("")}</tbody></table></div></section>`;
  }
  if (tab === "stocks") body = inventoryScreen(c);
  if (tab === "loads") {
    const rows = resourceLoads(d, p, {
      ...ui,
      unit: ui.analyticsUnit || "M3",
    }).sort(
      (a, b) =>
        a.plant.localeCompare(b.plant) ||
        processOrder(a.res) - processOrder(b.res) ||
        a.res.localeCompare(b.res) ||
        a.month.localeCompare(b.month),
    );
    const bpLoads = bp.loads;
    body = `<div class="panel-head"><div><h2>Загрузка ресурсов и резерв</h2><p>Физическая занятость ресурсов выбранной продукции — всеми продуктами. Вклад выбранной группы/единицы показан отдельно; общая мощность не делится условно между SKU.</p></div>${btn("Открыть кампании", "navigate", "outline", 'data-id="gantt"')}</div><div class="table-wrap"><table>${th(["Комбинат / передел", "Месяц", "Занято всего / вклад среза, ч", "Доступно, ч", "Резерв, ч", "План", "БП", "Δ, п.п.", "Статус"])}<tbody>${rows
      .map((r) => {
        const b = bpLoads.find((b) => b.month === r.month && b.res === r.res),
          target = b && b.available ? (b.used / b.available) * 100 : 0;
        return `<tr><td><button class="text-btn" data-action="resource-schedule" data-id="${r.month}|${r.res}">${esc(r.name)}</button><small>${esc(r.plantName)}</small></td><td>${month(r.month)}</td><td>${fmt(r.used, 1)}<small>Срез: ${fmt(r.selectedUsed, 1)}</small></td><td>${fmt(r.available, 1)}</td><td>${fmt(r.available - r.used, 1)}</td><td><div class="util-cell"><b>${r.rate === null ? "—" : fmt(r.rate, 1) + "%"}</b><div class="mini-progress"><i class="${(r.rate || 0) >= 99 ? "amber" : ""}" style="width:${Math.min(100, r.rate || 0)}%"></i></div></div></td><td>${fmt(target, 1)}%</td><td>${r.rate === null ? "—" : (r.rate > target ? "↑ +" : "↓ ") + fmt(r.rate - target, 1)}</td><td>${badge(r.status, (r.rate || 0) >= 99 ? "amber" : "green")}</td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><div class="subsection"><h3>Сверка месячного выпуска с ресурсным расписанием</h3><p class="panel-note">Ресурсное расписание — конечный календарный график операций на конкретных производственных линиях в разделе «Графикование кампаний». «Размещено» — объём реальных лотов, для которых найдены часы, материалы и последовательность операций. Формирование кампании или публикация квот IBP сами по себе не означают размещения в этом расписании.</p><div class="table-wrap"><table>${th(["Комбинат / продукция", "Ед.", "Месячный выпуск", "Размещено", "Не размещено", "Причина / следующий шаг"])}<tbody>${(
      w.reconciliation || []
    )
      .filter(
        (r) =>
          inPeriod(r.month, ui) &&
          (ui.plant === "ALL" || r.plant === ui.plant) &&
          d.item.find((i) => i.item === r.item)?.baseuom ===
            (ui.analyticsUnit || "M3"),
      )
      .map(
        (r) =>
          `<tr><td>${esc(plantName(c, r.plant))}<small>${esc(productName(c, r.item))}</small></td><td>${unitName(d.item.find((i) => i.item === r.item)?.baseuom || "M3")}</td><td>${fmt(r.planned, 1)}</td><td>${fmt(r.scheduled, 1)}</td><td>${badge(fmt(r.unplaced, 1), r.unplaced > 0.1 ? "amber" : "green")}</td><td>${r.unplaced > 0.1 ? "! " + esc(r.reason) + " · проверить сменность, сырьё и размер партий" : "✓ Выпуск заграфикован"}</td></tr>`,
      )
      .join("")}</tbody></table></div></div>`;
  }
  if (tab === "shortage") {
    const rows = p.demand.filter(
      (r) =>
        inPeriod(r.month, ui) &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === r.item)?.itemgroup === ui.group) &&
        r.unit === (ui.analyticsUnit || "M3") &&
        demandInPlants(r, ui) &&
        r.requested - r.covered > 0.05,
    );
    body = `<div class="panel-head"><div><h2>Непокрытый спрос: причины и решения</h2><p>Дефицит сети не приписывается одному заводу. Показаны ограничения проверенных альтернатив; рекомендация требует пересчёта.</p></div>${badge(rows.length + " кейсов", "amber")}</div><div class="action-row">${btn("Применить выбранные действия", "shortage-apply", "primary")}<label class="inline-control">Область автоподбора<select id="shortage-scope"><option value="selection" ${w.shortageScope !== "unconfirmed" ? "selected" : ""}>Только по выбору пользователя</option><option value="unconfirmed" ${w.shortageScope === "unconfirmed" ? "selected" : ""}>На все неподтвержденные заказы</option></select></label>${btn("Автоподбор по максимальному МД", "shortage-auto", "outline", w.shortageScope !== "unconfirmed" && !w.shortageSelection?.length ? 'disabled title="Отметьте строки непокрытого спроса для автоподбора"' : "")}${btn("Покрыть весь спрос", "shortage-all", "outline")}<label class="inline-control">Минимальная маржинальность, %<input id="shortage-target" type="number" min="0" max="100" step="1" value="${w.shortageTarget ?? defaultMarginTarget(d)}"/></label><span>Отмечено строк: ${(w.shortageSelection || []).length}</span>${btn("Снять выбор строк", "shortage-clear", "subtle")}</div><p class="panel-note">Начальный порог — маржинальность фиксированного БП (${defaultMarginTarget(d)}%). ${w.shortageScope === "unconfirmed" ? "Автоподбор всех неподтверждённых заказов в выбранном периоде и срезе: только непокрытый объём заявок, без свободного прогноза; галочки не учитываются. Алгоритм" : "Автоподбор только отмеченных строк (одна или несколько):"} сравнивает исходный вариант и 4 набора предпосылок. Выбирает максимум МД спроса в области автоподбора при заданной неотрицательной маржинальности дополнительного объёма; защищает покрытие и МД прочего спроса. Не гарантирует глобальный оптимум. Принятие — распределение IBP, не подтверждение заказа. Потенциальный МД — расчёт по доступной технологии и минимальным переменным затратам с доставкой при снятии количественных ограничений, без дополнительных затрат на расширение; не обещание исполнимости.</p>${
      w.shortageDecision
        ? `<details open><summary>Результаты решений: принято / остаток</summary><div class="table-wrap"><table data-no-selection>${th(["Период / спрос", "Принято", "Остаток не подтверждён", "МД по спросу, млн ₽", "Решение"])}<tbody>${p.demand
            .filter(
              (r) =>
                (!w.shortageDecision?.length ||
                  w.shortageDecision.some(
                    (x) => x.month === r.month && x.id === r.id,
                  )) &&
                inPeriod(r.month, ui) &&
                r.unit === (ui.analyticsUnit || "M3") &&
                (ui.group === "ALL" ||
                  d.item.find((i) => i.item === r.item)?.itemgroup ===
                    ui.group) &&
                demandInPlants(r, ui),
            )
            .map(
              (r) =>
                `<tr><td>${month(r.month)} · ${esc(productName(c, r.item))}<small>${esc(r.customer)}</small></td><td>${fmt(r.covered, 1)} ${unitName(r.unit)}</td><td>${fmt(Math.max(0, r.requested - r.covered), 1)} ${unitName(r.unit)}</td><td>${fmt(demandMargin(r) / 1e6, 2)}</td><td>${r.covered < 0.05 ? "Не принят" : r.requested - r.covered > 0.05 ? "Принят частично" : "Принят полностью"}</td></tr>`,
            )
            .join("")}</tbody></table></div></details>`
        : ""
    }<div class="table-wrap"><table data-no-selection class="shortage-demand-table">${th(["Выбор", "Продукт / покупатель", "Спрос", "Обеспечено", "Дефицит", "Потенциальный МД всего / дополнительно, млн ₽", "Причины на проверенных маршрутах", "Действие"])}<tbody>${rows
      .map((r) => {
        const causes = demandCauses(d, r),
          potential = demandPotential(d, w, r);
        return `<tr><td><input type="checkbox" data-shortage-row="${esc(r.month + "|" + r.id)}" aria-label="Выбрать спрос ${esc(r.item)} ${esc(r.customer)} ${r.month}" ${(w.shortageSelection || []).includes(r.month + "|" + r.id) ? "checked" : ""}/></td><td><strong>${esc(productName(c, r.item))}</strong><small>${month(r.month)}</small><small>${esc(d.loc.find((l) => l.loc === r.customer)?.locdescr)}</small></td><td>${fmt(r.requested, 1)} ${unitName(r.unit)}</td><td>${fmt(r.covered, 1)}</td><td class="warning">! ${fmt(r.requested - r.covered, 1)}</td><td>${potential ? fmt(potential.margin / 1e6, 2) + " / " + (potential.incremental >= 0 ? "+" : "") + fmt(potential.incremental / 1e6, 2) + "<small>" + fmt(potential.rate, 1) + ("estimated" in potential ? "% · внешняя демо-поставка" : "% · без лимитов") + "</small>" : "Внешняя демо-поставка"}</td><td>${causes.map((c) => `<details><summary>${esc(c.title)}</summary><p>${esc(c.detail)}</p></details>`).join("")}</td><td>${shortageProposals(
          r,
        )
          .map(
            (a) =>
              `<label class="shortage-choice"><input type="checkbox" data-shortage-action="${esc(a.id)}" ${(w.shortageActions || []).includes(a.id) ? "checked" : ""}/> ${esc(a.label)}</label>`,
          )
          .join(
            "",
          )}<details><summary>Проверить предпосылки</summary>${causes.map((cause) => `<p>${esc(cause.action)}</p>`).join("")}${btn("Параметры версии", "edit-config", "subtle")}</details></td></tr>`;
      })
      .join(
        "",
      )}</tbody></table>${rows.length ? "" : empty("Спрос обеспечен", "В этом срезе дефицита нет.")}</div>`;
  }
  if (tab === "shortage" && w.shortageActions?.length) {
    const chosen = w.plan!.demand.flatMap((r) =>
      shortageProposals(r, w.shortageActions)
        .filter((a) => w.shortageActions!.includes(a.id))
        .map((a) => ({ r, a })),
    );
    body += `<details class="subsection"><summary>Выбранные предпосылки, включая закрытые дефициты · ${chosen.length}</summary><p>Снимите отметку и примените решения, чтобы отменить предпосылку.</p>${chosen.map(({ r, a }) => `<label class="shortage-choice"><input type="checkbox" data-shortage-action="${esc(a.id)}" checked/>${month(r.month)} · ${esc(productName(c, r.item))} · ${esc(a.label)} · ${esc(a.object)}<small>Принято ${fmt(r.covered, 1)} / остаток ${fmt(Math.max(0, r.requested - r.covered), 1)} ${unitName(r.unit)} · МД ${fmt(demandMargin(r) / 1e6, 2)} млн ₽</small></label>`).join("")}</details>`;
  }
  if (tab === "versions") body = versionSummary(c);
  if (tab === "plan") body = salesInsights(c) + body;
  if (tab === "loads") body = capacityInsights(c) + body;
  const scenario = w.config.fullDemand
    ? `<div class="callout warn"><div><strong>Полное покрытие · текущая версия</strong><p>Количественные лимиты ×${w.config.fullDemand.factor}; это расширенные предпосылки, не исходный фонд. Внешнее обеспечение: ${(p.externalSupply || []).length} строк, ${fmt(sum(p.externalSupply || [], (r) => r.cost) / 1e6, 2)} млн ₽. Календарное подтверждение — отдельно.</p></div></div>`
    : "";
  return toolbar + scenario + `<section class="panel">${body}</section>`;
}
/** Backward-compatible route: comparison lives inside the Versions tab. */
export function compareScreen(c: Context) {
  return versionSummary(c);
}
