import type { Context } from "./context";
import { fmt, esc, badge } from "./helpers";
import { sum, num } from "../model/types";
const project = ([lon, lat]: number[]) => [
  ((lon - 25) / 44) * 900,
  ((65 - lat) / 15) * 370,
];
function ring(points: number[][]) {
  return (
    points
      .map((p, i) => {
        const [x, y] = project(p);
        return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join("") + "Z"
  );
}
export function networkMap(c: Context) {
  const { d, w, ui } = c;
  const plants = d.loc.filter((l) => l.loc_type === "PLANT");
  const land = (c.world?.features || [])
    .map((f: any) => {
      const coords =
        f.geometry.type === "Polygon"
          ? [f.geometry.coordinates]
          : f.geometry.type === "MultiPolygon"
            ? f.geometry.coordinates
            : [];
      return `<path d="${coords.map((p: number[][][]) => p.map(ring).join("")).join("")}" fill="${["Russia", "Russian Federation"].includes(f.properties.ADMIN) ? "#dfe6f2" : "#eff2f8"}" stroke="#c4cedf" stroke-width=".9"/>`;
    })
    .join("");
  const paths = ui.mapRoutes
    ? d.tlane_prod
        .filter(
          (r) =>
            ui.group === "ALL" ||
            d.item.find((i) => i.item === r.item)?.itemgroup === ui.group,
        )
        .filter((r) => r.from_loc.endsWith("_FG"))
        .filter(
          (r, i, arr) =>
            arr.findIndex(
              (x) => x.from_loc === r.from_loc && x.to_loc === r.to_loc,
            ) === i,
        )
        .map((r) => {
          const a = d.loc.find((l) => l.loc === r.from_loc),
            b = d.loc.find((l) => l.loc === r.to_loc);
          if (!a || !b) return "";
          const [x1, y1] = project([num(a.lon), num(a.lat)]),
            [x2, y2] = project([num(b.lon), num(b.lat)]);
          return `<path d="M${x1} ${y1}Q${(x1 + x2) / 2} ${(y1 + y2) / 2 - 28} ${x2} ${y2}" fill="none" stroke="#4769ff" stroke-width="1" stroke-dasharray="4 5" opacity=".32"/>`;
        })
        .join("")
    : "";
  const labels: Record<string, [number, number, string]> = {
    UI: [0, 32, "middle"],
    NV: [0, -24, "middle"],
    KS: [-12, 30, "end"],
    MN: [0, -23, "middle"],
    UR: [0, -24, "middle"],
    VS: [0, -28, "middle"],
    TM: [0, 34, "middle"],
  };
  return `<div class="map-wrap"><div class="map-zoom"><button data-action="map-routes" aria-label="Показать маршруты" title="Демонстрационные маршруты">${ui.mapRoutes ? "−" : "+"}</button><span>Сеть</span></div><svg class="network-map" viewBox="0 0 900 370" role="group" aria-label="Семь комбинатов Свеза: интерактивная карта"><defs><pattern id="map-grid" width="38" height="38" patternUnits="userSpaceOnUse"><path d="M38 0H0V38" fill="none" stroke="#c9d3e7" stroke-width=".4"/></pattern></defs><rect width="900" height="370" fill="#f0f3f9"/>${land}<rect width="900" height="370" fill="url(#map-grid)" opacity=".28"/>${paths}<text x="480" y="104" class="map-region">РОССИЯ</text><text x="580" y="335" class="map-region small">КАЗАХСТАН</text>${plants
    .map((p) => {
      const [x, y] = project([num(p.lon), num(p.lat)]),
        [dx, dy, anchor] = labels[p.loc];
      const idle = p.loc === "TM" && w.scenario !== "TM_RESTART";
      const prod = sum(
        w.plan?.rows.filter(
          (r) =>
            r.plant === p.loc &&
            r.month === ui.month &&
            r.unit === (ui.analyticsUnit || "M3") &&
            (ui.group === "ALL" || r.group === ui.group),
        ) || [],
        (r) => r.production,
      );
      return `<g class="map-point ${ui.plant !== "ALL" && ui.plant !== p.loc ? "muted" : ""}" data-action="plant" data-id="${p.loc}" tabindex="0" role="button" aria-label="${esc(p.locdescr)}"><title>${esc(p.locdescr)} · ${idle ? "Консервация" : fmt(prod) + (ui.analyticsUnit === "T" ? " т" : " м³")}</title><circle cx="${x}" cy="${y}" r="15" fill="${idle ? "#77839b" : "#4769ff"}" opacity=".10"/><circle cx="${x}" cy="${y}" r="7" fill="${idle ? "#77839b" : "#4769ff"}" stroke="white" stroke-width="2.5"/>${p.loc === "UI" ? `<circle cx="${x}" cy="${y}" r="11" stroke="#a5246c" fill="none" stroke-width="1.5"/>` : ""}<text x="${x + dx}" y="${y + dy}" text-anchor="${anchor}" class="map-label">${esc(p.locdescr.replace("Свеза ", ""))}</text>${idle ? `<text x="${x}" y="${y + 49}" text-anchor="middle" class="map-sub">Консервация</text>` : ""}</g>`;
    })
    .join(
      "",
    )}</svg><div class="map-legend"><span><i class="dot"></i>Работающая площадка</span><span><i class="dot gray"></i>Консервация</span><span><i class="dot purple"></i>НИОКР</span><label><input type="checkbox" id="map-routes" ${ui.mapRoutes ? "checked" : ""}/> Демо-маршруты</label></div></div>`;
}
