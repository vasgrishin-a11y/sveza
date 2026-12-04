import { quantityFactor } from "../model/presentation";
import { campaignDashboard } from "./campaign-dashboard";
import { selectedMonths } from "../model/selection";
import { periodLabel } from "./periods";
import type { Context } from "./context";
import { esc, fmt, btn, badge } from "./helpers";
import {
  campaignTotals,
  STAGE_NAMES,
  operationStage,
  familyPolicy,
  bufferDiagnostics,
} from "../model/campaign-planning";
import { sum } from "../model/types";
import type {
  CampaignStage,
  ProductionCampaign,
} from "../model/campaign-types";
const button = (label: string, action: string, id: string, kind = "outline") =>
  btn(label, action, kind, `data-id="${esc(id)}"`);
export function planningScreen(c: Context) {
  return (
    campaignDashboard(c) +
    `<details class="panel campaign-registry" ${c.ui.campaignRegistryOpen ? "open" : ""}><summary>Управление кампаниями · исходные единицы, реестры и атомарный предпросмотр</summary><p class="panel-note">Верхняя аналитика пересчитывает единицы отображения. В формах изменения ниже используются родные единицы SKU (м³ для фанеры и плит, т для биотоплива).</p>${planningRegistry(c)}</details>`
  );
}
function planningRegistry(c: Context) {
  const { w, d, ui } = c;
  const unit = ui.analyticsUnit || "M3";
  const q = (item: string, n: number) => n * quantityFactor(d, item, unit);
  const accept = (r: { plant: string; item: string }) =>
    (ui.plant === "ALL" || r.plant === ui.plant) &&
    (ui.group === "ALL" ||
      d.item.find((i) => i.item === r.item)?.itemgroup === ui.group);
  const totalsFor = (month: string) => {
    const p = w.campaignPrograms?.[month],
      cc = p?.status === "stale" ? [] : (p?.campaigns || []).filter(accept),
      ids = new Set(cc.map((c) => c.id));
    const planned = sum(
        w.plan!.rows.filter((r) => r.month === month && accept(r)),
        (r) => q(r.item, r.production),
      ),
      formed = sum(cc, (c) => q(c.item, c.qty)),
      scheduled =
        p?.status === "scheduled"
          ? sum(p.summaries?.filter((s) => ids.has(s.id)) || [], (s) =>
              q(cc.find((c) => c.id === s.id)!.item, s.scheduled),
            )
          : 0;
    return {
      planned,
      formed,
      scheduled,
      unformed: Math.max(0, planned - formed),
      unplaced: Math.max(0, formed - scheduled),
    };
  };
  if (selectedMonths(ui).length > 1) {
    return `<section class="panel"><div class="panel-head"><div><h2>Кампании · ${periodLabel(ui)}</h2><p>Сводка выбранных месяцев. Для действий и реестров операций откройте один месяц. Непосещённые месяцы не выдаются за рассчитанные.</p></div></div><div class="table-wrap"><table><thead><tr><th>Месяц</th><th>IBP</th><th>Сформировано</th><th>Размещено в последнем расчёте</th><th>Не сформировано</th><th>Статус</th></tr></thead><tbody>${selectedMonths(
      ui,
    )
      .map((month) => {
        const t = totalsFor(month),
          p = w.campaignPrograms?.[month],
          ids = new Set(
            p?.campaigns
              .filter(
                (c) =>
                  (ui.plant === "ALL" || c.plant === ui.plant) &&
                  (ui.group === "ALL" ||
                    d.item.find((i) => i.item === c.item)?.itemgroup ===
                      ui.group),
              )
              .map((c) => c.id),
          ),
          scheduled = sum(
            p?.summaries?.filter((s) => ids.has(s.id)) || [],
            (r) =>
              q(p!.campaigns.find((c) => c.id === r.id)!.item, r.scheduled),
          );
        return `<tr><td>${button(month, "month", month)}</td><td>${fmt(t.planned, 1)} ${unit}</td><td>${fmt(t.formed, 1)}</td><td>${p?.status === "scheduled" ? fmt(scheduled, 1) : "Нет актуального расчёта"}</td><td>${fmt(t.unformed, 1)}</td><td>${p?.status === "scheduled" ? "Расчёт сохранён" : p?.status === "stale" ? "Устарел" : "Нужен расчёт"}</td></tr>`;
      })
      .join("")}</tbody></table></div></section>`;
  }
  const p = w.campaignPrograms?.[ui.month];
  const totals = totalsFor(ui.month);
  const groups = (p?.campaigns || []).filter(
    (g) =>
      (ui.plant === "ALL" || g.plant === ui.plant) &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === g.item)?.itemgroup === ui.group),
  );
  const ids = new Set(groups.map((g) => g.id));
  const operationById = new Map(w.operations.map((o) => [o.id, o]));
  const ops = w.operations.filter((o) => ids.has(o.planningId || ""));
  const stages =
    w.stageCampaigns?.filter((s) => s.planningIds.some((id) => ids.has(id))) ||
    [];
  const stage = ui.planningStage || "press";
  const atRisk = w.orders.filter(
    (o) =>
      o.status === "CONFIRMED" &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === o.item)?.itemgroup === ui.group) &&
      o.lines.some(
        (l) =>
          l.promised.startsWith(ui.month) &&
          (ui.plant === "ALL" || l.plant === ui.plant) &&
          (!l.forecast || l.forecast > l.promised),
      ),
  ).length;
  const bp = sum(
    d.campaign_bp?.filter(
      (r) =>
        r.month === ui.month && (ui.plant === "ALL" || r.plant === ui.plant),
    ) || [],
    (r) => Number(r.setup_hours),
  );
  const row = (g: ProductionCampaign) => {
    const lots = (w.campaigns || []).filter(
      (l) => l.planningId === g.id && l.month === ui.month,
    );
    const placed = sum(lots, (l) => l.scheduled);
    const policy = familyPolicy(d, g.item);
    return `<tr><td><input type="checkbox" aria-label="Выбрать ${esc(g.id)}" data-planning-select="${esc(g.id)}" ${(ui.planningSelected || []).includes(g.id) ? "checked" : ""}/></td><td>${button(g.id, "planning-card", g.id, "subtle")}<small>${esc(g.item)} · ${g.locked ? "🔒 фиксирована" : g.qty < policy.min ? "Малая / остаточная" : "сформирована"}</small></td><td>${esc(g.plant)}</td><td>${fmt(g.qty, 1)} ${g.unit === "T" ? "т" : "м³"}</td><td>${fmt(
      sum(
        g.assignments.filter((a) => a.kind === "order"),
        (a) => a.qty,
      ),
      1,
    )} / ${fmt(
      sum(
        g.assignments.filter((a) => a.kind === "forecast"),
        (a) => a.qty,
      ),
      1,
    )}</td><td>${fmt(placed, 1)} / ${fmt(g.qty - placed, 1)}</td><td>${esc(g.earliest)}<small>Лот ≤ ${fmt(g.lotSize, 1)} · ${esc(g.source || "Автоподбор маршрута")}</small></td><td>${button("↑", "planning-up", g.id)}${button("↓", "planning-down", g.id)}${button(g.locked ? "Снять фиксацию" : "Фиксировать", "planning-lock", g.id)}</td></tr>`;
  };
  return `<div class="callout"><div><strong>IBP → кампании → исполняемые лоты → операции</strong><p>Объёмы взяты из месячного плана, не добавлены к нему. Сформировано ≠ размещено. Общие заказы, материалы, дневные мощности и логистика. Учебные семейства, переходы, буферы и фиксированный БП — из CSV.</p></div>${badge(p?.status === "scheduled" ? "Расписание рассчитано" : p?.status === "stale" ? "Требуется перепроверка" : "Нужен расчёт", p?.status === "scheduled" && totals.unplaced < 0.01 ? "green" : "amber")}</div>
 <div class="planning-kpis">${[
   ["План IBP", totals.planned],
   ["Сформировано", totals.formed],
   ["Размещено", totals.scheduled],
   ["Не сформировано", totals.unformed],
   ["Не размещено", totals.unplaced],
 ]
   .map(
     ([label, v]) =>
       `<div class="panel"><small>${label}</small><strong>${fmt(Number(v), 1)}</strong><span>${unit === "T" ? "т" : "м³"}</span></div>`,
   )
   .join(
     "",
   )}<div class="panel"><small>Наладки / рисковые заказы</small><strong>${fmt(
   sum(ops, (o) => o.setup),
   1,
 )} ч / ${atRisk}</strong><span>БП наладок: ${fmt(bp, 1)} ч · сеть/площадка, все продукты</span></div></div>
 <section class="panel"><div class="panel-head"><div><h2>Материальный поток месяца</h2><p>Этапы определены фактическим маршрутом. Ламинирование — только там, где оно требуется. Это не суммирование объёмов разных переделов.</p></div></div><div class="planning-flow">${(
   Object.entries(STAGE_NAMES) as [CampaignStage, string][]
 )
   .map(([id, name]) => {
     const ss = stages.filter((s) => s.stage === id);
     return `<button data-action="planning-stage" data-id="${id}" aria-pressed="${stage === id}"><small>${name}</small><strong>${ss.length} ресурсных серий</strong><span>${fmt(
       sum(ss, (s) => s.run),
       1,
     )} ч работы · ${fmt(
       sum(ss, (s) => s.setup),
       1,
     )} ч наладок</span><span>Доп. переходы ${fmt(sum(ss, (s) => s.extraCost))} ₽</span></button>`;
   })
   .join("")}</div></section>
 <details class="panel"><summary>Потребности выпуска · ${p?.needs.filter((n) => ui.plant === "ALL" || n.plant === ui.plant).length || 0} · первичный баланс заказов и прогноза</summary><div class="table-scroll planning-flow-table"><table><thead><tr><th>Потребность</th><th>Площадка / изделие</th><th>Назначение</th><th>Нужно</th><th>Назначено кампаниям</th><th>Не обеспечено</th></tr></thead><tbody>${(
   p?.needs || []
 )
   .filter(
     (n) =>
       (ui.plant === "ALL" || n.plant === ui.plant) &&
       (ui.group === "ALL" ||
         d.item.find((i) => i.item === n.item)?.itemgroup === ui.group),
   )
   .map((n) => {
     const assigned = sum(
       groups.flatMap((g) => g.assignments).filter((a) => a.needId === n.id),
       (a) => a.qty,
     );
     return `<tr><td>${esc(n.id)}</td><td>${esc(n.plant)} / ${esc(n.item)}</td><td>${esc(n.orderId || "Прогноз IBP")}</td><td>${fmt(n.qty, 1)} ${esc(n.unit)}</td><td>${fmt(assigned, 1)}</td><td>${fmt(Math.max(0, n.qty - assigned), 1)}</td></tr>`;
   })
   .join("")}</tbody></table></div></details>
 <section class="panel"><div class="panel-head"><div><h2>Программа выпуска · ${groups.length} кампаний</h2><p>Одна строка может покрывать несколько заказов и прогноз. Сортировка действует внутри площадки; физический ресурс выбирается из разрешённой версии производства.</p></div><div class="action-row">${btn("Сформировать заново", "planning-form", "outline")}${btn("Объединить выбранные", "planning-merge", "outline")}${btn("Предпросмотр размещения", "planning-schedule", "primary")}</div></div><div class="table-scroll"><table><thead><tr><th>Выбор</th><th>Кампания / изделие</th><th>Площадка</th><th>Сформировано</th><th>Заказы / прогноз</th><th>Размещено / остаток</th><th>Начало / лот / маршрут</th><th>Действия с предпросмотром</th></tr></thead><tbody>${groups.map(row).join("") || '<tr><td colspan="8">Нет выпуска в выбранном срезе</td></tr>'}</tbody></table></div></section>
 <section class="panel"><div class="panel-head"><div><h2>Реестр этапа · ${STAGE_NAMES[stage]}</h2><p>Серия = последовательные совместимые операции на конкретной линии. Количества показаны по ресурсу и изделию, без двойного сложения между переделами.</p></div></div><div class="tabs">${Object.entries(
   STAGE_NAMES,
 )
   .map(([id, name]) =>
     button(name, "planning-stage", id, stage === id ? "primary" : "outline"),
   )
   .join(
     "",
   )}</div><div class="table-scroll"><table><thead><tr><th>Серия / линия</th><th>Изделие</th><th>Кампании / лоты</th><th>Прошло через ресурс</th><th>Окно</th><th>Работа / наладка, ч</th><th>Переходы, ₽</th></tr></thead><tbody>${
   stages
     .filter((s) => s.stage === stage)
     .map(
       (s) =>
         `<tr><td>${esc(s.id)}<small>${esc(s.resource)} · ${esc(s.pool)}</small></td><td>${esc(s.item)}</td><td>${s.planningIds
           .filter((id) => ids.has(id))
           .map((id) => button(id, "planning-card", id, "subtle"))
           .join("")}<small>${s.batches.length} лотов</small></td><td>${fmt(
           sum(
             s.operationIds.map((id) => operationById.get(id)!),
             (o) => o.qty,
           ),
           1,
         )} ${esc(d.item.find((i) => i.item === s.item)?.baseuom)}</td><td>${esc(s.start)}<small>${esc(s.end)}</small></td><td>${fmt(s.run, 1)} / ${fmt(s.setup, 1)}</td><td>${fmt(s.extraCost)}</td></tr>`,
     )
     .join("") ||
   '<tr><td colspan="7">Операции этого этапа отсутствуют</td></tr>'
 }</tbody></table></div></section>
 <details class="panel"><summary>Диагностика межоперационных буферов и ожиданий</summary><p>Учебные пороги — предупреждения, не жёсткий оптимизатор ограниченных буферов. Пик считается по реальным интервалам выпуска → потребления, отдельно для каждой единицы.</p><table><thead><tr><th>Площадка / этап</th><th>Пиковый НЗП / порог</th><th>Макс. ожидание / порог</th></tr></thead><tbody>${bufferDiagnostics(
   d,
   w,
 )
   .filter((r) => ui.plant === "ALL" || r.plant === ui.plant)
   .map(
     (r) =>
       `<tr><td>${esc(r.plant)} / ${STAGE_NAMES[r.stage]}</td><td>${fmt(r.peak, 1)} ${esc(r.unit)} / ${r.bufferLimit === null ? "нет порога" : fmt(r.bufferLimit)} ${r.bufferLimit !== null && r.peak > r.bufferLimit ? badge("Превышение", "amber") : ""}</td><td>${fmt(r.maxWait, 1)} / ${fmt(r.waitLimit)} ч ${r.maxWait > r.waitLimit ? badge("Превышение", "amber") : ""}</td></tr>`,
   )
   .join("")}</tbody></table></details>
 <section class="panel"><h2>Предложения для IBP</h2><p>Перенос месяца или площадки не выполняется сдвигом на Ганте. Предложение — на согласование: текущий выпуск, запасы, обещания и БП не изменяются. Нужен отдельный пересчёт IBP и зависимых месяцев.</p>${(w.campaignProposals || []).map((x) => `<p>${esc(x.id)} · ${esc(x.item)} · ${fmt(x.qty, 1)} ${esc(x.unit)} · ${esc(x.fromPlant)} / ${esc(x.fromMonth)} → ${esc(x.toPlant)} / ${esc(x.toMonth)} · ${esc(x.reason)} ${button("Отозвать", "planning-discard", x.id)}</p>`).join("") || '<p class="panel-note">Нет предложений. Создайте предложение из карточки кампании.</p>'}</section>`;
}
export function planningCard(c: Context, id: string) {
  const { w, d, ui } = c;
  const g = w.campaignPrograms?.[ui.month]?.campaigns.find((g) => g.id === id);
  if (!g) return "<p>Кампания не найдена</p>";
  const lots = (w.campaigns || []).filter(
    (l) => l.planningId === id && l.month === ui.month,
  );
  const ops = w.operations.filter((o) => o.planningId === id);
  const flows = (w.supplyFlows || []).filter((f) => f.planningId === id);
  const versions = d.production_version.filter(
    (v) => v.loc === g.plant && v.item === g.item,
  );
  const policy = familyPolicy(d, g.item);
  const waits = flows
    .filter((f) => f.source === "production")
    .map((f) => ({
      ...f,
      hours:
        (Date.parse(f.needed + "Z") - Date.parse(f.available + "Z")) / 3600000,
    }));
  return `<h3>${esc(g.plant)} · ${esc(d.item.find((i) => i.item === g.item)?.proddescr || g.item)} · ${fmt(g.qty, 1)} ${esc(g.unit)}</h3><p>${esc(id)} · очередь ${g.sequence + 1} · ${g.locked ? "зафиксирована" : "не фиксирована"}. Семейство: точный SKU + маршрут + атрибуты + старт ${g.startFrom}. Учебный минимум / максимум ${policy.min} / ${policy.max}; малая остаточная кампания допустима с предупреждением.</p><div class="action-row">${button("Открыть на Ганте", "planning-gantt", id)}${button("Разделить пополам: предпросмотр", "planning-split", id)}</div>
 <form id="planning-split-form"><input type="hidden" name="campaignId" value="${esc(id)}"/><label>Размер первой части, ${esc(g.unit)}<input type="number" name="qty" step="0.1" min="0.1" max="${g.qty - 0.1}" value="${Math.round(g.qty * 5) / 10}" required/></label><button class="btn outline" type="submit">Предпросмотр разделения по объёму</button></form>
 <form id="planning-edit-form"><input type="hidden" name="campaignId" value="${esc(id)}"/><div class="form-grid"><label>Не ранее<input type="date" name="earliest" value="${g.earliest}" required/></label><label>Максимум лота<input name="lotSize" type="number" step="0.1" min="1" max="100" value="${g.lotSize}" required/></label><label>Версия / ресурс пресса<select name="source"><option value="">Автоподбор</option>${versions.map((v) => `<option value="${esc(v.prodsource)}" ${g.source === v.prodsource ? "selected" : ""}>${esc(v.prodsource)} · ${esc(v.routing)}</option>`).join("")}</select></label></div><button class="btn primary" type="submit">Предпросмотр параметров</button></form>
 <h3>Распределение выпуска</h3><div class="table-scroll"><table><thead><tr><th>Назначение</th><th>Строка заказа</th><th>Количество</th><th>Исходное обещание</th><th>Прогноз отгрузки</th></tr></thead><tbody>${g.assignments
   .map((a) => {
     const l = w.orders.flatMap((o) => o.lines).find((l) => l.id === a.lineId);
     return `<tr><td>${a.kind === "order" ? button(a.orderId, "planning-order", a.orderId, "subtle") : "Прогноз IBP"}</td><td>${esc(a.lineId)}</td><td>${fmt(a.qty, 2)} ${esc(g.unit)}</td><td>${esc(l?.promised || "—")}</td><td>${esc(l?.forecast || l?.cause || "—")}</td></tr>`;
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
          (l) =>
            l.promised.startsWith(c.ui.month) &&
            (!l.forecast || l.forecast > l.promised),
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
    )}</tbody></table><h3>Изменённые строки заказов · ${changed.length}</h3><div class="table-scroll planning-flow-table"><table><thead><tr><th>Заказ</th><th>Обещание</th><th>Прогноз до → после</th><th>Причина</th></tr></thead><tbody>${changed.map(({ o, l, old }) => `<tr><td>${esc(o.id)}</td><td>${esc(l.promised)}</td><td>${esc(old?.forecast || "нет")} → ${esc(l.forecast || "нет")}</td><td>${esc(l.cause)}</td></tr>`).join("")}</tbody></table></div>${btn("Применить атомарно", "planning-apply", "primary")}${btn("Отменить предпросмотр", "close-modal", "outline")}`;
}
