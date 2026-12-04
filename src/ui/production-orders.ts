import type { Context } from "./context";
import { esc, fmt, th, btn } from "./helpers";
const unit = (u: string) => (u === "M3" ? "м³" : u === "T" ? "т" : u);
export function productionOrderCard(c: Context, id: string) {
  const p = c.w.productionOrders?.find((p) => p.id === id);
  if (!p) return "<p>Производственный заказ не найден.</p>";
  const name = (item: string) =>
    c.d.item.find((i) => i.item === item)?.proddescr || item;
  return `<h3>${esc(p.id)} · ${esc(name(p.item))} · ${fmt(p.qty, 2)} ${esc(unit(p.unit))}</h3><p>${p.status === "PLANNED" ? "Плановый производственный заказ" : "! Связанный план изменён — требуется повторная проверка"} · ${esc(p.plant)} · ${esc(p.createdAt.slice(0, 10))}</p><p class="panel-note">Документ выделяет часть существующей производственной программы. Он не удваивает спрос, выпуск, ресурсы и сырьё. Предшествующие переделы и материалы взяты из количественных связей выбранной операции; это не факт исполнения.</p>${btn("Показать цепочку на Ганте", "production-order-gantt", "primary", `data-id="${esc(id)}"`)}<h3>Предшествующая цепочка</h3><div class="table-wrap"><table data-no-selection>${th(["Операция / ресурс", "Продукт", "Потребность", "Начало", "Окончание", "Обеспечение исполнения"])}<tbody>${p.requirements
    .map((r) => {
      const op = c.w.operations.find((o) => o.id === r.operationId),
        own = p.operations.find((o) => o.operationId === r.operationId);
      return `<tr><td>${esc(op?.name || r.operationId)}<small>${esc(op?.res)}</small></td><td>${esc(name(op?.item || ""))}</td><td>${fmt(r.qty, 3)}</td><td>${esc(op?.start)}</td><td>${esc(op?.end)}</td><td>${own ? `${fmt(own.qty, 3)} в этом ПЗ` : "Через связанный ПЗ"}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div><h3>Сырьё и входящие материалы этого ПЗ</h3><div class="table-wrap"><table data-no-selection>${th(["Материал", "Склад", "Количество", "Источник", "Доступно", "Требуется"])}<tbody>${p.materials.map((m) => `<tr><td>${esc(name(m.item))}</td><td>${esc(c.d.loc.find((l) => l.loc === m.loc)?.locdescr || m.loc)}</td><td>${fmt(m.qty, 3)} ${esc(unit(m.unit))}</td><td>${m.source === "stock" ? "Открывающий запас" : "Закупка / поступление"}</td><td>${esc(m.available)}</td><td>${esc(m.needed)}</td></tr>`).join("") || '<tr><td colspan="6">Входящие материалы обеспечиваются связанными производственными заказами.</td></tr>'}</tbody></table></div>${p.linkedOrders.length ? `<h3>Связанные предшествующие ПЗ</h3>${p.linkedOrders.map((id) => btn(esc(id), "production-order-card", "outline", `data-id="${esc(id)}"`)).join("")}` : ""}`;
}
