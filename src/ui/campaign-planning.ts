import { settingValue } from "../model/settings";
import { orderOTIF } from "../model/order-service";
import { quantityFactor } from "../model/presentation";
import { campaignDashboard } from "./campaign-dashboard";
import { selectedMonths } from "../model/selection";
import { periodLabel } from "./periods";
import type { Context } from "./context";
import { esc, fmt, btn, badge } from "./helpers";
import {
  campaignTotals,
  operationStage,
  familyPolicy,
} from "../model/campaign-planning";
import { sum } from "../model/types";
const button = (label: string, action: string, id: string, kind = "outline") =>
  btn(label, action, kind, `data-id="${esc(id)}"`);
export function planningScreen(c: Context) {
  const { d, w, ui } = c;
  const plants = d.loc.filter(
    (l) =>
      l.loc_type === "PLANT" &&
      (ui.plant === "ALL" || ui.plant === l.loc) &&
      (!ui.plants?.length || ui.plants.includes(l.loc)),
  );
  const plant = plants.some((p) => p.loc === ui.campaignPlant)
    ? ui.campaignPlant!
    : plants[0]?.loc || "KS";
  const campaigns = Object.values(w.campaignPrograms || {})
    .filter((p) => selectedMonths(ui).includes(p.month))
    .flatMap((p) => p.campaigns)
    .filter(
      (g) =>
        g.plant === plant &&
        (ui.group === "ALL" ||
          d.item.find((i) => i.item === g.item)?.itemgroup === ui.group),
    );
  const unit = ui.analyticsUnit || "M3",
    q = (item: string, n: number) => n * quantityFactor(d, item, unit);
  return (
    campaignDashboard(c) +
    `<section class="panel campaign-registry"><div class="panel-head"><div><h2>Программа выпуска · ${d.loc.find((l) => l.loc === plant)?.locdescr || plant}</h2><p>Только выбранный завод; период — ${periodLabel(ui)}. Завод подробностей выбирается выше. Кампании сформированы расчётом версии. При утверждении IBP программа переносится в календарь; неразмещённый объём остаётся видимым с причиной. Заказы занимают свободный прогнозный объём размещённых кампаний.</p></div></div><div class="table-wrap"><table><thead><tr><th>Кампания / продукт</th><th>Месяц</th><th>Площадка</th><th>Сформировано, ${unit === "T" ? "т" : "м³"}</th><th>Заказы / прогноз</th><th>Старт / лот / маршрут</th></tr></thead><tbody>${
      campaigns
        .map(
          (g) =>
            `<tr><td>${button(g.id, "planning-card", g.id, "subtle")}<small>${esc(d.item.find((i) => i.item === g.item)?.proddescr || g.item)}</small></td><td>${esc(g.month)}</td><td>${esc(g.plant)}</td><td>${fmt(q(g.item, g.qty), 1)}</td><td>${fmt(
              q(
                g.item,
                sum(
                  g.assignments.filter((a) => a.kind === "order"),
                  (a) => a.qty,
                ),
              ),
              1,
            )} / ${fmt(
              q(
                g.item,
                sum(
                  g.assignments.filter((a) => a.kind !== "order"),
                  (a) => a.qty,
                ),
              ),
              1,
            )}</td><td>${esc(g.earliest)}<small>Лот ≤ ${fmt(g.lotSize, 1)} ${esc(g.unit)} · ${esc(g.source || "Автоподбор")}</small></td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="6">Нет кампаний в выбранном срезе.</td></tr>'
    }</tbody></table></div></section><section class="panel"><h2>Предложения для IBP</h2><p>Предложения не меняют месячный выпуск и обязательства без отдельного согласования и пересчёта.</p>${
      (w.campaignProposals || [])
        .filter(
          (p) =>
            p.fromPlant === plant && selectedMonths(ui).includes(p.fromMonth),
        )
        .map(
          (p) =>
            `<p>${esc(p.item)} · ${fmt(p.qty, 1)} ${esc(p.unit)} · ${esc(p.fromMonth)} → ${esc(p.toMonth)} / ${esc(p.toPlant)} · ${esc(p.reason)} ${button("Отозвать", "planning-discard", p.id)}</p>`,
        )
        .join("") || '<p class="panel-note">Нет предложений.</p>'
    }</section>`
  );
}
export function planningCard(c: Context, id: string) {
  const { w, d, ui } = c;
  const g = Object.values(w.campaignPrograms || {})
    .flatMap((p) => p.campaigns)
    .find((g) => g.id === id);
  if (!g) return "<p>Кампания не найдена</p>";
  const lots = (w.campaigns || []).filter(
    (l) => l.planningId === id && l.month === g.month,
  );
  const ops = w.operations.filter((o) => o.planningId === id);
  const flows = (w.supplyFlows || []).filter((f) => f.planningId === id);
  const versions = d.production_version.filter(
    (v) => v.loc === g.plant && v.item === g.item,
  );
  const policy = familyPolicy(d, g.item);
  if (w.config.demoRevision) {
    const scope = { month: g.month, plant: g.plant, item: g.item };
    policy.min = settingValue(d, w.config, "campaignMin", scope, 10);
    policy.max = settingValue(d, w.config, "campaignMax", scope, 400);
  }
  const waits = flows
    .filter((f) => f.source === "production")
    .map((f) => ({
      ...f,
      hours:
        (Date.parse(f.needed + "Z") - Date.parse(f.available + "Z")) / 3600000,
    }));
  return `<h3>${esc(g.plant)} · ${esc(d.item.find((i) => i.item === g.item)?.proddescr || g.item)} · ${fmt(g.qty, 1)} ${esc(g.unit)}</h3><p>${esc(id)} · очередь ${g.sequence + 1} · ${g.locked ? "зафиксирована" : "не фиксирована"}. Семейство: точный SKU + маршрут + атрибуты + старт ${g.startFrom}. Демо минимум / максимум ${policy.min} / ${policy.max}; малая остаточная кампания допустима с предупреждением.</p><div class="action-row">${button("Открыть на Ганте", "planning-gantt", id)}${button("Разделить пополам: предпросмотр", "planning-split", id)}</div>
 <form id="planning-split-form"><input type="hidden" name="campaignId" value="${esc(id)}"/><label>Размер первой части, ${esc(g.unit)}<input type="number" name="qty" step="0.1" min="0.1" max="${g.qty - 0.1}" value="${Math.round(g.qty * 5) / 10}" required/></label><button class="btn outline" type="submit">Предпросмотр разделения по объёму</button></form>
 <form id="planning-edit-form"><input type="hidden" name="campaignId" value="${esc(id)}"/><div class="form-grid"><label>Не ранее<input type="date" name="earliest" value="${g.earliest}" required/></label><label>Максимум лота<input name="lotSize" type="number" step="0.1" min="1" max="100" value="${g.lotSize}" required/></label><label>Версия / ресурс пресса<select name="source"><option value="">Автоподбор</option>${versions.map((v) => `<option value="${esc(v.prodsource)}" ${g.source === v.prodsource ? "selected" : ""}>${esc(v.prodsource)} · ${esc(v.routing)}</option>`).join("")}</select></label></div><button class="btn primary" type="submit">Предпросмотр параметров</button></form>
 <h3>Распределение выпуска</h3><div class="table-scroll"><table><thead><tr><th>Назначение</th><th>Строка заказа</th><th>Количество</th><th>Запрошенная дата клиента</th><th>Исходное обещание</th><th>Прогноз отгрузки</th></tr></thead><tbody>${g.assignments
   .map((a) => {
     const l = w.orders.flatMap((o) => o.lines).find((l) => l.id === a.lineId);
     return `<tr><td>${a.kind === "order" ? button(a.orderId, "planning-order", a.orderId, "subtle") : "Прогноз IBP"}</td><td>${esc(a.lineId)}</td><td>${fmt(a.qty, 2)} ${esc(g.unit)}</td><td>${esc(w.orders.find((o) => o.id === a.orderId)?.requested || "—")}</td><td>${esc(l?.promised || "—")}</td><td>${esc(l?.forecast || l?.cause || "—")}</td></tr>`;
   })
   .join("")}</tbody></table></div>
 <h3>Исполняемые лоты → операции</h3><div class="table-scroll"><table><thead><tr><th>Лот</th><th>Сформировано / размещено</th><th>Готовность</th><th>Причина остатка</th><th>Операции</th></tr></thead><tbody>${lots.map((l) => `<tr><td>${button(l.id, "campaign", l.id, "subtle")}</td><td>${fmt(l.qty, 1)} / ${fmt(l.scheduled, 1)}</td><td>${esc(l.ready)}</td><td>${esc(l.reason)}</td><td>${ops.filter((o) => o.batch === l.id).length}</td></tr>`).join("")}</tbody></table></div>
 <h3>Баланс произведённых партий</h3><p>Выпущено = потреблено следующими переделами + назначено получателям ГП + остаток округления / минимальной партии. Остаток не переиспользуется как запас.</p><div class="table-scroll planning-flow-table"><table><thead><tr><th>Изделие / выпуск</th><th>Произведено</th><th>Потреблено</th><th>Назначено ГП</th><th>Остаток</th></tr></thead><tbody>${(
   w.productionOutputs || []
 )
   .filter((o) => o.planningId === id)
   .map(
     (o) =>
       `<tr><td>${esc(o.item)}<small>${esc(o.operationId)}</small></td><td>${fmt(o.qty, 3)} ${esc(o.unit)}</td><td>${fmt(o.consumed, 3)}</td><td>${fmt(o.allocated, 3)}</td><td>${fmt(o.residual, 3)}</td></tr>`,
   )
   .join("")}</tbody></table></div>
 <h3>Количественные связи обеспечения · ${flows.length}</h3><p>Каждая связь — точное потребление компонента по BOM / qty_basis, единица указана отдельно. Произведённый полуфабрикат не резервируется повторно как запас. Округлённые излишки партий не переиспользуются автоматически.</p><div class="table-scroll planning-flow-table"><table><thead><tr><th>Компонент / место</th><th>Источник</th><th>Потребитель</th><th>Количество</th><th>Доступно / нужно</th><th>Буфер / ожидание</th></tr></thead><tbody>${flows
   .map((f) => {
     const to = ops.find((o) => o.id === f.to);
     const policy = d.campaign_policy?.find(
       (p) => p.stage === operationStage(to || { pool: "" }),
     );
     const hours = waits.find((x) => x.id === f.id)?.hours || 0;
     return `<tr><td>${esc(f.item)}<small>${esc(f.loc)}</small></td><td>${esc(f.source)}<small>${esc(f.from)}</small></td><td>${button(f.to, "operation", f.to, "subtle")}</td><td>${fmt(f.qty, 3)} ${esc(f.unit)}</td><td>${esc(f.available)}<small>${esc(f.needed)}</small></td><td>${f.source === "production" ? fmt(hours, 1) + " ч" : "—"} ${hours > Number(policy?.max_wait_hours) ? badge("Превышено ожидание", "amber") : ""}${f.unit === "M3" && f.qty > Number(policy?.buffer_limit_m3) ? badge("Превышен буфер", "amber") : ""}</td></tr>`;
   })
   .join("")}</tbody></table></div>
 <details><summary>Предложить перенос для согласования IBP</summary><form id="planning-proposal-form"><input type="hidden" name="campaignId" value="${esc(id)}"/><div class="form-grid"><label>Месяц<input type="month" min="2027-01" max="2027-12" name="toMonth" value="${ui.month}" required/></label><label>Площадка<select name="toPlant">${[...new Set(d.prodsource_sp.filter((s) => s.item === g.item).map((s) => s.loc))].map((loc) => `<option ${loc === g.plant ? "selected" : ""}>${esc(loc)}</option>`).join("")}</select></label><label>Причина<input name="reason" required/></label></div><button class="btn outline" type="submit">Предпросмотр предложения</button></form></details>`;
}
export function planningImpact(before: Context, after: Context) {
  const scope = [
    before.ui.month,
    before.ui.plant,
    before.ui.analyticsUnit || "M3",
    before.ui.group,
    before.d,
  ] as const;
  const a = campaignTotals(before.w, ...scope),
    b = campaignTotals(after.w, ...scope);
  const risk = (c: Context) =>
    c.w.orders.filter(
      (o) =>
        o.status === "CONFIRMED" &&
        o.lines.some(
          (l) => l.promised.startsWith(c.ui.month) && !orderOTIF(c.d, o).good,
        ),
    ).length;
  const changed = after.w.orders
    .flatMap((o) =>
      o.lines.map((l) => ({
        o,
        l,
        old: before.w.orders
          .find((x) => x.id === o.id)
          ?.lines.find((x) => x.id === l.id),
      })),
    )
    .filter(
      (x) => x.l.forecast !== x.old?.forecast || x.l.ready !== x.old?.ready,
    );
  const newProposals = (after.w.campaignProposals || []).filter(
    (p) => !before.w.campaignProposals?.some((x) => x.id === p.id),
  );
  return `${newProposals.map((p) => `<div class="callout"><div><strong>Предложение, не выполненный перенос</strong><p>${esc(p.item)} · ${fmt(p.qty, 1)} ${esc(p.unit)} · ${esc(p.fromPlant)} / ${esc(p.fromMonth)} → ${esc(p.toPlant)} / ${esc(p.toMonth)}. ${esc(p.reason)}. После согласования потребуется отдельное изменение IBP и перепроверка зависимых месяцев.</p></div></div>`).join("")}<p>Это пробный расчёт на копии версии. Исходные обещания неизменны. Применение заменит кампании, операции, резервы, прогнозы, логистические окна и добавочные затраты одним действием.</p><table><thead><tr><th>Показатель</th><th>До</th><th>После</th></tr></thead><tbody>${[
    ["Сформировано", a.formed, b.formed],
    ["Размещено", a.scheduled, b.scheduled],
    ["Не размещено", a.unplaced, b.unplaced],
    ["Рисковые заказы, сеть", risk(before), risk(after)],
    [
      "Наладки, ч, сеть",
      sum(before.w.operations, (o) => o.setup),
      sum(after.w.operations, (o) => o.setup),
    ],
    [
      "Доп. переходы, ₽, сеть",
      sum(before.w.operations, (o) => o.transitionCost || 0),
      sum(after.w.operations, (o) => o.transitionCost || 0),
    ],
    [
      "Маржа IBP с детализацией, ₽",
      before.w.plan?.margin || 0,
      after.w.plan?.margin || 0,
    ],
  ]
    .map(
      ([name, a, b]) =>
        `<tr><td>${name}</td><td>${fmt(Number(a), 2)}</td><td>${fmt(Number(b), 2)}</td></tr>`,
    )
    .join(
      "",
    )}</tbody></table><h3>Изменённые строки заказов · ${changed.length}</h3><div class="table-scroll planning-flow-table"><table><thead><tr><th>Заказ</th><th>Запрошенная дата клиента</th><th>Обещание</th><th>Прогноз до → после</th><th>Причина</th></tr></thead><tbody>${changed.map(({ o, l, old }) => `<tr><td>${esc(o.id)}</td><td>${esc(o.requested)}</td><td>${esc(l.promised)}</td><td>${esc(old?.forecast || "нет")} → ${esc(l.forecast || "нет")}</td><td>${esc(l.cause)}</td></tr>`).join("")}</tbody></table></div>${btn("Применить атомарно", "planning-apply", "primary")}${btn("Отменить предпросмотр", "close-modal", "outline")}`;
}
