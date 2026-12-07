import { budgetPlan } from "../model/business-plan";
import { difference } from "./business-helpers";
import type { Context } from "./context";
import { networkFlows, networkBudget } from "../model/network";
import { esc, fmt, th } from "./helpers";
import { unitName } from "./business-helpers";
import { periodLabel } from "./periods";
export function mapNodeSummary(c: Context, id: string) {
  const graph = networkFlows(c.d, c.w.plan!, c.ui),
    node = graph.nodes.find((n) => n.id === id);
  return {
    production: node?.production || 0,
    stock: node?.stock || 0,
    incoming: node?.incoming || 0,
    outgoing: node?.outgoing || 0,
    unit: unitName(graph.unit),
    plant: node?.type === "PLANT",
  };
}
export function mapNodeDetails(c: Context, id: string) {
  const graph = networkFlows(c.d, c.w.plan!, c.ui),
    z = mapNodeSummary(c, id);
  const routes = graph.routes.filter((r) => r.path.includes(id));
  return `<p>${esc(periodLabel(c.ui))} · ${esc(z.unit)} · выбранная площадка и продукция</p><div class="table-wrap"><table>${th(["Показатель", "Объём, " + z.unit])}<tbody>${[
    ["Выпуск", z.production],
    ["Конечный запас на конец последнего периода", z.stock],
    ["Входящий поток", z.incoming],
    ["Исходящий поток", z.outgoing],
  ]
    .map(
      ([name, qty]) =>
        `<tr><td>${name}</td><td>${fmt(Number(qty), 1)}</td></tr>`,
    )
    .join(
      "",
    )}</tbody></table></div><h3>Связанные маршруты</h3><div class="table-wrap"><table>${th(["Цепочка", "Объём"])}<tbody>${routes.map((r) => `<tr><td>${r.path.map((id) => esc(graph.nodes.find((n) => n.id === id)?.name || id)).join(" → ")}</td><td>${fmt(r.qty, 1)} ${z.unit}</td></tr>`).join("") || '<tr><td colspan="2">В выбранном срезе нет потока</td></tr>'}</tbody></table></div><p class="panel-note">РЦ — складские узлы с переходящим запасом. Транзит через РЦ не прибавляется повторно к отгрузке сети. Запас РЦ — отдельный переходящий остаток с пополнением и страховым уровнем.</p>`;
}
export function networkMap(c: Context) {
  const graph = networkFlows(c.d, c.w.plan!, c.ui),
    u = unitName(graph.unit),
    budget = networkFlows(c.d, networkBudget(c.d,budgetPlan(c.d)!,c.ui), c.ui);
  const deviation = (id: string) => {
    const n = graph.nodes.find((n) => n.id === id),
      b = budget.nodes.find((n) => n.id === id);
    const value = n?.type === "PLANT" ? n.production : n?.incoming || 0;
    const base = n?.type === "PLANT" ? b?.production || 0 : b?.incoming || 0;
    return `<span class="object-variance">${difference(value, base, u, "up")}<small>БП ${fmt(base, 1)} ${u}</small></span>`;
  };
  const nodeName = (id: string) =>
    graph.nodes.find((n) => n.id === id)?.name || id;
  const objectCard = (n: (typeof graph.nodes)[number]) =>
    `<button class="network-object map-point ${n.incoming + n.outgoing ? "has-flow" : "no-flow"}" data-action="map-node" data-id="${esc(n.id)}"><span>${n.type === "PLANT" ? "▣" : "◇"} ${esc(n.name)}</span><strong>${fmt(n.type === "PLANT" ? n.production : n.incoming, 1)} <small>${u}</small></strong><small>${n.type === "PLANT" ? "выпуск" : "вход / выход"}${n.type === "PLANT" ? "" : " · " + fmt(n.outgoing, 1) + " " + u}</small>${deviation(n.id)}</button>`;
  const rows = graph.routes
    .map((r, index) => {
      const cells = r.path.length === 2 ? [r.path[0], null, r.path[1]] : r.path;
      return `<div class="network-route" data-route="${esc(r.id)}" data-qty="${r.qty}"><span class="route-index">${index + 1}</span>${cells.map((id, i) => `${i ? `<div class="network-arrow" aria-label="Поток ${fmt(r.qty, 1)} ${u}"><strong>${fmt(r.qty, 1)} ${u}</strong><span>⟶</span></div>` : ""}${id ? `<button data-action="map-node" data-id="${esc(id)}" class="route-node ${i === 0 ? "plant" : i === cells.length - 1 ? "customer" : "dc"}"><small>${i === 0 ? "Комбинат" : i === cells.length - 1 ? "Покупатель" : "Распределительный центр"}</small><strong>${esc(nodeName(id))}</strong><span>${esc(id)}</span>${deviation(id)}</button>` : '<div class="route-node direct"><small>Без РЦ</small><strong>Прямая поставка</strong></div>'}`).join("")}</div>`;
    })
    .join("");
  return `<div class="network-summary"><div><strong>${fmt(graph.total, 1)} ${u}</strong><span>отгрузка сети · без повторного счёта транзита</span></div><div><strong>${graph.routes.length} маршрутов</strong><span>${esc(periodLabel(c.ui))}</span></div><div><strong>${graph.edges.length} связей</strong><span>обеспеченные поставки и пополнение страховых запасов</span></div></div><div class="network-objects"><h3>Комбинаты</h3><div class="network-object-grid">${graph.nodes
    .filter((n) => n.type === "PLANT")
    .map(objectCard)
    .join(
      "",
    )}</div><h3>Распределительные центры</h3><div class="network-object-grid">${graph.nodes
    .filter((n) => n.type === "3PL")
    .map(objectCard)
    .join(
      "",
    )}</div></div><div class="network-lane-heading"><h3>Цепочки поставок · дорожки объектов</h3><p>Каждый маршрут — отдельная дорожка без пересечений. БП комбинатов фиксирован; целевые потоки РЦ и покупателей разложены по исходной структуре спроса и допустимым кратчайшим маршрутам (расчётная детализация БП). Нажмите объект, чтобы раскрыть его баланс и связанные потоки. Серые карточки не имеют потока в выбранном срезе.</p></div><div class="network-routes-scroll" tabindex="0" role="region" aria-label="Схематичные цепочки комбинат — РЦ — покупатель">${rows || '<p class="empty-state">В выбранном срезе нет обеспеченных поставок.</p>'}</div><details class="network-edge-ledger"><summary>Все связи и количественная сверка</summary><div class="table-wrap"><table>${th(["Откуда", "Куда", "Объём, " + u])}<tbody>${graph.edges.map((e) => `<tr><td>${esc(nodeName(e.from))}</td><td>${esc(nodeName(e.to))}</td><td>${fmt(e.qty, 2)}</td></tr>`).join("")}</tbody></table></div></details>`;
}
