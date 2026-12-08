import type { Context } from "./context";
import { campaignSequence } from "../model/campaign-sequence";
import { processGroup } from "../model/processes";
import { processOrder } from "../model/processes";
import { sum } from "../model/types";
import { esc, fmt, month } from "./helpers";
const colors = [
  "#4769ff",
  "#16835d",
  "#9b58be",
  "#b36b00",
  "#157b8e",
  "#bf5472",
];
export function campaignSequences(
  c: Context,
  plant: string,
  months: string[],
  showContinuous = false,
) {
  const { d, w, ui } = c;
  const pools = [
    ...new Set(
      w
        .plan!.loads.filter(
          (l) => l.plant === plant && months.includes(l.month),
        )
        .map((l) => l.res),
    ),
  ].sort((a, b) => processOrder(a) - processOrder(b));
  const byRecipe = ui.campaignColor !== "product";
  const recipeColor = (key: string) => {
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return `hsl(${Math.abs(h) % 360} 48% 43%)`;
  };
  return `<div class="action-row"><label>Расцветка кампаний<select id="campaign-color"><option value="recipe" ${byRecipe ? "selected" : ""}>По типу кампании</option><option value="product" ${!byRecipe ? "selected" : ""}>По готовой продукции</option></select></label></div><div class="shared-campaign-sequences" data-plant="${esc(plant)}">${pools
    .map((pool) => {
      const sequences = months.map((m) => ({
          m,
          seq: campaignSequence(d, w, m, pool, ui.group),
        })),
        items = [
          ...new Set(
            sequences.flatMap((x) => x.seq.blocks.map((b) => b.finalItem)),
          ),
        ].sort();
      if (!showContinuous && !items.length) return "";
      const color = (item: string) =>
        colors[items.indexOf(item) % colors.length];
      const limit = sequences[0]?.seq.limit;
      const recipes = [
        ...new Map(
          sequences.flatMap((x) =>
            x.seq.runs.map((r) => [r.recipe.key, r.recipe] as const),
          ),
        ).values(),
      ];
      const policy = d.process_policy.find(
        (r) => r.process === processGroup(pool)[0],
      );
      const fund = sum(sequences, (x) => x.seq.available),
        setup = sum(sequences, (x) => x.seq.setupHours),
        work = sum(sequences, (x) => sum(x.seq.runs, (r) => r.hours));
      const load = fund ? ((work + setup) / fund) * 100 : null,
        share = work + setup ? (setup / (work + setup)) * 100 : null;
      const targetLoad = Number(policy?.target_load_pct || 85),
        targetSetup = Number(policy?.target_setup_pct || 5);
      const metric = (label: string, v: number | null, target: number) =>
        `<div><small>${label}</small><b>${v === null ? "—" : fmt(v, 1) + "%"}</b><small>Норматив ${target}% · Δ ${v === null ? "—" : (v - target >= 0 ? "+" : "") + fmt(v - target, 1) + " п.п."}</small></div>`;
      const legends = byRecipe
        ? recipes
            .map(
              (r) =>
                `<button type="button" data-sequence-legend="${esc(encodeURIComponent(r.key))}" aria-pressed="false"><i style="background:${recipeColor(r.key)}"></i>${esc(r.label)}</button>`,
            )
            .join("")
        : items
            .map(
              (item) =>
                `<button type="button" data-sequence-legend="${esc(item)}" aria-pressed="false"><i style="background:${color(item)}"></i>${esc(d.item.find((r) => r.item === item)?.proddescr || item)}</button>`,
            )
            .join("");
      return `<section class="panel sequence-panel" data-sequence-pool="${esc(pool)}"><div class="panel-head"><h3>Последовательность кампаний · ${esc(d.res.find((r) => r.res === pool)?.resdescr || pool)}</h3><small>${esc(pool)}</small></div><div class="flow-legend campaign-sequence-legend"><button type="button" data-sequence-reset>Все продукты</button>${legends}</div><div class="campaign-machine">${sequences
        .map(({ m, seq }) => {
          const runHours = sum(seq.runs, (r) => r.hours),
            total = runHours + seq.setupHours,
            scale = Math.max(seq.available, total, 1),
            reserve = seq.available - total;
          return `<div class="campaign-month ${ui.month === m ? "selected" : ""}"><button class="text-btn" data-action="month" data-id="${m}">${month(m).split(" ")[0]}</button><div class="capacity-track-wrap"><div class="timeline" style="width:${seq.available > 0 ? (100 * scale) / seq.available : 100}%" data-capacity="${seq.available}" data-total-hours="${total}" aria-label="${esc(month(m))}: работа ${fmt(runHours, 1)} ч, переходы ${fmt(seq.setupHours, 1)} ч, доступно ${fmt(seq.available, 1)} ч">${seq.runs
            .map((run, index) => {
              let at = 0;
              const stops = run.parts.map((p) => {
                const a = at;
                at += (100 * p.hours) / (run.hours || 1);
                return `${color(p.finalItem)} ${a}%,${color(p.finalItem)} ${at}%`;
              });
              const members = byRecipe
                  ? [encodeURIComponent(run.recipe.key)]
                  : [...new Set(run.parts.map((p) => p.finalItem))],
                selected = ui.ganttSelected || [],
                match = run.parts.some(
                  (p) =>
                    selected.includes(p.id) ||
                    p.assignments.some((a) => selected.includes(a.orderId)),
                );
              return `<span class="sequence-setup" style="width:${(100 * run.setupHours) / scale}%" title="${run.reason === "start" ? "Пуск" : run.reason === "limit" ? "Обслуживание: достигнут максимум" : run.reason === "boundary" ? "Фиксированная граница без смены рецептуры" : "Смена рецептуры"} · ${fmt(run.setupHours, 2)} ч" data-setup-hours="${run.setupHours}"></span><button type="button" class="sequence-block ${selected.length && !match ? "chain-dimmed" : ""}" data-action="resource-run" data-id="${esc(pool + "|" + m + "|" + index)}" data-sequence-item="${esc(members[0])}" data-sequence-items="${esc(members.join("|"))}" data-sequence-block="${esc(run.key)}" data-recipe="${esc(run.recipe.key)}" data-run-qty="${run.qty}" data-hours="${run.hours}" style="background:${byRecipe ? recipeColor(run.recipe.key) : `linear-gradient(to right,${stops.join(",")})`};width:${(100 * run.hours) / scale}%" title="${esc(run.recipe.label)} · ${fmt(run.qty, 1)} ${esc(seq.limit.unit)} · работа ${fmt(run.hours, 1)} ч · ${run.parts.length} частей" aria-label="Ресурсная кампания: ${esc(run.recipe.label)}">${run.hours / scale > 0.07 ? esc(run.recipe.label) : ""}</button>`;
            })
            .join(
              "",
            )}${reserve > 0 ? `<span class="sequence-reserve" style="width:${(100 * reserve) / scale}%" title="Свободный фонд ${fmt(reserve, 1)} ч"></span>` : ""}<i class="capacity-end" style="left:${(100 * seq.available) / scale}%" title="Конец доступного фонда ${fmt(seq.available, 1)} ч"></i></div></div><small class="capacity-caption ${reserve < 0 ? "overload" : ""}">${seq.runs.length} кампаний · работа ${fmt(runHours, 1)} ч · переходы ${fmt(seq.setupHours, 1)} ч · ${reserve < 0 ? "дефицит" : "резерв"} ${fmt(Math.abs(reserve), 1)} ч · доступно ${fmt(seq.available, 1)} ч</small></div>`;
        })
        .join(
          "",
        )}</div><div class="sequence-kpis" title="Загрузка = (работа + переходы) / фонд; доля переходов = переходы / занято. Нормативы учебные.">${metric("Загрузка ресурса", load, targetLoad)}${metric("Доля переходов", share, targetSetup)}</div><p class="panel-note campaign-rules"><strong>Кампания:</strong> ${esc(limit?.parameters || "без технологических кампаний")}. ${limit && Number.isFinite(limit.max) ? `Максимум до обслуживания: ${fmt(limit.max)} ${esc(limit.unit)} (учебный ресурсный норматив).` : ""} Объединяются только соседние совместимые части; фиксации сохраняют границы.</p><div class="sequence-scale-key"><span><i class="setup-key"></i>Пуск / переналадка / обслуживание</span><span><i class="reserve-key"></i>Резерв</span><span>Ширина окна = 100% доступного фонда. При перегрузке прокрутите вправо; граница фонда отмечена. Работа — экв. часы IBP, встроенные переналадки IBP заменены оценкой по ресурсным кампаниям; конечные даты — в Ганте.</span></div></section>`;
    })
    .join("")}</div>`;
}
export function resourceRunCard(
  c: Context,
  pool: string,
  month: string,
  index: number,
) {
  const seq = campaignSequence(c.d, c.w, month, pool, c.ui.group),
    run = seq.runs[index];
  if (!run) return "<p>Кампания не найдена</p>";
  const ids = [...new Set(run.parts.map((p) => p.id))];
  return `<h3>${esc(run.recipe.label)}</h3><p>${fmt(run.qty, 2)} ${esc(seq.limit.unit)} · работа ${fmt(run.hours, 2)} ч · переход ${fmt(run.setupHours, 2)} ч</p><p>Состав ресурсной кампании · ${ids.length} производственных кампаний. Исходные заказы и распределения не объединяются и не теряются.</p><div class="chip-list">${ids.map((id) => `<button data-action="planning-card" data-id="${esc(id)}">${esc(id)}</button>`).join("")}</div><div class="table-wrap"><table><thead><tr><th>Материал</th><th>Конечный продукт</th><th>Объём части</th><th>Назначения</th></tr></thead><tbody>${run.parts.map((p) => `<tr><td>${esc(p.item)}</td><td>${esc(c.d.item.find((i) => i.item === p.finalItem)?.proddescr || p.finalItem)}</td><td>${fmt(p.qty, 2)} ${esc(seq.limit.unit)}</td><td>${esc([...new Set(p.assignments.map((a) => `${a.orderId || "Прогноз IBP"}: ${fmt(a.qty, 2)} ${c.d.item.find((i) => i.item === p.finalItem)?.baseuom || ""}`))].join(", "))}</td></tr>`).join("")}</tbody></table></div>`;
}
