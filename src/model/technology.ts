import { settingValue } from "./settings";
import { hasCampaigns, processGroup } from "./processes";
import { num, type Data } from "./types";
/** Explicit synthetic technological attributes, separate from marketing SKU names. */
export function technologyAttributes(d: Data, item: string) {
  const spec = d.technology_parameters?.find((r) => r.item === item) || {};
  const row = d.item_attributes?.find((r) => r.item === item) || {},
    native = d.item.find((i) => i.item === item);
  const soft = /^(SOFT|LOGS|PREPS|WETS|CORES)$/.test(item);
  const board = native?.itemgroup === "BOARD";
  const thickness = num(row.thickness_mm) || (board ? 16 : 18);
  return {
    species: spec.species || (soft ? "Хвойные" : "Берёза"),
    veneer: num(spec.veneer_mm) || (soft ? 2.5 : 1.5),
    thickness: num(spec.thickness_mm) || thickness,
    length: num(spec.length_mm) || num(row.length_mm) || 2440,
    width: num(spec.width_mm) || num(row.width_mm) || 1220,
    layers:
      num(spec.layers) ||
      Math.max(3, Math.round(thickness / (soft ? 2.5 : 1.5)) | 1),
    glue:
      spec.glue ||
      (d.comp_req_sp.some((r) => r.item === item && r.component === "GLUE_UF")
        ? "Карбамидный ФК"
        : "Фенольный ФСФ"),
    film: spec.film_type || row.finish || "FILM",
    color: spec.film_color || (item === "COLOR" ? "Цветная" : "Коричневая"),
    density: num(spec.film_density_g_m2) || (item === "DECK350" ? 350 : 120),
    texture:
      spec.film_texture || (/DECK|TITAN|HEXA/.test(item) ? "Сетка" : "Гладкая"),
    initialMoisture: num(spec.moisture_initial_pct) || 60,
    targetMoisture: num(spec.moisture_target_pct) || 6,
    joint: spec.joint || "Усовое соединение",
    regime: spec.press_regime,
    sanding: spec.sanding,
  };
}
/** Exact setup compatibility of a physical process. FG identity is not itself a setup. */
export function processRecipe(
  d: Data,
  pool: string,
  item: string,
  finalItem = item,
) {
  if (!hasCampaigns(pool))
    return { key: "", label: "Непрерывная операция · без кампаний" };
  const a = technologyAttributes(d, finalItem),
    material = technologyAttributes(d, item),
    code = processGroup(pool)[0];
  const values: Record<string, (string | number)[]> = {
    PEEL: [material.veneer + " мм", material.species],
    DRY: [
      material.veneer + " мм",
      material.species,
      `влажность ${material.initialMoisture}% → ${material.targetMoisture}%`,
    ],
    SPLICE: [a.veneer + " мм", a.length + " мм", a.joint],
    EDGE: [a.veneer + " мм", a.width + " мм", a.glue],
    LAY: [a.thickness + " мм", a.layers + " слоёв"],
    PRESS: [
      a.thickness + " мм",
      a.glue,
      a.regime || (a.glue.includes("ФК") ? "110°C / 8 мин" : "135°C / 10 мин"),
    ],
    TRIM: [a.length + " × " + a.width + " мм"],
    SAND: [
      a.thickness + " мм",
      a.sanding ||
        (/LASER|TOY|UV/.test(finalItem) ? "Тонкое P180" : "Стандарт P120"),
    ],
    LAM: [
      a.film,
      a.color,
      a.density + " г/м²",
      a.texture,
      a.length + " × " + a.width + " мм",
    ],
    BOARDDRY: ["Стружка", "влажность 50% → 3%"],
    BOARDPRESS: [a.thickness + " мм", a.glue],
    BOARDSAND: [a.thickness + " мм", "P120"],
    BOARDLAM: [a.color, a.length + " × " + a.width + " мм"],
    UV: [a.thickness + " мм", "УФ-лак"],
  };
  const label = (values[code] || [item]).join(" · ");
  return { key: pool + "|" + label, label };
}
export function processSetupPolicy(d: Data, pool: string) {
  const code = processGroup(pool)[0],
    p = d.process_policy?.find((p) => p.process === code);
  return {
    start: hasCampaigns(pool) ? num(p?.start_hours) || 0.1 : 0,
    change: hasCampaigns(pool) ? num(p?.change_hours) || 0.2 : 0,
    cost: num(p?.service_rub_hour) || 650,
  };
}
/** Manual reordering may keep valid times yet lose a required recipe change. */
export function checkSetupTransitions(
  d: Data,
  operations: import("./types").Operation[],
  config?: import("./types").Config,
) {
  const by = new Map<string, typeof operations>();
  for (const op of operations) {
    const rows = by.get(op.res) || [];
    rows.push(op);
    by.set(op.res, rows);
  }
  const issues: string[] = [];
  for (const rows of by.values()) {
    rows.sort((a, b) => a.start.localeCompare(b.start));
    let runQty = 0;
    for (let i = 0; i < rows.length; i++) {
      const op = rows[i],
        previous = rows[i - 1];
      if (!op.family || !hasCampaigns(op.pool)) continue;
      const p = processSetupPolicy(d, op.pool),
        factor = config
          ? settingValue(d, config, "setup", {
              month: op.start.slice(0, 7),
              plant: op.plant,
              res: op.pool,
              item: op.item,
            })
          : 1;
      const cap =
        num(
          d.process_policy?.find((r) => r.process === processGroup(op.pool)[0])
            ?.max_run_qty,
        ) || Infinity;
      const needsService =
        previous?.family === op.family && runQty + op.qty > cap + 1e-6;
      if (previous?.family !== op.family || op.resourceRunStart || op.setup > 0)
        runQty = 0;
      runQty += op.qty;
      if (runQty > cap + 1e-6)
        issues.push(`Максимум ресурсной кампании ${op.res}: ${op.id}`);
      const required =
        previous?.family === op.family && !needsService
          ? 0
          : (op.baseSetupHours || 0) + (previous ? p.change : p.start) * factor;
      if (op.setup + 1e-6 < required)
        issues.push(
          `Переналадка ${op.res}: ${op.id} требует ${required.toFixed(2)} ч`,
        );
    }
  }
  return issues;
}
