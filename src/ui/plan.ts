import {
  inPeriod,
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
    ["plan", "Продажи, выпуск и запасы"],
    ["stocks", "Материалы и покрытие"],
    ["loads", "Загрузка ресурсов"],
    ["shortage", "Непокрытый спрос"],
    ["versions", "Сценарии и утверждения"],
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
    body = `<div class="panel-head"><div><h2>План продаж, выпуска и запасов</h2><p>Входной спрос сети, обеспеченный расчётом объём и подтверждённые заказы — разные показатели. Все Δ — к Бизнес-плану.</p></div>${granularity(c)}${btn("Утвердить сценарий", "approve", "primary")}</div><div class="table-wrap"><table>${th(["Продукция / площадка", "Ед.", "Входной спрос сети", "Обеспечено в срезе", "Подтверждённые заказы", "Выпуск / БП", "Δ выпуска", "Отгрузки / БП", "Конечный запас / БП", "Статус"])}<tbody>${[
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
  if (tab === "stocks") {
    const relevant = new Set(
      d.item
        .filter(
          (i) =>
            i.itemtype === "FG" &&
            (ui.group === "ALL" || i.itemgroup === ui.group),
        )
        .map((i) => i.item),
    );
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const source of d.prodsource_sp.filter(
        (s) =>
          relevant.has(s.item) && (ui.plant === "ALL" || s.loc === ui.plant),
      ))
        for (const r of d.comp_req_sp.filter(
          (r) => r.prodsource === source.prodsource,
        ))
          if (!relevant.has(r.component)) {
            relevant.add(r.component);
            expanded = true;
          }
    }
    const rows = p.materials.filter(
      (r) =>
        inPeriod(r.month, ui) &&
        (ui.plant === "ALL" || r.loc.startsWith(ui.plant + "_")) &&
        (ui.group === "ALL" || relevant.has(r.item)) &&
        (r.consumed || r.opening || r.receipts || r.produced),
    );
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const item = d.item.find((i) => i.item === r.item);
      const k =
        ui.granularity === "plant-sku"
          ? r.loc + "|" + r.item
          : ui.granularity === "sku"
            ? r.item
            : (item?.itemtype || "OTHER") + "|" + r.unit;
      groups.set(k, [...(groups.get(k) || []), r]);
    }
    const days = periodDays(ui);
    body = `<div class="panel-head"><div><h2>Сквозной баланс материалов и дни покрытия</h2><p>Покрытие = запас / среднесуточный расход производственной программы. БП задаёт цель 7 дней и учебный диапазон 3–12 дней. Материалы показаны во всех единицах, без сложения кг, м² и м³; выбор группы включает её компоненты BOM.</p></div>${granularity(c)}</div><div class="table-wrap"><table>${th(["Материал / склад", "Ед.", "Начальный запас", "Поступления", "Произведено", "Потреблено", "Конечный / БП", "Δ к БП", "Покрытие, дней", "Цель / статус"])}<tbody>${[
      ...groups,
    ]
      .map(([key, rr]) => {
        const stock = closingStock(rr, ui),
          consume = sum(rr, (r) => r.consumed),
          coverage = consume > 0 ? (stock / consume) * days : null;
        const bb = bp.materials.filter(
            (b) =>
              inPeriod(b.month, ui) &&
              rr.some((r) => r.loc === b.loc && r.item === b.item),
          ),
          target = closingStock(bb, ui),
          name =
            ui.granularity === "group"
              ? {
                  RM: "Сырьё и материалы",
                  SFG: "Полуфабрикаты",
                  FG: "Готовая продукция",
                }[d.item.find((i) => i.item === rr[0].item)?.itemtype || ""] ||
                "Полуфабрикаты"
              : productName(c, rr[0].item);
        return `<tr><td><button class="text-btn" data-action="material-detail" data-id="${rr[0].item}">${esc(name)}</button><small>${ui.granularity === "plant-sku" ? esc(d.loc.find((l) => l.loc === rr[0].loc)?.locdescr) : rr.length + " позиций/складов"}</small></td><td>${unitName(rr[0].unit)}</td><td>${fmt(
          openingStock(rr, ui),
          1,
        )}</td><td>${fmt(
          sum(rr, (r) => r.receipts),
          1,
        )}</td><td>${fmt(
          sum(rr, (r) => r.produced),
          1,
        )}</td><td>${fmt(consume, 1)}</td><td>${fmt(stock, 1)}<small>БП ${fmt(target, 1)}</small></td><td>${difference(stock, target)}</td><td>${coverage === null ? "Нет расхода" : fmt(coverage, 1)}</td><td>${badge(coverage === null ? "— Нет расхода" : coverage < 3 ? "! Ниже минимума" : coverage > 12 ? "↑ Избыток" : "✓ В диапазоне", coverage !== null && coverage >= 3 && coverage <= 12 ? "green" : "amber")}<small>БП 7 дней · 3–12</small></td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><div class="subsection"><h3>Тепловая карта дней покрытия · материалы × месяцы</h3><p class="panel-note">↓ ниже 3, ✓ от 3 до 12, ↑ выше 12 дней. Число — покрытие на конец месяца, не число дней месяца. Нажмите ячейку для выбора периода.</p><div class="table-wrap"><table class="coverage-heatmap">${th(["Материал", ...Array.from({ length: 12 }, (_, i) => String(i + 1))])}<tbody>${[
      ...new Set(rows.map((r) => r.item)),
    ]
      .slice(0, 24)
      .map(
        (item) =>
          `<tr><th scope="row">${esc(productName(c, item))}</th>${Array.from(
            { length: 12 },
            (_, i) => {
              const m = `2027-${String(i + 1).padStart(2, "0")}`,
                rr = p.materials.filter(
                  (r) =>
                    r.month === m &&
                    r.item === item &&
                    (ui.plant === "ALL" || r.loc.startsWith(ui.plant + "_")),
                ),
                consume = sum(rr, (r) => r.consumed),
                v = consume
                  ? (sum(rr, (r) => r.closing) / consume) *
                    new Date(2027, i + 1, 0).getDate()
                  : null;
              return `<td><button class="heat-cell ${v === null ? "" : v < 3 ? "low" : v > 12 ? "high" : "normal"}" data-action="month" data-id="${m}" aria-label="${esc(productName(c, item))}, месяц ${i + 1}, покрытие ${v === null ? "нет расхода" : fmt(v, 1) + " дней"}">${v === null ? "—" : (v < 3 ? "↓ " : v > 12 ? "↑ " : "✓ ") + fmt(v, 1)}</button></td>`;
            },
          ).join("")}</tr>`,
      )
      .join("")}</tbody></table></div></div>`;
  }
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
        (ui.plant === "ALL" ||
          r.allocations.some((a) => a.plant === ui.plant) ||
          r.constraints?.some((x) => x.plant === ui.plant)) &&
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
  if (tab === "versions")
    body = `<div class="panel-head"><div><h2>Сценарии версии и история утверждений</h2><p>Параметры до и после публикации сохраняются независимо от последующих расчётов.</p></div>${btn("Удалить всю версию", "delete-edition", "outline")}</div>${(
      c.workspaces || []
    )
      .filter((x) => x.meta?.editionId === w.meta?.editionId)
      .map(
        (x) =>
          `<details class="subsection" ${x === w ? "open" : ""}><summary>${esc(x.meta?.caseName)} · ${x.versions.length ? "есть утверждённые снимки" : "черновик"}</summary>${parameters(x.config)}<p>Источник: ${esc(x.meta?.parent)} · создан ${esc(x.meta?.createdAt.slice(0, 10))}</p></details>`,
      )
      .join(
        "",
      )}${w.versions.map((v) => `<details class="subsection"><summary>Утверждён ${esc(v.approvedAt.slice(0, 16))} · ${esc(v.name)}</summary>${parameters(v.plan.config)}<p>Принято превышений: ${v.overrides.length}</p></details>`).join("")}`;
  return toolbar + `<section class="panel">${body}</section>`;
}
export function compareScreen(c: Context) {
  const all = c.workspaces || [c.w],
    a = all.find((w) => w.meta?.caseId === c.ui.compareA) || c.w,
    b =
      all.find((w) => w.meta?.caseId === c.ui.compareB) ||
      all.find((w) => w !== a) ||
      a;
  const s = {
      month: c.ui.month,
      months: c.ui.months,
      plant: c.ui.plant,
      group: c.ui.group,
      unit: c.ui.analyticsUnit || ("M3" as "M3" | "T"),
    },
    ma = metrics(c.d, a.plan!, s),
    mb = metrics(c.d, b.plan!, s),
    bp = metrics(c.d, budgetPlan(c.d)!, s),
    sa = service(c.d, a, s),
    sb = service(c.d, b, s);
  const options = (selected: WorkspaceLike) =>
    all
      .map(
        (w) =>
          `<option value="${esc(w.meta?.caseId)}" ${w === selected ? "selected" : ""}>${esc(w.meta?.editionName)} / ${esc(w.meta?.caseName)}</option>`,
      )
      .join("");
  const metricRows = [
    ["Отгрузки, " + unitName(s.unit), ma.shipments, mb.shipments, bp.shipments],
    [
      "Выпуск, " + unitName(s.unit),
      ma.production,
      mb.production,
      bp.production,
    ],
    ["Конечный запас, " + unitName(s.unit), ma.stock, mb.stock, bp.stock],
    ["Выручка, млн ₽", ma.revenue / 1e6, mb.revenue / 1e6, bp.revenue / 1e6],
    ["МД, млн ₽", ma.margin / 1e6, mb.margin / 1e6, bp.margin / 1e6],
  ] as [string, number, number, number][];
  const deltas = Object.keys(COST_LABELS).map((key) => {
    const get = (w: typeof a) =>
      sum(
        w.plan!.allocations.filter(
          (x) =>
            inPeriod(x.month, s) &&
            (s.plant === "ALL" || x.plant === s.plant) &&
            (s.group === "ALL" ||
              c.d.item.find((i) => i.item === x.item)?.itemgroup === s.group) &&
            c.d.item.find((i) => i.item === x.item)?.baseuom === s.unit,
        ),
        (x) => (x.costs as any)?.[key] || 0,
      );
    return { key, label: (COST_LABELS as any)[key], delta: get(a) - get(b) };
  });
  const changes = [
    {
      key: "revenue",
      label: "Изменение выручки",
      delta: mb.revenue - ma.revenue,
    },
    ...deltas,
  ];
  const max = Math.max(1, ...changes.map((x) => Math.abs(x.delta)));
  const profiles = [
    { label: "Покрытие", a: ma.coverage || 0, b: mb.coverage || 0 },
    { label: "OTIF · прогноз", a: sa.rate || 0, b: sb.rate || 0 },
    {
      label: "Выручка к БП",
      a: bp.revenue ? (ma.revenue / bp.revenue) * 100 : 0,
      b: bp.revenue ? (mb.revenue / bp.revenue) * 100 : 0,
    },
    {
      label: "МД к БП",
      a: bp.margin ? (ma.margin / bp.margin) * 100 : 0,
      b: bp.margin ? (mb.margin / bp.margin) * 100 : 0,
    },
    {
      label: "Соблюдение программы",
      a: ma.production
        ? (sum(
            (a.reconciliation || []).filter(
              (r) =>
                inPeriod(r.month, s) &&
                (s.plant === "ALL" || r.plant === s.plant) &&
                c.d.item.find((i) => i.item === r.item)?.baseuom === s.unit,
            ),
            (r) => r.scheduled,
          ) /
            ma.production) *
          100
        : 0,
      b: mb.production
        ? (sum(
            (b.reconciliation || []).filter(
              (r) =>
                inPeriod(r.month, s) &&
                (s.plant === "ALL" || r.plant === s.plant) &&
                c.d.item.find((i) => i.item === r.item)?.baseuom === s.unit,
            ),
            (r) => r.scheduled,
          ) /
            mb.production) *
          100
        : 0,
    },
  ];
  const point = (i: number, value: number) => {
    const angle = ((i * 72 - 90) * Math.PI) / 180,
      r = (Math.max(0, Math.min(120, value)) / 120) * 100;
    return [180 + Math.cos(angle) * r, 145 + Math.sin(angle) * r];
  };
  const polygon = (key: "a" | "b") =>
    profiles.map((p, i) => point(i, p[key]).join(",")).join(" ");
  const matrix = all.map((w) => {
    const m = metrics(c.d, w.plan!, s),
      o = service(c.d, w, s),
      recon = (w.reconciliation || []).filter(
        (r) =>
          inPeriod(r.month, s) && (s.plant === "ALL" || r.plant === s.plant),
      ),
      scheduled = recon.length > 0,
      physical =
        scheduled &&
        recon.every((r) => r.unplaced < 0.1) &&
        !checkSchedule(w.operations, w.downs).length,
      ok = physical && (m.coverage || 0) >= 99.2 && (o.rate || 0) >= 96;
    return { w, m, o, scheduled, physical, ok };
  });
  const recommended = matrix
    .filter((x) => x.ok)
    .sort((a, b) => b.m.margin - a.m.margin)[0];
  const profilePanel = `<div class="analytics-grid"><section class="panel"><div class="panel-head"><div><h2>Профиль решений</h2><p>A — синий, B — малиновый · шкала 0–120%, значения выше ограничены границей.</p></div></div><svg class="profile-radar" viewBox="0 0 360 300" role="group" aria-label="Профиль двух решений">${[40, 80, 120].map((v) => `<polygon points="${profiles.map((_, i) => point(i, v).join(",")).join(" ")}" fill="none" stroke="#d4dbea"/>`).join("")}<polygon points="${polygon("a")}" fill="#4769ff22" stroke="#3454da" stroke-width="2"/><polygon points="${polygon("b")}" fill="#a5246c22" stroke="#a5246c" stroke-width="2"/>${profiles
    .map((p, i) => {
      const [x, y] = point(i, 156);
      return `<g role="button" tabindex="0" data-action="navigate" data-id="${i === 1 ? "service" : i === 4 ? "gantt" : "plan"}" aria-label="${p.label}: A ${fmt(p.a, 1)}%, B ${fmt(p.b, 1)}%"><text x="${x}" y="${y}" text-anchor="middle">${p.label}</text><text x="${x}" y="${y + 14}" text-anchor="middle">A ${fmt(p.a, 1)} / B ${fmt(p.b, 1)}%</text></g>`;
    })
    .join(
      "",
    )}</svg></section><section class="panel"><div class="panel-head"><h2>Вывод для решения</h2></div><div class="verdict"><h3>${recommended ? "Рекомендация: " + esc(recommended.w.meta?.caseName) : "Автоматическая рекомендация не выдана"}</h3><p>${recommended ? "Максимальный МД среди решений с покрытием ≥99,2%, прогнозным OTIF ≥96% и полностью размещённым месячным выпуском." : "Ни одно рассчитанное решение не прошло одновременно пороги покрытия 99,2%, прогнозного OTIF 96% и полного размещения программы. Сначала устраните ограничения, а не выбирайте только по МД."}</p><p><b>Экономика:</b> ${mb.margin > ma.margin ? "B" : "A"} даёт больший МД. Δ B−A ${fmt((mb.margin - ma.margin) / 1e6, 2)} млн ₽.</p><p><b>Сервис:</b> ${sa.rate === null || sb.rate === null ? "неполная выборка обязательств" : (sb.rate > sa.rate ? "B" : "A") + " выше по OTIF; сравнивайте исходные обещания"}.</p><p class="panel-note">Это правило учебного выбора, не оптимизационное доказательство. Незаграфикованный месяц не считается допустимым. Данные профиля также доступны в таблицах ниже.</p></div></section></div><section class="panel"><div class="panel-head"><h2>Матрица всех версий и сценариев</h2></div><div class="table-wrap"><table>${th(["Версия / сценарий", "МД, млн ₽", "Покрытие", "OTIF · прогноз", "Исполнимость программы", "Итог"])}<tbody>${matrix.map((x) => `<tr><td>${esc(x.w.meta?.editionName)}<small>${esc(x.w.meta?.caseName)}</small></td><td>${fmt(x.m.margin / 1e6, 2)}</td><td>${fmt(x.m.coverage || 0, 1)}%</td><td>${x.o.rate === null ? "Нет обязательств" : fmt(x.o.rate, 1) + "%"}</td><td>${!x.scheduled ? "Не рассчитано" : x.physical ? "✓ Размещена" : "! Есть неразмещённый выпуск"}</td><td>${badge(x.ok ? "✓ Проходит пороги" : "! Требует решения", x.ok ? "green" : "amber")}</td></tr>`).join("")}</tbody></table></div></section>`;
  return `<div class="compare-picker"><label>Версия / сценарий A<select id="compare-a">${options(a)}</select></label><label>Версия / сценарий B<select id="compare-b">${options(b)}</select></label>${btn("Создать альтернативу", "config", "primary")}</div>${profilePanel}${a === b ? '<div class="callout warn">Выбрано одно решение. Создайте альтернативный сценарий для содержательного сравнения.</div>' : ""}<section class="panel"><div class="panel-head"><div><h2>Сравнение A / B и Бизнес-план</h2><p>Единый период и срез. Межсценарная Δ B−A показана отдельно от отклонения к БП.</p></div></div><div class="table-wrap"><table>${th(["Показатель", "БП", "A", "B", "Δ A к БП", "Δ B к БП", "B − A"])}<tbody>${metricRows.map(([label, x, y, bp]) => `<tr><td>${label}</td><td>${fmt(bp, 1)}</td><td>${fmt(x, 1)}</td><td>${fmt(y, 1)}</td><td>${difference(x, bp)}</td><td>${difference(y, bp)}</td><td>${difference(y, x)}</td></tr>`).join("")}<tr><td>OTIF · прогноз</td><td>${serviceTarget(c.d, c.ui.month, c.ui.plant)}%</td><td>${sa.rate === null ? "—" : fmt(sa.rate, 1) + "%"}</td><td>${sb.rate === null ? "—" : fmt(sb.rate, 1) + "%"}</td><td colspan="3">Выборка: ${sa.total} / ${sb.total} целых заказов</td></tr></tbody></table></div></section><section class="panel"><div class="panel-head"><div><h2>Мост изменения маржинального дохода B − A</h2><p>Изменение выручки минус изменение каждой статьи затрат = изменение МД.</p></div></div><div class="waterfall">${changes.map((x) => `<button data-action="cost-detail" data-id="${x.key}"><span>${esc(x.label)}</span><i class="${x.delta >= 0 ? "gain" : "loss"}" style="width:${(Math.abs(x.delta) / max) * 70}%"></i><b>${x.delta > 0 ? "+" : ""}${fmt(x.delta / 1e6, 2)} млн ₽</b></button>`).join("")}</div><p class="panel-note">Итого Δ МД: ${fmt((mb.margin - ma.margin) / 1e6, 2)} млн ₽. Больший МД не означает приемлемый сервис или допустимость расписания.</p></section><section class="panel"><div class="panel-head"><h2>Тепловая карта Δ МД B − A · продукт × месяц</h2></div><div class="table-wrap"><table class="coverage-heatmap">${th(["Продукт", ...Array.from({ length: 12 }, (_, i) => String(i + 1))])}<tbody>${c.d.item
    .filter(
      (i) =>
        i.itemtype === "FG" && (s.group === "ALL" || i.itemgroup === s.group),
    )
    .map(
      (item) =>
        `<tr><th scope="row">${esc(item.proddescr)}</th>${Array.from(
          { length: 12 },
          (_, i) => {
            const month = `2027-${String(i + 1).padStart(2, "0")}`,
              pick = (w: typeof a) =>
                sum(
                  w.plan!.allocations.filter(
                    (x) =>
                      x.month === month &&
                      x.item === item.item &&
                      (s.plant === "ALL" || x.plant === s.plant),
                  ),
                  (x) => x.margin,
                ),
              delta = pick(b) - pick(a);
            return `<td><button class="heat-cell ${delta < 0 ? "low" : "normal"}" data-action="month" data-id="${month}">${delta > 0 ? "+" : ""}${fmt(delta / 1e6, 2)}</button></td>`;
          },
        ).join("")}</tr>`,
    )
    .join(
      "",
    )}</tbody></table></div></section><div class="analytics-grid"><section class="panel"><div class="panel-head"><h2>Параметры A</h2></div>${parameters(a.config)}</section><section class="panel"><div class="panel-head"><h2>Параметры B</h2></div>${parameters(b.config)}</section></div>`;
}
type WorkspaceLike = Context["w"];
