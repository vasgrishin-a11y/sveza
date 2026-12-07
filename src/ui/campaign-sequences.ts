import type { Context } from "./context";
import { campaignSequence } from "../model/campaign-sequence";
import { processOrder } from "../model/processes";
import { num, sum } from "../model/types";
import { quantityFactor } from "../model/presentation";
import { esc, fmt, month } from "./helpers";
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
  const colors = [
    "#4769ff",
    "#16835d",
    "#9b58be",
    "#b36b00",
    "#157b8e",
    "#bf5472",
  ];
  return `<div class="shared-campaign-sequences" data-plant="${plant}">${pools
    .map((pool) => {
      const sequences = months.map((m) => ({
        m,
        seq: campaignSequence(d, w, m, pool, ui.group),
      }));
      const items = [
        ...new Set(
          sequences.flatMap((x) => x.seq.blocks.map((g) => g.finalItem)),
        ),
      ].sort();
      if (!showContinuous && !items.length) return "";
      return `<section class="panel sequence-panel" data-sequence-pool="${pool}"><div class="panel-head"><h3>Последовательность кампаний · ${esc(d.res.find((r) => r.res === pool)?.resdescr || pool)}</h3><small>${esc(pool)}</small></div><div class="flow-legend campaign-sequence-legend"><button type="button" data-sequence-reset>Все продукты</button>${items.map((item, i) => `<button type="button" data-sequence-legend="${esc(item)}" aria-pressed="false"><i style="background:${colors[i % colors.length]}"></i>${esc(d.item.find((r) => r.item === item)?.proddescr || item)}</button>`).join("")}</div><div class="campaign-machine">${sequences
        .map(({ m, seq }) => {
          const blocked = sum(
            d.daily_calendar.filter(
              (r) =>
                r.scenario === w.scenario &&
                r.res === pool &&
                r.date.startsWith(m),
            ),
            (r) => num(r.blocked_hours),
          );
          const calendar = Math.max(1, seq.available + blocked),
            reserve = seq.available - seq.used;
          return `<div class="campaign-month ${ui.month === m ? "selected" : ""}"><button class="text-btn" data-action="month" data-id="${m}">${month(m).split(" ")[0]}</button><div class="timeline">${seq.blocks
            .map((g) => {
              const selected = ui.ganttSelected || [],
                match =
                  g.assignments.some((a) => selected.includes(a.orderId)) ||
                  selected.includes(g.id);
              return `<button type="button" class="sequence-block ${selected.length && !match ? "chain-dimmed" : ""}" data-action="planning-card" data-id="${esc(g.id)}" data-sequence-item="${esc(g.finalItem)}" data-sequence-block="${esc(g.blockId)}" data-hours="${g.hours}" style="background:${colors[items.indexOf(g.finalItem) % colors.length]};width:${(100 * g.hours) / calendar}%" title="${esc(g.id + " · " + (d.item.find((i) => i.item === g.item)?.proddescr || g.item) + " · " + fmt(g.qty * quantityFactor(d, g.item, ui.analyticsUnit || "M3"), 1) + " " + (ui.analyticsUnit === "T" ? "т" : "м³") + " · " + fmt(g.hours, 1) + " экв. ч · " + g.recipe.label + " · назначения: " + g.assignments.map((a) => a.orderId || "Прогноз IBP").join(", "))}" aria-label="${esc(g.id + " · " + g.item)}"></button>`;
            })
            .join(
              "",
            )}${!seq.blocks.length && seq.scopedUsed ? `<i class="unformed" style="width:${(100 * seq.scopedUsed) / calendar}%" title="Непрерывная загрузка / нет кампаний"></i>` : ""}${blocked ? `<i class="repair" style="width:${(100 * blocked) / calendar}%" title="Недоступно ${fmt(blocked, 1)} ч"></i>` : ""}</div><small>${seq.blocks.length} блоков · ${fmt(seq.scopedUsed, 1)} ч · ${reserve < 0 ? "дефицит" : "резерв"} ${fmt(Math.abs(reserve), 1)} ч</small></div>`;
        })
        .join(
          "",
        )}</div><p class="panel-note">Цвет — конечный продукт; выберите один или несколько продуктов в легенде для подсветки. Порядок и идентификаторы — из программы планирования. Длина — эквивалентные часы общего пула, не даты исполнения. ${!items.length ? "Непрерывная загрузка без кампаний." : "Конечные даты и конфликты — в календарном расписании ниже."}</p></section>`;
    })
    .join("")}</div>`;
}
