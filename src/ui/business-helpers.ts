import { fmt, esc, badge } from "./helpers";
import type { Context } from "./context";
export function difference(
  value: number,
  bp: number,
  unit = "",
  good: "up" | "down" | "neutral" = "neutral",
) {
  const delta = value - bp,
    rate = Math.abs(bp) > 0.0001 ? (delta / Math.abs(bp)) * 100 : null;
  const kind =
    good === "neutral"
      ? ""
      : Math.abs(delta) < 0.001
        ? "green"
        : (good === "up" ? delta > 0 : delta < 0)
          ? "green"
          : "amber";
  return `<span class="delta ${kind}" title="План ${fmt(value, 2)}; Бизнес-план ${fmt(bp, 2)}">${Math.abs(delta) < 0.001 ? "=" : delta > 0 ? "↑ +" : "↓ "}${fmt(delta, 1)} ${unit}${rate === null ? "" : ` · ${delta > 0 ? "+" : ""}${fmt(rate, 1)}%`}</span>`;
}
export function productName(c: Context, item: string) {
  return c.d.item.find((i) => i.item === item)?.proddescr || item;
}
export function plantName(c: Context, plant: string) {
  return (
    c.d.loc.find((i) => i.loc === plant)?.locdescr.replace("Свеза ", "") ||
    plant
  );
}
export function unitName(unit: string) {
  return (
    (
      { M3: "м³", T: "т", H: "ч", KG: "кг", M2: "м²", SET: "компл." } as Record<
        string,
        string
      >
    )[unit] || unit
  );
}
export function granularity(c: Context) {
  return `<label class="inline-control">Детализация<select id="granularity"><option value="group" ${c.ui.granularity === "group" ? "selected" : ""}>Группы продукции</option><option value="sku" ${c.ui.granularity === "sku" ? "selected" : ""}>Детальные SKU / материалы</option><option value="plant-sku" ${c.ui.granularity === "plant-sku" ? "selected" : ""}>Комбинат / склад × SKU</option></select></label>`;
}
