import {
  productionDate,
  stockLine,
  forecastOrder,
  portfolioOrders,
} from "../model/order-timeline";
import { monthlyCovered } from "../model/ibp-confirmation";
import { demandPotential } from "../model/demand-economics";
import type { Context } from "./context";
import type { Order, Data } from "../model/types";
import { sum } from "../model/types";
import { orderOTIF } from "../model/order-service";
import { quotas, quotaUsage } from "../model/orders";
import { quantityFactor, isApproved } from "../model/presentation";
import { selectedMonths } from "../model/selection";
import { esc, fmt, date, th, badge, month, groupNames } from "./helpers";
export function obligationsTable(c: Context, orders: Order[]) {
  const { d, w } = c;
  const loc = (id: string) => d.loc.find((l) => l.loc === id)?.locdescr || id;
  return `<div class="table-wrap obligations-table"><table data-no-selection>${th(["Заказ / клиент", "Продукт", "Кол-во, т", "МД заказа, млн ₽", "Запрошенная дата клиента", "Обеспечение", "Производство → отгрузка → поставка", "OTIF / отклонение", "Статус", "Подтверждение IBP"])}<tbody>${
    orders
      .map((o) => {
        const forecast = forecastOrder(o);
        const lines = forecast.lines;
        const valid = isApproved(w);
        const covered = valid ? monthlyCovered(o) : 0;
        const s = orderOTIF(d, forecast),
          stock = lines.filter(stockLine);
        return `<tr class="${o.reviewReasons?.length ? "requires-review" : ""}"><td><button class="text-btn" data-action="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button><small>${esc(loc(o.customer))}</small></td><td>${esc(d.item.find((i) => i.item === o.item)?.proddescr || o.item)}</td><td>${fmt(o.qty * quantityFactor(d, o.item, "T"), 1)}</td><td>${orderMarginLabel(c, o)}</td><td>${date(o.requested)}</td><td>${[...new Set(lines.map((l) => (stockLine(l) ? "Со склада" : l.source === "MIXED" ? "Запас + производство" : "Под производство")))].join(" / ") || "Не проверено"}<details><summary>Партии и место отгрузки</summary>${lines.map((l) => `<p>${fmt(l.qty * quantityFactor(d, o.item, "T"), 1)} т · ${esc(loc(l.dispatchLoc || l.path.at(-2) || l.sourceLoc || l.plant + "_FG"))}<br>Производство: ${esc(loc(l.plant))} · ${date(l.ready)}</p>`).join("")}<p>Запас доступен: ${stock.map((l) => `${fmt(l.qty * quantityFactor(d, o.item, "T"), 1)} т · ${date(l.ready)}`).join("; ") || "—"}</p><p>Происхождение запаса: ${stock.map((l) => `входящий остаток IBP на ${date(l.promised.slice(0, 7) + "-01")} · ${esc(loc(l.sourceLoc || l.plant + "_FG"))}`).join("; ") || "—"}</p></details></td><td>${lines.length ? lines.map((l) => `<div class="portfolio-dates"><small>${esc(l.batch)} · ${fmt(l.qty * quantityFactor(d, o.item, "T"), 1)} т</small><span>Производство: <b>${stockLine(l) ? "Из запаса" : date(productionDate(w, forecast, l))}</b></span><span>Отгрузка: <b>${date(l.forecast)}</b></span>${l.delivery ? `<span>Поставка: <b>${date(l.delivery)}</b></span>` : ""}</div>`).join("") : "Не рассчитано"}</td><td>${o.status === "CONFIRMED" || !!o.aatpProposal ? badge(s.good ? "✓ OTIF" : "! Вне OTIF", s.good ? "green" : "red") : "—"}<small>${s.delta === null ? "" : (s.delta > 0 ? "+" : "") + s.delta + " дн."}</small></td><td>${o.status === "REQUEST" ? "Заявка" : o.status === "CONFIRMED" ? "Подтверждён" : o.status === "SHIPPED" ? "Отгружен" : "Отменён"}${o.status === "CONFIRMED" ? `<small>${o.confirmation?.method === "AUTO" ? "Подтверждён автоматически" : o.confirmation?.method === "MANUAL" ? "Вручную пользователем" : "Способ подтверждения не сохранён"}</small>` : ""}${acceptanceCriteria(d, o)}${o.reviewReasons?.length ? `<small class="warning">Требуется решение: ${esc(o.reviewReasons.join(" · "))}</small>` : ""}</td><td>${!valid ? "Не утверждено" : covered + 0.05 >= o.qty ? "Обеспечено полностью" : covered > 0 ? "Обеспечено частично" : "Не обеспечено"}<small>${fmt(covered, 1)} / ${fmt(o.qty, 1)} ${d.item.find((i) => i.item === o.item)?.baseuom === "T" ? "т" : "м³"}</small></td></tr>`;
      })
      .join("") ||
    '<tr><td colspan="10">Нет заказов в выбранном срезе</td></tr>'
  }</tbody></table></div>`;
}

export function ordersAnalytics(c: Context, orders: Order[]) {
  const { d, w, ui } = c,
    confirmed = orders.filter((o) => o.status === "CONFIRMED"),
    good = confirmed.filter((o) => orderOTIF(d, o).good).length,
    rate = confirmed.length ? (100 * good) / confirmed.length : null,
    target = 95;
  const mode = ui.otifDimension || "plant";
  const keys = (o: Order) =>
    mode === "plant"
      ? [...new Set(o.lines.map((l) => l.plant))]
      : mode === "warehouse"
        ? [
            ...new Set(
              o.lines.map(
                (l) => l.sourceLoc || l.path.at(-2) || l.plant + "_FG",
              ),
            ),
          ]
        : [mode === "client" ? o.customer : o.item];
  const ids = [...new Set(confirmed.flatMap(keys))];
  const label = (id: string) =>
    mode === "product"
      ? d.item.find((i) => i.item === id)?.proddescr || id
      : d.loc.find((l) => l.loc === id)?.locdescr || id;
  const quotaView = ui.quotaDimension || "product";
  const qs = quotas(d, w).filter(
    (q) =>
      selectedMonths(ui).includes(q.month) &&
      (ui.plant === "ALL" || q.plant === ui.plant),
  );
  const entries = selectedMonths(ui).flatMap((m) => {
    const q = qs.filter((q) => q.month === m),
      groups = [
        ...new Set(
          q.map((q) => (quotaView === "segment" ? q.segment : q.group)),
        ),
      ];
    return groups
      .filter(
        (key) =>
          ui.group === "ALL" || quotaView === "segment" || key === ui.group,
      )
      .map((key) => {
        const eligible = orders.filter(
          (o) =>
            o.requested.startsWith(m) &&
            (quotaView === "segment"
              ? o.segment === key
              : d.item.find((i) => i.item === o.item)?.itemgroup === key),
        );
        const rows = q.filter(
          (q) => (quotaView === "segment" ? q.segment : q.group) === key,
        );
        const qty = sum(
          eligible,
          (o) => o.qty * quantityFactor(d, o.item, "T"),
        );
        const limit = sum(rows, (q) => {
          const published =
            w.versions.find((v) => v.id === q.version)?.plan || w.plan!;
          const mix = published.allocations.filter(
            (a) =>
              a.month === q.month &&
              a.plant === q.plant &&
              d.item.find((i) => i.item === a.item)?.itemgroup === q.group &&
              (a.segment === q.segment ||
                (q.segment === "OTHER" && a.segment !== "DIST")),
          );
          const native = sum(mix, (a) => a.qty);
          const factor = native
            ? sum(mix, (a) => a.qty * quantityFactor(d, a.item, "T")) / native
            : quantityFactor(
                d,
                d.item.find((i) => i.itemgroup === q.group)?.item || "",
                "T",
              );
          return q.limit * factor;
        });
        return {
          month: m,
          key,
          label:
            quotaView === "segment"
              ? d.demand_stream.find((s) => s.dmdstream === key)?.descr || key
              : groupNames[key] || key,
          qty,
          limit,
          orders: eligible,
        };
      });
  });
  const active = orders.filter(
    (o) => o.status === "REQUEST" || o.status === "CONFIRMED",
  );
  const known = active.filter((o) => o.lines.length || o.aatpProposal);
  const forecastGood = known.filter(
    (o) => orderOTIF(d, forecastOrder(o)).good,
  ).length;
  const max =
      Math.max(1, ...entries.map((r) => Math.max(r.qty, r.limit))) * 1.06,
    x = (n: number) => (100 * n) / max;
  return `<div class="orders-analytics"><div class="callout"><div><strong>OTIF = поставка всего заказа в окне ±7 дней от требуемой даты клиента</strong><p>Прогноз, не факт исполнения. В исходной версии — воспроизводимый контрольный прогноз конечных мощностей. После изменения параметров — предварительные даты месячного плана до перепроверки Ганта; после расчёта Ганта — связанные операции и перевозки. Фильтры портфеля ниже переключают только его строки. Статус заказа и месячное обеспечение IBP показаны отдельно.</p></div></div><div class="kpis service-kpis">${[
    ["Заказов", orders.length],
    ["Подтверждено", confirmed.length],
    ["Вовремя и полностью", good],
    ["OTIF подтверждений", rate === null ? "—" : fmt(rate, 1) + "%"],
    [
      "OTIF · портфель",
      known.length
        ? fmt((100 * forecastGood) / Math.max(1, active.length), 1) + "%"
        : "—",
    ],
    ["Без проверки AATP", active.length - known.length],
    [
      "Δ портфеля к цели 95%",
      known.length
        ? fmt((100 * forecastGood) / Math.max(1, active.length) - target, 1) +
          " п.п."
        : "—",
    ],
  ]
    .map(
      ([k, v]) =>
        `<div class="kpi"><div class="kpi-label">${k}</div><div class="kpi-value">${v}</div></div>`,
    )
    .join(
      "",
    )}</div><section class="panel"><div class="panel-head"><h2>OTIF по цепочке поставок</h2><label>Разрез<select id="otif-dimension">${[
    ["plant", "Заводы"],
    ["warehouse", "Склады отгрузки"],
    ["client", "Клиенты"],
    ["product", "Продукты"],
  ]
    .map(
      ([id, l]) =>
        `<option value="${id}" ${mode === id ? "selected" : ""}>${l}</option>`,
    )
    .join("")}</select></label></div><div class="otif-comparison">${
    ids
      .map((id) => {
        const oo = confirmed.filter((o) => keys(o).includes(id)),
          v = (100 * oo.filter((o) => orderOTIF(d, o).good).length) / oo.length;
        return `<div class="otif-compare-row"><span>${esc(label(id))}<small>${oo.length} заказов</small></span><div class="otif-track"><i style="width:${v}%" class="${v >= target ? "positive-fill" : "negative-fill"}"></i><b style="left:${target}%" title="Цель ${target}%"></b></div><strong class="${v >= target ? "positive" : "warning"}">${fmt(v, 1)}% <small>${fmt(v - target, 1)} п.п.</small></strong></div>`;
      })
      .join("") || "<p>Нет подтверждённых заказов</p>"
  }</div></section><section class="panel"><div class="panel-head"><div><h2>Портфель / квота S&OP</h2><p>Тонны квоты — по SKU-миксу соответствующей публикации; коммерческий лимит в родных единицах не меняется.</p></div><div class="chip-list">${[
    ["product", "По продуктам"],
    ["segment", "По сегментам клиентов"],
  ]
    .map(
      ([id, l]) =>
        `<button data-action="quota-dimension" data-id="${id}" aria-pressed="${quotaView === id}">${l}</button>`,
    )
    .join(
      "",
    )}</div></div><div class="quota-legend"><span><i class="fill"></i>Портфель в пределах квоты</span><span><i class="over"></i>Сверх квоты</span><span><i class="marker"></i>Квота S&OP</span></div><div class="quota-chart">${selectedMonths(
    ui,
  )
    .map(
      (m) =>
        `<div class="quota-month"><h3>${month(m)}</h3>${entries
          .filter((r) => r.month === m)
          .map(
            (q) =>
              `<details class="quota-entry"><summary class="quota-row ${q.qty > q.limit ? "over" : q.qty > q.limit * 0.85 ? "near" : ""}"><span class="quota-label"><b>${esc(q.label)}</b>${q.qty > q.limit ? `<small class="warning">Сверх квоты +${fmt(q.qty - q.limit, 1)} т</small>` : ""}</span><span class="quota-track"><i class="quota-fill" style="width:${x(Math.min(q.qty, q.limit))}%"></i>${q.qty > q.limit ? `<i class="quota-over" style="left:${x(q.limit)}%;width:${x(q.qty - q.limit)}%"></i>` : ""}<b class="quota-marker" style="left:${x(q.limit)}%"></b></span><span class="quota-value"><strong>${q.limit ? fmt((q.qty / q.limit) * 100) : "—"}%</strong><small>${fmt(q.qty, 1)} / ${fmt(q.limit, 1)} т</small></span></summary>${obligationsTable(c, q.orders)}</details>`,
          )
          .join("")}</div>`,
    )
    .join(
      "",
    )}</div></section><section class="panel"><div class="panel-head"><h2>Портфель заказов</h2><div class="portfolio-filters" aria-label="Фильтр портфеля заказов">${[
    ["all", "Все"],
    ["request", "Заявки"],
    ["confirmed", "Подтверждён"],
    ["outside", "Вне OTIF"],
  ]
    .map(
      ([id, label]) =>
        `<button data-action="portfolio-filter" data-id="${id}" aria-pressed="${(ui.portfolioFilter || "all") === id}">${label} <b>${portfolioOrders(d, orders, id).length}</b></button>`,
    )
    .join(
      "",
    )}</div></div>${obligationsTable(c, portfolioOrders(d, orders, ui.portfolioFilter))}</section></div>`;
}
export function orderEconomics(c: Context, o: Order) {
  const aa = c.w.plan!.allocations.filter(
      (a) =>
        a.customer === o.customer &&
        a.item === o.item &&
        a.month === o.requested.slice(0, 7),
    ),
    qty = sum(aa, (a) => a.qty),
    share = qty ? o.qty / qty : 0,
    revenue = sum(aa, (a) => a.cost + a.margin) * share;
  const costs = Object.assign({}, ...[]);
  for (const a of aa)
    for (const [k, v] of Object.entries(a.costs || {}))
      costs[k] = (costs[k] || 0) + v * share;
  const labels: Record<string, string> = {
    raw: "Сырьё",
    semi: "Полуфабрикаты",
    finished: "Производство",
    conversion: "Переработка",
    electricity: "Электроэнергия",
    road: "Автотранспорт",
    rail: "Ж/д транспорт",
    sea: "Морская перевозка",
    handling: "Перевалка",
    holding: "Хранение",
  };
  const total = sum(aa, (a) => a.cost) * share;
  return `<section class="order-economics"><h3>Маржинальность заказа · расчёт IBP</h3><p class="panel-note">Доля месячного распределения клиент × SKU. Фактические затраты исполнения не получены.</p><dl class="parameter-grid"><div><dt>Выручка</dt><dd>${fmt(revenue)} ₽</dd></div>${Object.entries(
    costs,
  )
    .map(
      ([k, v]) =>
        `<div><dt>${labels[k] || k}</dt><dd>${fmt(Number(v))} ₽</dd></div>`,
    )
    .join(
      "",
    )}<div><dt>Полная себестоимость</dt><dd>${fmt(total)} ₽</dd></div><div><dt>Маржинальный доход</dt><dd class="${revenue >= total ? "positive" : "warning"}">${fmt(revenue - total)} ₽ · ${revenue ? fmt((100 * (revenue - total)) / revenue, 1) : "—"}%</dd></div></dl></section>`;
}

/** Comparable monthly unit economics, not actual ledger costs or double-counted allocation. */
export function orderMargin(c: Context, o: Order) {
  const all = c.w.plan!.allocations.filter(
    (a) => a.item === o.item && a.month === o.requested.slice(0, 7),
  );
  const own = all.filter((a) => a.customer === o.customer),
    rows = own.length ? own : all,
    qty = sum(rows, (a) => a.qty);
  if (qty > 0) {
    const revenue = (sum(rows, (a) => a.cost + a.margin) / qty) * o.qty,
      margin = (sum(rows, (a) => a.margin) / qty) * o.qty;
    return {
      revenue,
      margin,
      rate: revenue ? (margin / revenue) * 100 : 0,
      basis: own.length
        ? "Месячная экономика клиент × SKU"
        : "Демо-расчёт по SKU месяца",
    };
  }
  const estimate = demandPotential(c.d, c.w, {
    id: o.id,
    month: o.requested.slice(0, 7),
    customer: o.customer,
    item: o.item,
    segment: o.segment,
    unit: c.d.item.find((i) => i.item === o.item)?.baseuom || "M3",
    requested: o.qty,
    covered: 0,
    allocations: [],
    reason: "",
  });
  return estimate
    ? {
        margin: estimate.margin,
        rate: estimate.rate,
        revenue: estimate.rate ? estimate.margin / (estimate.rate / 100) : 0,
        basis: "Демо-расчёт без количественных лимитов",
      }
    : null;
}
export function orderMarginLabel(c: Context, o: Order) {
  const q = orderMargin(c, o);
  return q
    ? `<span title="${esc(q.basis)}">${fmt(q.margin / 1e6, 2)} млн ₽ · ${fmt(q.rate, 1)}%</span><small>${o.status === "REQUEST" ? "Потенциальный МД · заявка" : "Плановый МД"}</small>`
    : "Нет экономического маршрута";
}

export function acceptanceCriteria(d: Data, o: Order) {
  const days = o.confirmation?.acceptanceWindowDays;
  if (!days || days <= 7) return "";
  return `<small class="aatp-acceptance-note ${orderOTIF(d, o).good ? "" : "warning"}">Принят по расширенному допуску ±${esc(days)} дней · ${orderOTIF(d, o).good ? "в стандартном OTIF ±7 дней" : "вне стандартного OTIF ±7 дней"}</small>`;
}
