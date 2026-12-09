import type { Context } from "./context";
import { sum, type Order, type Offer } from "../model/types";
import { getQuota, quotaRemaining, quotaUsage } from "../model/orders";
import { monthlyCovered } from "../model/ibp-confirmation";
import { date, month, esc, fmt, th } from "./helpers";

export function orderQuotaImpact(c: Context, o: Order, lines: Order["lines"]) {
  const map = new Map<
    string,
    { quota: NonNullable<ReturnType<typeof getQuota>>; needed: number }
  >();
  const months = new Set([
    o.requested.slice(0, 7),
    ...lines.map((l) => l.promised.slice(0, 7)),
  ]);
  for (const m of months)
    for (const plant of c.d.loc.filter((l) => l.loc_type === "PLANT")) {
      const q = getQuota(c.d, c.w, m, plant.loc, o.item, o.segment);
      if (q)
        map.set(q.key, {
          quota: q,
          needed: sum(
            lines.filter(
              (l) => l.plant === plant.loc && l.promised.startsWith(m),
            ),
            (l) => l.qty,
          ),
        });
    }
  return [...map.values()].sort(
    (a, b) => b.needed - a.needed || a.quota.plant.localeCompare(b.quota.plant),
  );
}
export function orderWorkflow(
  c: Context,
  o: Order,
  active: boolean,
  offer?: Offer,
) {
  const valid =
    !!c.w.approvedCalculation &&
    c.w.approvedCalculation === c.w.calculatedAt &&
    !c.w.needsRecalculation;
  const unit =
    c.d.item.find((i) => i.item === o.item)?.baseuom === "T" ? "т" : "м³";
  const lines = active ? o.lines : offer?.lines || [];
  const impact = orderQuotaImpact(c, o, lines);
  const checked = !!offer?.complete;
  const steps = [
    ["Заявка клиента", "Объём и запрошенная дата", true],
    ["Проверка AATP", "Квота, запас и мощности", active || checked],
    ["Подтверждение", "Фиксация резервов и даты", active],
  ] as const;
  return `<section class="order-workflow" aria-label="Этапы подтверждения заявки"><ol class="order-progress">${steps.map(([label, hint, done], i) => `<li class="${done ? "complete" : ""}" ${!active && ((!checked && i === 1) || (checked && i === 2)) ? 'aria-current="step"' : ""}><span>${done ? "✓" : i + 1}</span><div><strong>${label}</strong><small>${hint}</small></div></li>`).join("")}</ol><div class="order-check-summary"><div><small>Запрошено клиентом</small><strong>${date(o.requested)}</strong><span>${fmt(o.qty, 1)} ${unit}</span>${o.releaseDate && o.releaseDate > o.requested ? `<span class="warning">Допуск к исполнению: ${date(o.releaseDate)}</span>` : ""}</div><div><small>Обеспечено месячным IBP</small><strong>${valid ? fmt(monthlyCovered(o), 1) : "0"} / ${fmt(o.qty, 1)} ${unit}</strong><span>${valid ? "Объём месяца, не точная дата" : "Сначала утвердите план IBP"}</span></div><div><small>Результат проверки</small><strong>${active ? "Заказ подтверждён" : offer ? (offer.complete ? "Объём доступен" : "Нет полного обеспечения") : "Ожидает AATP"}</strong><span>${active ? "Квота и материалы зарезервированы" : offer?.complete ? "Сравните даты и подтвердите" : "Резервы пока не создаются"}</span></div></div><details class="order-quota-check" open><summary>Доступность квоты · ${month(o.requested.slice(0, 7))}</summary><p>Коммерческий лимит отгрузки, не физический запас. Проверка AATP уточняет источник и срок.</p>${
    valid && impact.length
      ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Квота выбранного заказа"><table data-no-selection data-static-table class="order-quota-table">${th(["Площадка / месяц", "Лимит", "Занято", "Свободно сейчас", "Для предложения", "Останется"])}<tbody>${impact
          .map(({ quota: q, needed }) => {
            const free = quotaRemaining(c.w, q),
              after = free - (active ? 0 : needed);
            return `<tr><td>${esc(c.d.loc.find((l) => l.loc === q.plant)?.locdescr.replace("Свеза ", "") || q.plant)}<small>${month(q.month)}</small></td><td>${fmt(q.limit, 1)}</td><td>${fmt(quotaUsage(c.w, q), 1)}</td><td>${fmt(free, 1)} ${unit}</td><td>${needed ? fmt(needed, 1) : "—"}</td><td class="${after < -0.001 ? "warning" : "positive"}">${fmt(after, 1)} ${unit}</td></tr>`;
          })
          .join("")}</tbody></table></div>`
      : `<div class="workflow-empty">${valid ? "В этом месяце нет опубликованной квоты для выбранных SKU и сегмента. Измените план IBP." : "Квота появится после утверждения IBP."}</div>`
  }</details></section>`;
}
