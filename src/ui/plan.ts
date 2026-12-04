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
    body = `<div class="panel-head"><div><h2>План продаж и операций</h2><p>Входной спрос сети, обеспеченный расчётом объём и подтверждённые заказы — разные показатели. Все Δ — к Бизнес-плану.</p></div>${granularity(c)}${btn("Утвердить версию", "approve", "primary")}</div><div class="table-wrap"><table>${th(["Продукция / площадка", "Ед.", "Входной спрос сети", "Обеспечено в срезе", "Подтверждённые заказы", "Выпуск / БП", "Δ выпуска", "Отгрузки / БП", "Конечный запас / БП", "Статус"])}<tbody>${[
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
        const firm = sum(
          w.orders.filter((o) => o.status === "CONFIRMED" && items.has(o.item)),
          (o) =>
            sum(
              o.lines.filter(
                (l) => inPeriod(l.promised, ui) && plants.has(l.plant),
              ),
              (l) => l.qty,
            ),
        );
        return `<tr><td><button class="text-btn" data-action="plan-product" data-id="${rr[0].item}">${esc(ui.granularity === "group" ? groupNames[rr[0].group] : productName(c, rr[0].item))}</button><small>${ui.granularity === "plant-sku" ? plantName(c, rr[0].plant) : plants.size + " площадок"}</small></td><td>${unitName(rr[0].unit)}</td><td>${fmt(demand, 1)}</td><td>${fmt(covered, 1)}</td><td>${fmt(firm, 1)}</td><td><b>${fmt(production, 1)}</b><small>БП ${fmt(target, 1)}</small></td><td>${difference(production, target)}</td><td>${fmt(ship, 1)}<small>БП ${fmt(
          sum(bb, (r) => r.shipments),
          1,
        )}</small>${difference(
          ship,
          sum(bb, (r) => r.shipments),
        )}</td><td>${fmt(stock, 1)}<small>БП ${fmt(
          closingStock(bb, ui),
          1,
        )}</small>${difference(
          stock,
          closingStock(bb, ui),
        )}</td><td>${badge(covered + 0.1 < demand ? "! Есть дефицит" : "✓ Обеспечено", covered + 0.1 < demand ? "amber" : "green")}</td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><p class="panel-note">При выборе площадки входной спрос остаётся спросом сети, а обеспеченный объём — её вкладом. Строки «площадка × SKU» не следует суммировать по колонке спроса сети.</p>`;
  }
  if (tab === "plan")
    body += `<section class="subsection"><h3>Месячный баланс · выбранный ассортимент</h3><div class="table-wrap"><table data-no-selection>${th(["Месяц", "Запас на начало", "Производство", "Отгрузки", "Запас на конец"])}<tbody>${selectedMonths(
      ui,
    )
      .map((m) => {
        const rr = p.rows.filter((r) => matches(r) && r.month === m);
        return `<tr><td>${month(m)}</td><td>${fmt(
          sum(rr, (r) => r.opening),
          1,
        )}</td><td>${fmt(
          sum(rr, (r) => r.production),
          1,
        )}</td><td>${fmt(
          sum(rr, (r) => r.shipments),
          1,
        )}</td><td>${fmt(
          sum(rr, (r) => r.closing),
          1,
        )}</td></tr>`;
      })
      .join("")}</tbody></table></div></section>`;
  if (tab === "stocks") body = inventoryScreen(c);
  if (tab === "loads") {
    const rows = resourceLoads(d, p, { ...ui, unit: ui.analyticsUnit || "M3" });
    const bpLoads = bp.loads;
    body = `<div class="panel-head"><div><h2>Загрузка ресурсов и резерв</h2><p>Физическая занятость ресурсов выбранной продукции — всеми продуктами. Вклад выбранной группы/единицы показан отдельно; общая мощность не делится условно между SKU.</p></div>${btn("Открыть кампании", "navigate", "outline", 'data-id="gantt"')}</div><div class="table-wrap"><table>${th(["Комбинат / передел", "Занято всего / вклад среза, ч", "Доступно, ч", "Резерв, ч", "План", "БП", "Δ, п.п.", "Статус"])}<tbody>${rows
      .map((r) => {
        const b = bpLoads.find((b) => b.month === r.month && b.res === r.res),
          target = b && b.available ? (b.used / b.available) * 100 : 0;
        return `<tr><td><button class="text-btn" data-action="resource-schedule" data-id="${r.month}|${r.res}">${esc(r.name)}</button><small>${esc(r.plantName)}</small></td><td>${fmt(r.used, 1)}<small>Срез: ${fmt(r.selectedUsed, 1)}</small></td><td>${fmt(r.available, 1)}</td><td>${fmt(r.available - r.used, 1)}</td><td><div class="util-cell"><b>${r.rate === null ? "—" : fmt(r.rate, 1) + "%"}</b><div class="mini-progress"><i class="${(r.rate || 0) >= 95 ? "amber" : ""}" style="width:${Math.min(100, r.rate || 0)}%"></i></div></div></td><td>${fmt(target, 1)}%</td><td>${r.rate === null ? "—" : (r.rate > target ? "↑ +" : "↓ ") + fmt(r.rate - target, 1)}</td><td>${badge(r.status, (r.rate || 0) >= 95 ? "amber" : "green")}</td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><div class="subsection"><h3>Сверка месячного выпуска с ресурсным расписанием</h3><div class="table-wrap"><table>${th(["Комбинат / продукция", "Ед.", "Месячный выпуск", "Размещено", "Не размещено", "Причина / следующий шаг"])}<tbody>${(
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
    body = `<div class="panel-head"><div><h2>Непокрытый спрос: причины и решения</h2><p>Дефицит сети не приписывается одному заводу. Показаны ограничения проверенных альтернатив; рекомендация требует пересчёта.</p></div>${badge(rows.length + " кейсов", "amber")}</div><div class="table-wrap"><table>${th(["Продукт / покупатель", "Спрос", "Обеспечено", "Дефицит", "Причины на проверенных маршрутах", "Действие"])}<tbody>${rows
      .map((r) => {
        const causes = demandCauses(d, r);
        return `<tr><td><strong>${esc(productName(c, r.item))}</strong><small>${esc(d.loc.find((l) => l.loc === r.customer)?.locdescr)}</small></td><td>${fmt(r.requested, 1)} ${unitName(r.unit)}</td><td>${fmt(r.covered, 1)}</td><td class="warning">! ${fmt(r.requested - r.covered, 1)}</td><td>${causes.map((c) => `<details><summary>${esc(c.title)}</summary><p>${esc(c.detail)}</p></details>`).join("")}</td><td>${causes.map((cause) => `<button class="text-btn" data-action="navigate" data-id="${cause.tab}">${esc(cause.action)} →</button>`).join("<br>")}</td></tr>`;
      })
      .join(
        "",
      )}</tbody></table>${rows.length ? "" : empty("Спрос обеспечен", "В этом срезе дефицита нет.")}</div>`;
  }
  if (tab === "versions") body = versionSummary(c);
  if (tab === "plan") body = salesInsights(c) + body;
  if (tab === "loads") body = capacityInsights(c) + body;
  return toolbar + `<section class="panel">${body}</section>`;
}
/** Backward-compatible route: comparison lives inside the Versions tab. */
export function compareScreen(c: Context) {
  return versionSummary(c);
}
