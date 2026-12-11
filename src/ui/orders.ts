import { defaultMarginTarget } from "../model/demand-economics";
import { productionDate, stockLine } from "../model/order-timeline";
import { orderWorkflow, orderQuotaImpact } from "./order-workflow";
import { quantityFactor, isApproved } from "../model/presentation";
import { monthlyCovered } from "../model/ibp-confirmation";
import {
  ordersAnalytics,
  orderEconomics,
  orderMarginLabel,
  acceptanceCriteria,
} from "./order-analytics";
import { orderOTIF } from "../model/order-service";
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
  fmt,
  esc,
  icon,
  badge,
  btn,
  th,
  empty,
  date,
  month,
  groupNames,
} from "./helpers";
import {
  quotas,
  quotaRemaining,
  quotaUsage,
  getQuota,
  risk,
  quotaGroup,
} from "../model/orders";
import { sum, diffDays, num } from "../model/types";
export function ordersScreen(c: Context) {
  const { d, w, ui } = c;
  const aatp = w.portfolioAATP || {
    minimumMargin: defaultMarginTarget(d),
    expandWindow: false,
    toleranceDays: 10,
  };
  const qs = quotas(d, w).filter(
    (q) =>
      inPeriod(q.month, ui) &&
      (ui.plant === "ALL" || q.plant === ui.plant) &&
      (ui.group === "ALL" ||
        q.group === ui.group ||
        (ui.group === "PLY" && q.group === "FILM")),
  );
  if (!c.draft && !w.orders.length)
    return `<section class="panel"><h2>Портфель пуст</h2><p>В этой версии пока нет заявок и обязательств.</p>${btn("+ Новый заказ", "new-order", "primary")}</section>`;
  const order =
    c.draft || w.orders.find((o) => o.id === ui.orderId) || w.orders[0];
  const portfolio = w.orders.filter(
    (o) =>
      inPeriod(o.requested, ui) &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === o.item)?.itemgroup === ui.group) &&
      (ui.plant === "ALL" ||
        o.lines.some((l) => l.plant === ui.plant) ||
        o.status === "REQUEST"),
  );
  const ontime = (o: typeof order) =>
    o.status === "CONFIRMED" && orderOTIF(d, o).good;
  const sourced = portfolio.filter(
    (o) =>
      (!ui.orderSource ||
        ui.orderSource === "all" ||
        o.lines.some((l) => l.source === ui.orderSource)) &&
      (o.status === "REQUEST"
        ? ui.orderRequests !== false
        : ui.orderConfirmed !== false),
  );
  const filtered = sourced.filter(
    (o) =>
      (!ui.orderQuick ||
        ui.orderQuick === "all" ||
        (ui.orderQuick === "review"
          ? !!o.reviewReasons?.length
          : ui.orderQuick === "otif"
            ? ontime(o)
            : ui.orderQuick === "request"
              ? o.status === "REQUEST"
              : o.status === "CONFIRMED" && !ontime(o))) &&
      (!ui.orderSource ||
        ui.orderSource === "all" ||
        o.lines.some((l) => l.source === ui.orderSource)),
  );
  const ibpValid = isApproved(w);
  const ibpOrders = portfolio.filter(
    (o) => o.status !== "CANCELLED" && monthlyCovered(o) + 0.05 >= o.qty,
  );
  const ibpKpi = `<div class="kpis"><div class="kpi"><div class="kpi-label">Обеспечены утверждённым IBP</div><div class="kpi-value">${ibpValid ? ibpOrders.length : 0}<small>заказов</small></div><p>${ibpValid ? "Месячный объём, не обещание точной даты" : "Нет действующего утверждения IBP"}</p><p>${
    ibpValid
      ? fmt(
          sum(
            portfolio.filter((o) => o.status !== "CANCELLED"),
            (o) =>
              monthlyCovered(o) *
              quantityFactor(d, o.item, ui.analyticsUnit || "M3"),
          ),
        )
      : "0"
  } ${ui.analyticsUnit === "T" ? "т" : "м³"} обеспечено, включая частичное покрытие</p></div><div class="kpi"><div class="kpi-label">Требуется решение пользователя</div><div class="kpi-value">${portfolio.filter((o) => o.reviewReasons?.length).length}</div><p>Отклонения OTIF, МД или обеспечения</p></div></div>`;
  const quick = `<section class="panel portfolio-summary"><div class="panel-head"><div><h2>Портфель заказов · ${periodLabel(ui)}</h2><p>Заказы января–марта 2027. Обязательства потребляют прогноз IBP, не добавляются поверх него. Утверждение IBP обеспечивает объём месяца. Календарные обязательства подтверждаются отдельно через AATP.</p></div><div class="aatp-launch">${btn("Запустить AATP по всему портфелю", "portfolio-aatp", "primary")}<details class="aatp-options"><summary>Параметры</summary><div><label>Минимальная маржинальность AATP, %<input id="aatp-margin" type="number" min="0" max="100" step="0.1" value="${Number.isFinite(aatp.minimumMargin) ? aatp.minimumMargin : ""}"/></label><label class="check-line"><input id="aatp-expand" type="checkbox" ${aatp.expandWindow ? "checked" : ""}/> Расширить окно допуска поставки (OTIF)</label><label>Допуск автоподтверждения, ± дней<input id="aatp-days" type="number" min="7" max="31" step="1" value="${Number.isFinite(aatp.toleranceDays) ? aatp.toleranceDays : ""}" ${aatp.expandWindow ? "" : "disabled"}/></label><p>Без расширения — ±7 дней. Параметры действуют только при запуске AATP в текущей версии. Стандартный OTIF остаётся ±7 дней; дата клиента не меняется.</p></div></details></div>${btn("Снять календарные подтверждения", "reset-calendar", "outline")}${btn("Снять все подтверждения", "reset-confirmations", "outline")}${btn("Обновить портфель · +5 заявок / 4000 т", "refresh-portfolio", "outline")}${btn("+ Новый заказ", "new-order", "primary")}</div><div class="portfolio-quick">${[
    ["all", "Все", sourced.length],
    ["otif", "✓ OTIF · прогноз", sourced.filter(ontime).length],
    [
      "risk",
      "! Риск срока / объёма",
      sourced.filter((o) => o.status === "CONFIRMED" && !ontime(o)).length,
    ],
    ["request", "Заявки", sourced.filter((o) => o.status === "REQUEST").length],
    [
      "review",
      "Нужно решение",
      sourced.filter((o) => o.reviewReasons?.length).length,
    ],
  ]
    .map(
      ([id, label, count]) =>
        `<button data-action="order-quick" data-id="${id}" aria-pressed="${(ui.orderQuick || "all") === id}"><strong>${count}</strong>${label}</button>`,
    )
    .join("")}</div><div class="chip-list">${[
    ["all", "Любое обеспечение"],
    ["PRODUCTION", "Под производство"],
    ["STOCK", "Со склада"],
  ]
    .map(
      ([id, label]) =>
        `<button data-action="order-source" data-id="${id}" aria-pressed="${(ui.orderSource || "all") === id}">${label}</button>`,
    )
    .join(
      "",
    )}</div><div class="order-checks"><label><input type="checkbox" id="orders-confirmed" ${ui.orderConfirmed !== false ? "checked" : ""}>Подтверждённые</label><label><input type="checkbox" id="orders-requests" ${ui.orderRequests !== false ? "checked" : ""}>Заявки</label></div></section>`;
  const committed = w.orders.find((o) => o.id === order.id);
  const active =
    committed?.status === "CONFIRMED" || committed?.status === "SHIPPED";
  const attr = d.item_attributes.find((i) => i.item === order.item);
  const offer = c.offer?.orderId === order.id ? c.offer : undefined;
  const lines = active ? committed!.lines : offer?.lines || [];
  return `<div class="orders-screen">${ibpKpi}${quick}${ordersAnalytics(c, portfolio)}<details class="panel"><summary>Коммерческие квоты по площадкам и сегментам</summary><section class="quota-panel"><div class="panel-head"><div><h2>Коммерческие квоты</h2><p>Месяц отгрузки × группа × сегмент × площадка · ${esc(w.versions.at(-1)?.id || "исходная публикация CSV")}</p></div><div class="quota-summary">${badge(ui.mode === "control" ? "Эталон Д‑104" : "Версия для aATP", "green")}${btn("Параметры квот", "show-parameters", "subtle")}${btn("Все площадки", "clear-plant", "subtle")}</div></div><div class="table-wrap quota-table"><table>${th(["Площадка", "Месяц отгрузки", "Группа", "Сегмент", "Лимит", "Занято до демо", "Заказы", "Свободно", "Ед."])}<tbody>${qs
    .sort(
      (a, b) =>
        (a.group === "FILM" ? -1 : 1) - (b.group === "FILM" ? -1 : 1) ||
        a.plant.localeCompare(b.plant),
    )
    .map(
      (q) =>
        `<tr class="${q.group === quotaGroup(d, order.item) && [order.segment, "OTHER"].includes(q.segment) ? "highlight-row" : ""}"><td><strong>${esc(d.loc.find((l) => l.loc === q.plant)?.locdescr.replace("Свеза ", ""))}</strong></td><td>${month(q.month)}</td><td>${esc(q.group)}</td><td>${esc(d.demand_stream.find((s) => s.dmdstream === q.segment)?.descr || "Прочие сегменты")}</td><td>${fmt(q.limit, 1)}</td><td>${fmt(q.before, 1)}</td><td>${fmt(quotaUsage(w, q) - q.before, 1)}</td><td class="bold ${quotaUsage(w, q) > q.limit ? "warning" : "positive"}">${fmt(quotaRemaining(w, q), 1)}${quotaUsage(w, q) > q.limit ? badge("Превышение", "amber") : ""}</td><td>${q.group === "BIO" ? "т" : "м³"}</td></tr>`,
    )
    .join(
      "",
    )}</tbody></table>${qs.length ? "" : empty("Квот в срезе нет", "Измените фильтры или опубликуйте согласованный план.")}</div></section></details>
 <div class="order-workspace"><section class="panel order-list"><div class="panel-head"><h2>Заказы <span class="count">${filtered.length}</span></h2>${btn("+ Новый", "new-order", "subtle")}</div><p class="panel-note">Фильтры применяются к списку. Открытая карточка сохраняется независимо от быстрого фильтра.</p><div class="order-search">${icon("search", 16)}<input id="order-search" aria-label="Поиск заказа" placeholder="Номер, продукт или покупатель" value="${esc(ui.search)}"/></div>${filtered
   .filter(
     (o) =>
       !ui.search ||
       [
         o.id,
         o.item,
         o.customer,
         d.item.find((i) => i.item === o.item)?.proddescr || "",
         d.loc.find((l) => l.loc === o.customer)?.locdescr || "",
       ]
         .join(" ")
         .toLowerCase()
         .includes(ui.search.toLowerCase()),
   )
   .map(
     (o) =>
       `<button class="order-row ${o.reviewReasons?.length ? "requires-review" : ""} ${order.id === o.id ? "active" : ""}" data-action="open-order" data-id="${esc(o.id)}"><div><strong>${esc(o.id)}</strong>${badge(o.status === "CONFIRMED" ? "Подтверждён" : o.status === "CANCELLED" ? "Отменён" : o.status === "SHIPPED" ? "Отгружен" : o.reviewReasons?.length ? "Требуется решение пользователя" : "Заявка", o.status === "CONFIRMED" ? "green" : "")}</div><p>${esc(d.item.find((i) => i.item === o.item)?.proddescr || o.item)} <small>${esc(o.item)}</small> <span>${fmt(o.qty, 1)} ${d.item.find((i) => i.item === o.item)?.baseuom === "T" ? "т" : "м³"}</span></p><small>${esc(d.loc.find((l) => l.loc === o.customer)?.locdescr)}</small><small class="order-requested">Запрошено клиентом: <time datetime="${esc(o.requested)}">${date(o.requested)}</time></small><div class="order-margin">${orderMarginLabel(c, o)}</div></button>`,
   )
   .join("")}</section>
 <section class="panel order-card"><div class="panel-head"><div><div class="eyebrow">ЗАЯВКА → ПРОВЕРКА → ПОДТВЕРЖДЕНИЕ</div><h2>${esc(order.id)} <span class="secondary">/</span> ${esc(d.item.find((i) => i.item === order.item)?.proddescr)}</h2></div>${badge(active ? (ontime(order) ? "✓ OTIF · в окне ±7 дней" : "! OTIF · вне окна / нет обеспечения") : order.reviewReasons?.length ? "Нужно решение" : "Заявка", active ? (ontime(order) ? "green" : "red") : "amber")}</div>${orderWorkflow(c, order, !!active, offer)}${acceptanceCriteria(c.d, order)}
 ${order.reviewReasons?.length && !active ? `<div class="order-review-banner" role="note"><strong>Требуется решение пользователя</strong><ul>${order.reviewReasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul><small>Проверьте обеспечение → сравните даты → подтвердите допустимый вариант.</small></div>` : ""}${order.reviewReasons?.length && order.aatpProposal ? `<details class="aatp-review"><summary>Предыдущее предложение AATP</summary><p>Не зарезервировано. Для подтверждения повторите проверку.</p>${order.aatpProposal.lines.length ? `<div class="table-wrap"><table data-no-selection>${th(["Площадка / источник", "Объём", "Запрошенная дата клиента", "Прогноз производства", "Готовность", "Отгрузка", "Поставка"])}<tbody>${order.aatpProposal.lines.map((l) => `<tr><td>${esc(l.plant)} · ${l.source === "STOCK" ? "Запас" : "Производство"}</td><td>${fmt(l.qty, 1)}</td><td>${date(order.requested)}</td><td>${stockLine(l) ? "Из запаса" : date(productionDate(w, order, l))}</td><td>${date(l.ready)}</td><td>${date(l.forecast || l.promised)}</td><td>${date(l.delivery || "")}</td></tr>`).join("")}</tbody></table></div>` : `<p>Полного физического предложения нет.</p>`}</details>` : ""}<form id="order-form" class="order-form"><label>Номер заказа<input name="id" value="${esc(order.id)}" ${active ? "disabled" : ""} required/></label><label>Покупатель<select name="customer" ${active ? "disabled" : ""}>${d.loc
   .filter(
     (l) =>
       l.loc_type === "CUSTOMER" ||
       (l.loc.startsWith("C") && l.loc_type !== "PLANT"),
   )
   .map(
     (l) =>
       `<option value="${l.loc}" ${order.customer === l.loc ? "selected" : ""}>${esc(l.locdescr)}</option>`,
   )
   .join(
     "",
   )}</select></label><label>Сегмент<select name="segment" ${active ? "disabled" : ""}>${d.demand_stream.map((s) => `<option value="${s.dmdstream}" ${order.segment === s.dmdstream ? "selected" : ""}>${esc(s.descr)}</option>`).join("")}</select></label><label>Точный SKU<select name="item" ${active ? "disabled" : ""}>${d.item
   .filter((i) => i.itemtype === "FG")
   .map(
     (i) =>
       `<option value="${i.item}" ${order.item === i.item ? "selected" : ""}>${esc(i.item)} · ${esc(i.proddescr)}</option>`,
   )
   .join(
     "",
   )}</select></label><label>Объём, ${d.item.find((i) => i.item === order.item)?.baseuom === "T" ? "т" : "м³"}<input name="qty" type="number" min="0.1" step="0.1" value="${order.qty}" ${active ? "disabled" : ""}/></label><label>Запрошенная дата поставки клиента<input name="requested" type="date" min="2027-01-01" max="2027-03-31" value="${order.requested}" ${active ? "disabled" : ""}/></label><label>Старт маршрута<select name="startFrom" ${active ? "disabled" : ""}><option value="veneer" ${order.startFrom === "veneer" ? "selected" : ""}>Подготовленный шпон</option><option value="log" ${order.startFrom === "log" ? "selected" : ""}>Круглый лес · полный маршрут</option></select></label><div class="order-checks"><label title="Разрешает частичное обеспечение заказа несколькими партиями и датами. Общий объём и OTIF проверяются по всему заказу; допуск поставки — ±7 дней от требуемой даты."><input type="checkbox" name="split" ${order.split ? "checked" : ""} ${active ? "disabled" : ""}/> Разрешить дробление</label><label><input type="checkbox" name="multiplant" ${order.multiplant ? "checked" : ""} ${active ? "disabled" : ""}/> Несколько площадок</label></div></form>
 <div class="sku-spec">${icon("box", 18)}<span>${attr ? `${esc(attr.length_mm)} × ${esc(attr.width_mm)} × ${esc(attr.thickness_mm)} мм · ${esc(attr.grade)} · ${esc(attr.finish)}` : "Нет размерных атрибутов"} <em>Демонстрационная спецификация</em></span></div>
 ${
   active
     ? `<div class="promise-summary"><div><small>Запрошенная дата клиента</small><strong>${date(order.requested)}</strong></div><div><small>Подтверждено</small><strong>${lines.map((l) => date(l.promised)).join(" / ")}</strong></div><div><small>Текущий прогноз</small><strong class="${!orderOTIF(d, order).good ? "warning" : ""}">${lines.map((l) => date(l.forecast)).join(" / ")}</strong></div><div><small>Объём риска</small><strong class="warning">${fmt(
         sum(
           lines.filter(
             (l) => !orderOTIF(d, { ...order, qty: l.qty, lines: [l] }).good,
           ),
           (l) => l.qty,
         ),
         1,
       )} ${d.item.find((i) => i.item === order.item)?.baseuom === "T" ? "т" : "м³"}</strong></div></div>`
     : `<div class="action-row">${btn(icon("search", 16) + " Проверить aATP", "check-order", "primary")}<span class="secondary small-text">Шаг 2 · источник, дата и свободная квота. Без резервов.</span></div>`
 }
 ${
   offer || active
     ? `<div class="offer-heading"><h3>${active ? "Подтверждённые строки и прогноз" : "Предложение обеспечения"}</h3>${badge(active ? "Зафиксировано" : offer?.complete ? "Можно подтвердить" : "Нет полного предложения", active || offer?.complete ? "green" : "amber")}</div><div class="table-wrap"><table class="offer-table">${th(["Площадка / источник", "Объём", "Запрошенная дата клиента", "Прогноз производства", "Готовность", "Отгрузка / обещано", "Прогноз отгрузки / риск", "Прогноз поставки", "Квота после", ""])}<tbody>${lines
         .map((l) => {
           const q = getQuota(
             d,
             w,
             l.promised.slice(0, 7),
             l.plant,
             order.item,
             order.segment,
           );
           return `<tr><td><strong>${esc(d.loc.find((p) => p.loc === l.plant)?.locdescr.replace("Свеза ", ""))}</strong><small>${l.source === "STOCK" ? "Со склада" : "Под производство"}</small></td><td class="bold">${fmt(l.qty, 1)}</td><td>${date(order.requested)}</td><td>${stockLine(l) ? "Из запаса" : date(productionDate(w, order, l))}</td><td>${date(l.ready)}</td><td>${date(l.promised)}</td><td>${date(l.forecast)}${l.forecast > l.promised ? badge("+" + diffDays(l.forecast, l.promised) + " дня", "amber") : ""}<small class="warning">${esc(l.cause)}</small></td><td>${date(l.delivery || "")}</td><td>${q ? fmt(active ? quotaRemaining(w, q) : quotaRemaining(w, q) - (orderQuotaImpact(c, order, lines).find((x) => x.quota.key === q.key)?.needed || 0), 1) : "Нет квоты"}</td><td>${active ? `<button class="text-btn" data-action="batch" data-id="${l.batch}">Партия ${icon("arrow", 14)}</button>${l.shipped >= l.qty ? badge("Отгружено", "green") : `<span class="secondary">Плановая отгрузка</span>`}` : ""}</td></tr>`;
         })
         .join("")}</tbody></table></div>${
         offer && !active
           ? `<div class="offer-reasons">${
               offer.complete
                 ? `<p class="positive">${icon("check", 16)} ${fmt(
                     sum(lines, (l) => l.qty),
                     1,
                   )} из ${fmt(order.qty, 1)} обеспечено. ${lines.some((l) => l.promised > order.requested) ? "Часть объёма предложена позднее запроса." : ""}</p>`
                 : ""
             }${!offer.complete ? offer.reasons.map((r) => `<p>${icon("alert", 14)} ${esc(r)}</p>`).join("") : ""}</div><div class="action-row">${btn("Подтвердить заказ " + icon("check", 16), "confirm-order", "primary", offer.complete ? "" : "disabled")}<span class="secondary small-text">Шаг 3 · зафиксировать квоту, материалы и обещанную дату.</span></div>`
           : ""
       }`
     : ""
 }
 ${
   active
     ? `<div class="action-row separated">${btn("Показать на Ганте " + icon("arrow", 15), "order-gantt", "primary")}${btn("Отменить неотгружённое", "cancel-order", "danger")}<span class="secondary small-text">Исходное обещание: ${esc(committed?.originalPromise)}</span></div>${lines
         .filter((l) => l.forecast > l.promised)
         .map(
           (l) =>
             `<div class="callout warn">${icon("clock")}<div><strong>${l.plant}: риск +${diffDays(l.forecast, l.promised)} дня на ${fmt(l.qty)} ${d.item.find((i) => i.item === order.item)?.baseuom === "T" ? "т" : "м³"}</strong><p>Прогноз не меняет обещание. Для нового обещания проверяется квота месяца отгрузки.</p></div>${btn("Согласовать новый срок", "change-promise", "", 'data-id="' + l.id + '"')}</div>`,
         )
         .join("")}`
     : ""
 }
 <section class="order-economics"><h3>МД заказа · ${active ? "плановый" : "потенциальный до подтверждения"}</h3>${orderMarginLabel(c, order)}<p class="panel-note">Демо-расчёт на весь объём заказа по месячной экономике; не фактические затраты исполнения и не подтверждение покрытия.</p></section>${active ? orderEconomics(c, order) : ""}<details class="linked-campaigns"><summary>Подробности IBP и связанные кампании</summary><p>Обеспечение месяца: ${ibpValid ? fmt(monthlyCovered(order), 1) : "0"} / ${fmt(order.qty, 1)} ${d.item.find((i) => i.item === order.item)?.baseuom === "T" ? "т" : "м³"} · ${ibpValid && monthlyCovered(order) + 0.05 >= order.qty ? "полное" : "частичное / не утверждено"}. ${ibpValid ? esc([...new Set((order.ibpCoverage || []).map((l) => l.planVersion || ""))].join(", ")) : ""} Это не календарное обещание.</p><div class="quota-details">${
   lines
     .map((l) => {
       const q = getQuota(
         d,
         w,
         l.promised.slice(0, 7),
         l.plant,
         order.item,
         order.segment,
       );
       return `<div><strong>${esc(d.loc.find((x) => x.loc === l.plant)?.locdescr || l.plant)}</strong><small>${month(l.promised.slice(0, 7))} · ${esc(order.segment)}</small><p>${q && quotaRemaining(w, q) >= (active ? 0 : orderQuotaImpact(c, order, lines).find((x) => x.quota.key === q.key)?.needed || 0) ? "✓ Квоты достаточно" : "! Недостаточно квоты"}</p><small>Лимит ${fmt(q?.limit || 0, 1)} · свободно ${fmt(q ? quotaRemaining(w, q) : 0, 1)} · строка ${fmt(l.qty, 1)}</small></div>`;
     })
     .join("") || "Выполните проверку aATP"
 }</div><h4>Связанные производственные кампании</h4><ul>${
   Object.values(w.campaignPrograms || {})
     .flatMap((p) => p.campaigns)
     .filter(
       (g) =>
         g.assignments.some((a) => a.orderId === order.id) ||
         (!active &&
           g.item === order.item &&
           lines.some(
             (l) => l.plant === g.plant && l.promised.startsWith(g.month),
           )),
     )
     .map(
       (g) =>
         `<li><button class="text-btn" data-action="planning-card" data-id="${esc(g.id)}">№${g.sequence + 1} · ${esc(g.id)}</button> · ${fmt(g.qty, 1)} · ${esc(g.plant)}</li>`,
     )
     .join("") ||
   "<li>Производство не требуется либо после подтверждения нужно пересчитать версию для привязки кампаний.</li>"
 }</ul></details><details class="alternatives"><summary>Допуски и альтернативные площадки для ${esc(order.item)}</summary><div class="alternative-grid">${d.loc
   .filter((l) => l.loc_type === "PLANT")
   .map((l) => {
     const vs = d.production_version.filter(
       (v) => v.item === order.item && v.loc === l.loc,
     );
     const enabled = vs.filter((v) =>
       d.availability.some(
         (a) =>
           a.scenario === w.scenario &&
           a.prodsource === v.prodsource &&
           a.enabled === "1",
       ),
     );
     return `<div><strong>${esc(l.locdescr.replace("Свеза ", ""))}</strong>${badge(enabled.length ? "Допущен" : vs.length ? "Отключён параметрами версии" : "Нет допуска", enabled.length ? "green" : "")}<small>${enabled.map((v) => esc(v.prodver)).join(" · ") || "Выпуск недоступен"}</small></div>`;
   })
   .join("")}</div></details>

 </section></div></div>`;
}
