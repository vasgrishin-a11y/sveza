import type { Context } from "./context";
import { inPeriod } from "../model/selection";
import { sum } from "../model/types";
import { service } from "../model/analytics";
import { fmt, esc, btn } from "./helpers";
export function customerBubbles(c: Context) {
  const { d, w, ui } = c;
  const aa = w.plan!.allocations.filter(
    (a) =>
      inPeriod(a.month, ui) &&
      (ui.plant === "ALL" || a.plant === ui.plant) &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === a.item)?.itemgroup === ui.group),
  );
  const otif = service(
    d,
    w,
    { ...ui, unit: ui.analyticsUnit || "M3" },
    "active",
  );
  const clients = [...new Set(aa.map((a) => a.customer))].map((id) => {
    const a = aa.filter((a) => a.customer === id),
      o = otif.rows.filter((o) => o.order.customer === id);
    const revenue = sum(a, (r) => r.cost + r.margin),
      margin = sum(a, (r) => r.margin);
    const rate = revenue ? (100 * margin) / revenue : 0;
    const target =
      Number(
        d.segment_targets?.find((t) => t.segment === a[0]?.segment)
          ?.margin_percent,
      ) || 25;
    const otifTarget =
      Number(
        d.segment_targets?.find((t) => t.segment === a[0]?.segment)
          ?.otif_percent,
      ) || 95;
    const service = o.length
      ? (100 * o.filter((r) => r.good).length) / o.length
      : null;
    return {
      id,
      name: d.loc.find((l) => l.loc === id)?.locdescr || id,
      segment: a[0]?.segment || "OTHER",
      revenue,
      margin,
      rate,
      target,
      otifTarget,
      service,
      review: rate < target || (service !== null && service < otifTarget),
    };
  });
  for (const client of clients) {
    const condition = d.customer_conditions?.find(
      (r) => r.customer === client.id,
    );
    if (condition) {
      client.target = Number(condition.margin_percent);
      client.otifTarget = Number(condition.otif_percent);
      client.review =
        client.rate < client.target ||
        (client.service !== null && client.service < client.otifTarget);
    }
  }
  const max = Math.max(1, ...clients.map((r) => Math.abs(r.margin)));
  const segments = [...new Set(clients.map((r) => r.segment))]
    .map((id) => ({ id, rows: clients.filter((r) => r.segment === id) }))
    .sort(
      (a, b) => sum(b.rows, (r) => r.margin) - sum(a.rows, (r) => r.margin),
    );
  const colors = [
    "#3655d6",
    "#167f77",
    "#8055a7",
    "#ab4a71",
    "#9b6815",
    "#336b9d",
  ];
  return `<div class="chart-toolbar"><div class="year-switch">${btn(ui.clientReview ? "Показать всех клиентов" : "⚑ Только требуют пересмотра", "client-review", ui.clientReview ? "primary" : "outline")}</div><span>Площадь круга — |МД| · кольцо — отклонение от цели сегмента</span></div><div class="segment-matrix">${segments
    .map((s, i) => {
      const color = colors[i % colors.length],
        hidden = ui.hiddenSegments?.includes(s.id);
      return `<section class="segment-band ${hidden ? "is-off" : ""}" style="--segment:${color}"><div class="segment-band-head"><div><b>${esc(d.demand_stream.find((r) => r.dmdstream === s.id)?.descr || s.id)}</b><span>${s.rows.length} клиентов · выручка ${fmt(sum(s.rows, (r) => r.revenue) / 1e6, 1)} млн ₽ · МД ${fmt(sum(s.rows, (r) => r.margin) / 1e6, 1)} млн ₽</span></div></div><div class="segment-bubbles">${
        hidden
          ? "Сегмент скрыт"
          : s.rows
              .sort((a, b) => b.margin - a.margin)
              .map((r) => {
                const size = 78 + 86 * Math.sqrt(Math.abs(r.margin) / max);
                const text = `${r.name}. Выручка ${fmt(r.revenue / 1e6, 1)} млн ₽; МД ${fmt(r.margin / 1e6, 1)} млн ₽; маржинальность ${fmt(r.rate, 1)}%, цель ${r.target}%; OTIF ${r.service === null ? "нет обязательств" : fmt(r.service, 1) + `% при цели ${r.otifTarget}%`}. ${r.review ? "Требуется пересмотр цены, затрат или обеспечения" : "В рамках целевых условий"}`;
                return `<button data-action="customer-card" data-id="${esc(r.id)}" class="client-bubble ${r.review ? "review-down" : "review-up"} ${ui.clientReview && !r.review ? "dim" : ""}" style="--bubble:${size}px" aria-label="${esc(text)}" title="${esc(text)}"><span>${esc(r.name)}</span><strong>${fmt(r.margin / 1e6, 1)}</strong><small>МД · млн ₽</small></button>`;
              })
              .join("")
      }</div></section>`;
    })
    .join(
      "",
    )}</div><div class="segment-legend">${segments.map((s, i) => `<button data-action="client-segment" data-id="${s.id}" aria-pressed="${!ui.hiddenSegments?.includes(s.id)}"><i style="background:${colors[i % colors.length]}"></i>${esc(d.demand_stream.find((r) => r.dmdstream === s.id)?.descr || s.id)}</button>`).join("")}</div>`;
}
