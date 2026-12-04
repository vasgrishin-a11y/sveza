import { type Data, type Constraint, type DemandResult } from "./types";
export function objectName(d: Data, id: string): string {
  if (id.startsWith("DISPATCH_"))
    return (
      "Распределительная сеть · " +
      (d.item.find((i) => i.item === id.slice(9))?.proddescr || id.slice(9))
    );
  const lane = d.tlane_prod.find((r) => r.lane === id);
  if (lane)
    return `${objectName(d, lane.from_loc)} → ${objectName(d, lane.to_loc)} · ${{ RAIL: "ж/д", ROAD: "авто", SEA: "море" }[lane.transport_mode] || "перевозка"}`;
  return (
    d.res.find((r) => r.res === id)?.resdescr ||
    d.item.find((r) => r.item === id)?.proddescr ||
    d.loc.find((r) => r.loc === id)?.locdescr.replace("Свеза ", "") ||
    id
  );
}
export function explainConstraint(d: Data, c: Constraint) {
  const unit =
    (
      { M3: "м³", M2: "м²", KG: "кг", T: "т", SET: "компл.", H: "ч" } as Record<
        string,
        string
      >
    )[c.unit] || c.unit;
  const plant = objectName(d, c.plant),
    name = objectName(d, c.object);
  switch (c.kind) {
    case "material":
      return {
        title: `Не хватает материала «${name}»`,
        detail: `${plant}: потребность проверенной партии ${c.required.toFixed(1)}, доступно ${c.available.toFixed(1)} ${unit}.`,
        action:
          "Проверить дополнительную поставку сырья или альтернативную площадку",
        tab: "stocks",
      };
    case "capacity":
      return {
        title: `Исчерпаны часы: ${name}`,
        detail: `${plant}: для проверенной партии нужно ${c.required.toFixed(1)} ч, остаток ${c.available.toFixed(1)} ч.`,
        action:
          "Проверить дополнительную смену, перенос ремонта или перераспределение",
        tab: "loads",
      };
    case "production":
      return {
        title: `Достигнут месячный лимит выпуска: ${plant}`,
        detail: `${name}: потребность партии ${c.required.toFixed(1)}, остаток лимита ${c.available.toFixed(1)} ${unit}. Это лимит выпуска, не обязательно загрузка оборудования 100%.`,
        action:
          "Проверить увеличение лимита или перераспределение на другой комбинат",
        tab: "plan",
      };
    case "logistics":
      return {
        title: `Ограничена мощность логистики: ${name}`,
        detail: `${
          c.object.startsWith("DISPATCH_")
            ? "Общий парк распределения; допустимые плечи: " +
              d.tlane_prod
                .filter(
                  (l) =>
                    l.item === c.object.slice(9) &&
                    l.from_loc.startsWith(c.plant),
                )
                .slice(0, 4)
                .map((l) => objectName(d, l.lane))
                .join("; ") +
              ". "
            : ""
        }Для проверяемого объёма нужно ${c.required.toFixed(1)}, доступно ${c.available.toFixed(1)} ${unit}.`,
        action:
          "Добавить провозную способность, смену отгрузки или альтернативный маршрут",
        tab: "shortage",
      };
    case "margin":
      return {
        title: "Немаржинальная продажа",
        detail: `Цена ${c.available.toFixed(0)} ₽ ниже переменных затрат ${c.required.toFixed(0)} ₽ на единицу.`,
        action: "Пересмотреть цену, маршрут или условия продажи",
        tab: "shortage",
      };
    default:
      return {
        title: "Нет допустимого маршрута обеспечения",
        detail: name,
        action: "Проверить допуски продукции и маршрут до покупателя",
        tab: "shortage",
      };
  }
}
export function demandCauses(d: Data, r: DemandResult) {
  if (r.constraints?.length)
    return r.constraints.map((c) => explainConstraint(d, c));
  return [
    {
      title: r.reason || "Спрос обеспечен",
      detail: "",
      action: "Открыть ограничения и проверить альтернативы",
      tab: "shortage",
    },
  ];
}

/** Machine identifiers are retained in source tables, not used as explanations. */
export function readableReason(d: Data, text: string) {
  return text.replace(/\b[A-Z][A-Z0-9_]*(?:#\d+)?\b/g, (id) => {
    const [pool, line] = id.split("#"),
      name = objectName(d, pool);
    return name + (line ? " · линия " + line : "");
  });
}
