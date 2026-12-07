import { fmt, esc } from "./helpers";
/** Shared accessible target indicator; absence of a norm is not a zero-percent deviation. */
export function stockIndicator(value: number, norm: number | null, unit = "") {
  if (norm === null)
    return `${fmt(value, 1)} ${esc(unit)}<small>Норматив не задан</small>`;
  const delta = norm > 0 ? 100 * (value / norm - 1) : value > 0.001 ? null : 0;
  const tone =
    delta === null || delta < -10 ? "red" : delta > 10 ? "amber" : "green";
  return `<div class="norm-indicator ${tone}" title="Остаток ${fmt(value, 1)}; норматив ${fmt(norm, 1)} ${esc(unit)}"><b>${fmt(value, 1)} ${esc(unit)}</b><span>${delta === null ? "Выше нулевой нормы" : `${delta > 0 ? "↑ +" : delta < 0 ? "↓ " : "✓ "}${fmt(delta, 1)}% к норме`}</span><div class="norm-track"><i style="width:${Math.min(100, norm ? Math.max(0, (value / norm) * 50) : value ? 100 : 50)}%"></i><em></em></div><small>Норма ${fmt(norm, 1)} ${esc(unit)}</small></div>`;
}
