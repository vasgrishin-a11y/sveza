import { MONTHS, selectedMonths } from "../model/selection";
import type { UIState } from "./context";
import { esc, month } from "./helpers";
export function periodLabel(ui: Pick<UIState, "month" | "months">) {
  const mm = selectedMonths(ui);
  if (mm.length === 12) return "Весь 2027 год";
  if (mm.length === 1) return month(mm[0]);
  const contiguous = mm.every(
    (m, i) => !i || Number(m.slice(5)) === Number(mm[i - 1].slice(5)) + 1,
  );
  return contiguous
    ? month(mm[0]).replace(" 2027", "") + " — " + month(mm.at(-1)!)
    : mm.map((m) => month(m).replace(" 2027", "")).join(", ") + " 2027";
}
export function periodFilter(ui: UIState, open = false) {
  const single = ui.screen === "gantt";
  const options = MONTHS.map(
    (m) =>
      `<option value="${m}" ${ui.month === m ? "selected" : ""}>${month(m)}</option>`,
  ).join("");
  if (single)
    return `<label>Период · один месяц<select id="month">${options}</select></label>`;
  const selected = selectedMonths(ui);
  return `<div class="period-control"><span>Период</span><details class="period-picker" ${open ? "open" : ""}><summary aria-label="Выбрать периоды">${esc(periodLabel(ui))}<span>▾</span></summary><div class="period-options"><div class="action-row"><button type="button" class="btn subtle" data-action="period-all">Все месяцы</button><button type="button" class="btn subtle" data-action="period-reset">Сбросить</button></div><label class="period-quick">Один месяц<select id="month" aria-label="Быстрый выбор месяца">${options}</select></label>${MONTHS.map((m) => `<label class="period-option"><input type="checkbox" data-period="${m}" ${selected.includes(m) ? "checked" : ""}/>${month(m)}</label>`).join("")}<button type="button" class="btn primary" data-action="period-close">Готово</button></div></details></div>`;
}
