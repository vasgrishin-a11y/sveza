export const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const fmt = (n: number, d = 0) =>
  Number.isFinite(n)
    ? n.toLocaleString("ru-RU", {
        maximumFractionDigits: d,
        minimumFractionDigits: d,
      })
    : "—";
export const date = (s: string) =>
  s
    ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "Нет прогноза";
export const month = (s: string) =>
  new Date(s + "-01T00:00:00Z")
    .toLocaleDateString("ru-RU", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    })
    .replace(" г.", "").replace(/^./,c=>c.toUpperCase());
export const badge = (s: string, kind = "") =>
  `<span class="badge ${kind}">${esc(s)}</span>`;
export function icon(name: string, size = 20) {
  const paths: Record<string, string> = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    chart: '<path d="M4 19V5m0 14h16M8 15v-4m5 4V7m5 8v-6"/>',
    orders:
      '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 9h6m-6 4h6m-6 4h4"/>',
    gantt: '<path d="M4 4v16h17M8 7h7m-4 5h8m-5 5h6"/>',
    route:
      '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M6 7v5a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8a3 3 0 0 0-3-3h-3"/>',
    compare: '<path d="M8 3v18M16 3v18M4 7l4-4 4 4m0 10 4 4 4-4"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    alert: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3v1"/>',
    refresh:
      '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-2l2 3M4 16l2 3a7 7 0 0 0 12-2"/>',
    factory:
      '<path d="M3 21V10l6 3V8l6 4V3h4v18H3Z"/><path d="M6 17h1m4 0h1m4 0h1"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 0-1 1-1 2m0 3v.1"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
    leaf: '<path d="M5 19C-1 10 8 2 21 3c0 13-7 19-16 16Zm0 0L16 8"/>',
    box: '<path d="m3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5M12 12v10M7 4l10 5"/>',
    settings:
      '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
    external: '<path d="M14 3h7v7M10 14 21 3M10 3H3v18h18v-7"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    calendar:
      '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6m10-6v6M3 11h18"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.grid}</svg>`;
}
export const btn = (label: string, action: string, kind = "", extra = "") =>
  `<button class="btn ${kind}" data-action="${action}" ${extra}>${label}</button>`;
export const empty = (title: string, text: string) =>
  `<div class="empty">${icon("box", 30)}<h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
export const th = (items: string[]) =>
  `<thead><tr>${items.map((x) => `<th scope="col">${x}</th>`).join("")}</tr></thead>`;
export const groupNames: Record<string, string> = {
  ALL: "Все продукты",
  PLY: "Фанера",
  FILM: "Ламинированная фанера",
  CHIP: "ДСП / ЛДСП",
  BIO: "Биотопливо и древесные остатки",
};
export const scenarioNames: Record<string, string> = {
  BASE: "Базовый",
  TM_RESTART: "Перезапуск Тюмени",
  LAM_OUTAGE: "Простой ламинирования",
};
