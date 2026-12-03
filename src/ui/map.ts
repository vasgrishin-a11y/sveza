import type { Context } from "./context";
import { num, sum } from "../model/types";
import { esc, fmt, btn, th } from "./helpers";
import { unitName } from "./business-helpers";
const project = ([lon, lat]: number[]) => [
  ((lon - 25) / 45) * 1000,
  ((65 - lat) / 23) * 460,
];
function shape(rings: number[][][]) {
  return rings
    .map(
      (ring) =>
        ring
          .map((p, i) => {
            const [x, y] = project(p);
            return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join("") + "Z",
    )
    .join("");
}
export function mapNodeSummary(c: Context, id: string) {
  const unit = c.ui.analyticsUnit || "M3",
    items = new Set(
      c.d.item
        .filter(
          (i) =>
            i.baseuom === unit &&
            (c.ui.group === "ALL" || i.itemgroup === c.ui.group),
        )
        .map((i) => i.item),
    );
  const plant = c.d.loc.find((l) => l.loc === id)?.loc_type === "PLANT";
  const rows = c.w.plan!.rows.filter(
    (r) => r.month === c.ui.month && r.plant === id && items.has(r.item),
  );
  const stock = plant
    ? sum(rows, (r) => r.closing)
    : sum(
        c.w.plan!.materials.filter(
          (r) => r.month === c.ui.month && r.loc === id && items.has(r.item),
        ),
        (r) => r.closing,
      );
  let incoming = 0,
    outgoing = 0;
  for (const a of c.w.plan!.allocations.filter(
    (a) => a.month === c.ui.month && items.has(a.item),
  )) {
    const path = a.path.map((loc) =>
      loc.endsWith("_FG") ? loc.slice(0, -3) : loc,
    );
    if (path.includes(id)) {
      if (path.indexOf(id) > 0) incoming += a.qty;
      if (path.indexOf(id) < path.length - 1) outgoing += a.qty;
    }
  }
  return {
    production: sum(rows, (r) => r.production),
    stock,
    incoming,
    outgoing,
    unit: unitName(unit),
    plant,
  };
}
export function mapNodeDetails(c: Context, id: string) {
  const z = mapNodeSummary(c, id);
  return `<div class="table-wrap"><table>${th(["Показатель", "Объём, " + z.unit])}<tbody>${[
    ["Выпуск", z.production],
    ["Конечный запас выбранной продукции", z.stock],
    ["Входящий поток", z.incoming],
    ["Исходящий поток", z.outgoing],
  ]
    .map(([k, v]) => `<tr><td>${k}</td><td>${fmt(v as number, 1)}</td></tr>`)
    .join(
      "",
    )}</tbody></table></div><p class="panel-note">Объёмы рассчитаны по выбранному месяцу и группе. РЦ — учебные логистические узлы в указанных городах, не заявление о владении реальными складами Свезы.</p>`;
}
export function networkMap(c: Context) {
  const { d, w, ui } = c,
    unit = ui.analyticsUnit || "M3";
  const nodes = d.loc.filter(
      (l) => l.loc_type === "PLANT" || l.loc_type === "3PL",
    ),
    lookup = new Map(nodes.map((n) => [n.loc, n]));
  const links = new Map<
    string,
    { from: string; to: string; qty: number; modes: Set<string> }
  >();
  for (const a of w.plan!.allocations.filter(
    (a) =>
      a.month === ui.month &&
      (ui.plant === "ALL" || a.plant === ui.plant) &&
      d.item.find((i) => i.item === a.item)?.baseuom === unit &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === a.item)?.itemgroup === ui.group),
  )) {
    for (let i = 0; i < a.path.length - 1; i++) {
      const from = a.path[i].endsWith("_FG")
          ? a.path[i].slice(0, -3)
          : a.path[i],
        to = a.path[i + 1];
      if (!lookup.has(from) || !lookup.has(to)) continue;
      const key = from + "|" + to,
        r = links.get(key) || { from, to, qty: 0, modes: new Set<string>() };
      r.qty += a.qty;
      const lane = d.tlane_prod.find(
        (l) => l.from_loc === a.path[i] && l.to_loc === to && l.item === a.item,
      );
      r.modes.add(
        lane?.transport_mode === "RAIL"
          ? "ж/д"
          : lane?.transport_mode === "SEA"
            ? "море"
            : "авто",
      );
      links.set(key, r);
    }
  }
  const land = (c.world?.features || [])
    .map((f: any) => {
      const coords =
        f.geometry.type === "Polygon"
          ? [f.geometry.coordinates]
          : f.geometry.type === "MultiPolygon"
            ? f.geometry.coordinates
            : [];
      return `<path d="${coords.map(shape).join("")}" fill="${["Russia", "Russian Federation"].includes(f.properties.ADMIN) ? "#e0e7f3" : "#f0f3f8"}" stroke="#c8d2e6" stroke-width=".8"/>`;
    })
    .join("");
  const max = Math.max(1, ...[...links.values()].map((l) => l.qty));
  return `<div class="map-toolbar"><div>${btn("+", "map-zoom", "outline", 'data-id="0.2" aria-label="Увеличить карту"')}${btn("−", "map-zoom", "outline", 'data-id="-0.2" aria-label="Уменьшить карту"')}${btn(ui.mapRoutes ? "Скрыть потоки" : "Показать потоки", "map-routes", "outline")}</div><span>● Комбинат · ◆ РЦ · наведение / нажатие: объёмы · карту можно перемещать</span></div><div class="map-wrap business-map"><svg class="network-map" viewBox="0 0 1000 460" role="group" aria-label="Интерактивная сеть комбинатов и распределительных центров"><defs><marker id="flow-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#4769ff"/></marker></defs><rect class="map-pan-surface" width="1000" height="460" fill="#eef2fa"/><g id="map-layer" transform="translate(${ui.mapX || 0} ${ui.mapY || 0}) scale(${ui.mapZoom || 1})">${land}${
    ui.mapRoutes
      ? [...links.values()]
          .map((l) => {
            const a = lookup.get(l.from)!,
              b = lookup.get(l.to)!,
              [x1, y1] = project([num(a.lon), num(a.lat)]),
              [x2, y2] = project([num(b.lon), num(b.lat)]);
            return `<path class="flow-link" d="M${x1} ${y1}Q${(x1 + x2) / 2} ${(y1 + y2) / 2 + 30} ${x2} ${y2}" stroke-width="${1 + (l.qty / max) * 3}" marker-end="url(#flow-arrow)" role="button" tabindex="0" data-action="flow-detail" data-id="${l.from}|${l.to}" aria-label="${esc(a.locdescr)} → ${esc(b.locdescr)}, ${fmt(l.qty, 1)} ${unitName(unit)}"><title>${esc(a.locdescr)} → ${esc(b.locdescr)}: ${fmt(l.qty, 1)} ${unitName(unit)} · ${[...l.modes].join(", ")}</title></path>`;
          })
          .join("")
      : ""
  }${nodes
    .map((n, i) => {
      const [x, y] = project([num(n.lon), num(n.lat)]),
        z = mapNodeSummary(c, n.loc),
        isPlant = n.loc_type === "PLANT";
      const label = isPlant
        ? n.locdescr.replace("Свеза ", "")
        : n.locdescr.replace("РЦ ", "");
      const dy = isPlant ? -14 : 21,
        dx = n.loc === "KS" ? -25 : n.loc === "MN" ? 30 : 0;
      return `<g class="map-point geo-node ${isPlant ? "plant-node" : "dc-node"}" role="button" tabindex="0" data-action="map-node" data-id="${n.loc}" aria-label="${esc(n.locdescr)}: выпуск ${fmt(z.production, 1)}, запас ${fmt(z.stock, 1)} ${z.unit}"><title>${esc(n.locdescr)}\nВыпуск: ${fmt(z.production, 1)} ${z.unit}\nЗапас: ${fmt(z.stock, 1)} ${z.unit}\nВход / выход: ${fmt(z.incoming)} / ${fmt(z.outgoing)} ${z.unit}</title>${isPlant ? `<circle cx="${x}" cy="${y}" r="7" fill="${n.loc === "TM" && w.scenario !== "TM_RESTART" ? "#77839b" : "#3454da"}" stroke="white" stroke-width="2"/>` : `<path d="M${x} ${y - 7}l7 7-7 7-7-7Z" fill="#a5246c" stroke="white" stroke-width="1.5"/>`}<text class="map-label" x="${x + dx}" y="${y + dy}" text-anchor="middle">${esc(label)}</text><foreignObject class="node-tip" x="${Math.min(x + 12, 730)}" y="${Math.max(0, y - 90)}" width="245" height="100"><div xmlns="http://www.w3.org/1999/xhtml"><strong>${esc(n.locdescr)}</strong><span>Выпуск ${fmt(z.production, 1)} ${z.unit} · запас ${fmt(z.stock, 1)} ${z.unit}</span><span>Поток: вход ${fmt(z.incoming)} / выход ${fmt(z.outgoing)} ${z.unit}</span></div></foreignObject></g>`;
    })
    .join(
      "",
    )}</g></svg></div><details class="chart-data"><summary>Рассчитанные потоки: точные значения и виды транспорта</summary><div class="table-wrap"><table>${th(["Откуда", "Куда", "Объём, " + unitName(unit), "Транспорт"])}<tbody>${[...links.values()].map((l) => `<tr><td>${esc(lookup.get(l.from)?.locdescr)}</td><td>${esc(lookup.get(l.to)?.locdescr)}</td><td>${fmt(l.qty, 1)}</td><td>${[...l.modes].join(", ")}</td></tr>`).join("")}</tbody></table></div></details><p class="panel-note">Линии показывают направление допустимого потока между географическими узлами, не точную трассу дороги. Виды транспорта — синтетические условия маршрутов.</p>`;
}
