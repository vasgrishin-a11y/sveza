import { MONTHS } from "../model/selection";
import { esc, fmt, month } from "./helpers";
export interface ChartSeries {
  name: string;
  values: (number | null)[];
  color: string;
  line?: boolean;
  dashed?: boolean;
  secondary?: boolean;
}
const labels = [
  "Янв",
  "Фев",
  "Мар",
  "Апр",
  "Май",
  "Июн",
  "Июл",
  "Авг",
  "Сен",
  "Окт",
  "Ноя",
  "Дек",
];
/** Local SVG, no CDN. Shape + pattern + labels, plus an equivalent data table. */
export function monthlyChart(
  id: string,
  title: string,
  unit: string,
  series: ChartSeries[],
  selected: string | string[],
  annualContext = false,
) {
  const mm = Array.isArray(selected) ? selected : [selected];
  series = series.map((s) => ({
    ...s,
    values: s.values.map((v, i) =>
      annualContext || mm.includes(MONTHS[i]) ? v : null,
    ),
  }));
  const width = 600,
    height = 220,
    left = 56,
    top = 20,
    plotW = 526,
    plotH = 156;
  const values = series
    .filter((s) => !s.secondary)
    .flatMap((s) => s.values.filter((v): v is number => v !== null));
  const min = Math.min(0, ...values),
    max = Math.max(1, ...values),
    span = max - min;
  const y = (v: number) => top + ((max - v) / span) * plotH;
  const indexes = MONTHS.map((m, i) =>
      annualContext || mm.includes(m) ? i : -1,
    ).filter((i) => i >= 0),
    count = Math.max(1, indexes.length);
  const x = (i: number) => left + ((indexes.indexOf(i) + 0.5) * plotW) / count;
  const rightMax = Math.max(
    1,
    ...series
      .filter((s) => s.secondary)
      .flatMap((s) => s.values.filter((v): v is number => v !== null)),
  );
  const secondaryY = (v: number) => top + (1 - v / rightMax) * plotH;
  const barSeries = series.filter((s) => !s.line);
  const barW = Math.min(14, plotW / count / (barSeries.length + 1));
  let svg = `<svg viewBox="0 0 ${width} ${height}" class="executive-chart" role="group" aria-label="${esc(title)}; ${esc(unit)}. Точные значения в таблице под графиком."><title>${esc(title)} · ${esc(unit)}</title><defs><pattern id="hatch-${id}" patternUnits="userSpaceOnUse" width="5" height="5"><rect width="5" height="5" fill="#e7ebf4"/><path d="M0 5L5 0" stroke="#6b7891" stroke-width="1"/></pattern></defs>`;
  for (let i = 0; i <= 4; i++) {
    const v = min + (span * i) / 4;
    svg += `<line x1="${left}" x2="${width - 16}" y1="${y(v)}" y2="${y(v)}" stroke="#e3e9f2"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v, Math.abs(v) < 10 ? 1 : 0)}</text>`;
  }
  if (series.some((s) => s.secondary))
    for (let i = 0; i <= 4; i++) {
      const v = (rightMax * i) / 4;
      svg += `<text x="${width - 2}" y="${secondaryY(v) + 4}" text-anchor="end">${fmt(v, 1)}</text>`;
    }
  series.forEach((s, si) => {
    const y = s.secondary
      ? secondaryY
      : (v: number) => top + ((max - v) / span) * plotH;
    svg += `<g class="chart-series" data-series="${si}">`;
    if (s.line) {
      let path = "";
      let connected = false;
      s.values.forEach((v, i) => {
        if (v === null) {
          connected = false;
          return;
        }
        path += `${connected ? "L" : "M"}${x(i)},${y(v)} `;
        connected = true;
      });
      if (annualContext) {
        s.values.forEach((v, i) => {
          const prev = s.values[i - 1];
          if (i && v !== null && prev !== null && prev !== undefined)
            svg += `<path d="M${x(i - 1)},${y(prev)}L${x(i)},${y(v)}" fill="none" stroke="${s.color}" stroke-width="2.5" opacity="${mm.includes(MONTHS[i]) && mm.includes(MONTHS[i - 1]) ? 1 : 0.22}" ${s.dashed ? 'stroke-dasharray="5 4"' : ""}/>`;
        });
      } else
        svg += `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="2.5" ${s.dashed ? 'stroke-dasharray="5 4"' : ""}/>`;
      s.values.forEach((v, i) => {
        if (v !== null)
          svg += `<circle opacity="${annualContext && !mm.includes(MONTHS[i]) ? 0.22 : 1}" role="button" tabindex="0" data-action="month" data-id="2027-${String(i + 1).padStart(2, "0")}" aria-label="${esc(s.name)}: ${fmt(v, 1)} ${esc(unit)}, ${labels[i]}" cx="${x(i)}" cy="${y(v)}" r="3" fill="white" stroke="${s.color}" stroke-width="2"><title>${labels[i]} · ${esc(s.name)}: ${fmt(v, 1)} ${esc(unit)}</title></circle>`;
      });
    } else {
      const pos = barSeries.indexOf(s);
      s.values.forEach((v, i) => {
        if (v === null) return;
        svg += `<rect opacity="${annualContext && !mm.includes(MONTHS[i]) ? 0.22 : 1}" role="button" tabindex="0" data-action="month" data-id="2027-${String(i + 1).padStart(2, "0")}" aria-label="${esc(s.name)}: ${fmt(v, 1)} ${esc(unit)}, ${labels[i]}" x="${x(i) + (pos - barSeries.length / 2) * barW}" y="${Math.min(y(v), y(0))}" width="${barW - 2}" height="${Math.max(Math.abs(y(v) - y(0)), 0.5)}" rx="2" fill="${s.dashed ? "url(#hatch-" + id + ")" : s.color}"><title>${labels[i]} · ${esc(s.name)}: ${fmt(v, 1)} ${esc(unit)}</title></rect>`;
      });
    }
    svg += "</g>";
  });
  svg +=
    mm
      .map(
        (m) =>
          `<line x1="${x(Number(m.slice(5)) - 1)}" x2="${x(Number(m.slice(5)) - 1)}" y1="${top}" y2="${top + plotH}" stroke="#04143a" stroke-dasharray="2 4" opacity=".4"/>`,
      )
      .join("") + "</svg>";
  return `<div class="chart-legend">${series.map((s, si) => `<button class="legend-toggle" data-action="toggle-series" data-id="${si}" aria-pressed="true"><i class="series-key ${s.line ? "line-key" : ""} ${s.dashed ? "dashed-key" : ""}" style="--series:${s.color}"></i>${esc(s.name)}</button>`).join("")}<span class="axis-unit">${esc(unit)}</span></div>${svg}<div class="month-axis" style="grid-template-columns:repeat(${count},1fr)" aria-label="Выбрать месяц графика">${labels
    .map((m, i) => {
      if (!indexes.includes(i)) return "";
      const value = "2027-" + String(i + 1).padStart(2, "0");
      return `<button class="${annualContext && !mm.includes(value) ? "context-month" : ""}" data-action="month" data-id="${value}" aria-label="${month(value)}" aria-pressed="${mm.includes(value)}">${m}</button>`;
    })
    .join(
      "",
    )}</div><details class="chart-data"><summary>Значения графика · ${esc(unit)}</summary><div class="table-wrap"><table><caption>${esc(title)} · 2027 · ${esc(unit)}</caption><thead><tr><th scope="col">Месяц</th>${series.map((s) => `<th scope="col">${esc(s.name)}</th>`).join("")}</tr></thead><tbody>${labels.map((m, i) => (!indexes.includes(i) ? "" : `<tr><th scope="row">${m}</th>${series.map((s) => `<td>${s.values[i] === null ? "Нет данных" : fmt(s.values[i]!, 1)}</td>`).join("")}</tr>`)).join("")}</tbody></table></div></details>`;
}
export function chartPanel(
  id: string,
  title: string,
  subtitle: string,
  body: string,
) {
  return `<section class="panel analytics-panel" id="${id}"><div class="panel-head"><div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div><button class="expand-chart" data-action="expand-chart" data-id="${id}" aria-label="Развернуть: ${esc(title)}" aria-expanded="false">⛶ <span>Развернуть</span></button></div>${body}</section>`;
}
