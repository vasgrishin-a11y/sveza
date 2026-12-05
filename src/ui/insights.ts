import type { Context } from "./context";
import { isApproved } from "../model/presentation";
import { inPeriod, demandInPlants } from "../model/selection";
import { demandCauses } from "../model/diagnostics";
import { sum } from "../model/types";
import { fmt, esc, month, th, btn } from "./helpers";
export function decisionPanel(c: Context) {
  const { w, d, ui } = c;
  if (isApproved(w)) return "";
  const rows = w.plan!.demand.filter(
    (r) =>
      inPeriod(r.month, ui) &&
      (ui.group === "ALL" ||
        d.item.find((i) => i.item === r.item)?.itemgroup === ui.group) &&
      r.requested - r.covered > 0.05 &&
      demandInPlants(r, ui),
  );
  const qty = sum(rows, (r) => r.requested - r.covered),
    reasons = new Map<string, number>();
  for (const r of rows) {
    const label = demandCauses(d, r)[0].title;
    reasons.set(label, (reasons.get(label) || 0) + r.requested - r.covered);
  }
  const u = ui.analyticsUnit === "T" ? "т" : "м³";
  return `<section class="panel management-focus" id="decision-panel"><div class="panel-head"><div><span class="eyebrow">ДО УТВЕРЖДЕНИЯ ВЕРСИИ</span><h2>! Требуют решения</h2></div>${btn("Рассмотреть и утвердить", "navigate", "primary", 'data-id="plan"')}</div><details class="decision-summary"><summary><span><strong>${fmt(qty, 1)} ${u} не обеспечено</strong><small>${rows.length} строк спроса · дефицит сети по проверяемым площадкам</small></span><span>${
    [...reasons]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([r, q]) => `${esc(r)} — ${fmt(q, 1)} ${u}`)
      .join("<br>") || "Нет дефицита спроса"
  }</span><b>Раскрыть все строки ↓</b></summary><div class="table-wrap"><table>${th(["Месяц", "Покупатель", "Продукт", "Спрос", "Обеспечено", "Дефицит, " + u, "Основная причина", "Решение"])}<tbody>${rows
    .map((r) => {
      const cause = demandCauses(d, r)[0];
      return `<tr><td>${month(r.month)}</td><td>${esc(d.loc.find((l) => l.loc === r.customer)?.locdescr || r.customer)}</td><td>${esc(d.item.find((i) => i.item === r.item)?.proddescr)}</td><td>${fmt(r.requested, 1)}</td><td>${fmt(r.covered, 1)}</td><td>${fmt(r.requested - r.covered, 1)}</td><td>${esc(cause.title)}<small>${esc(cause.detail)}</small></td><td>${esc(cause.action)}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div></details><p class="panel-note">Каждая строка включена в итог один раз. Дополнительные ограничения доступны во вкладке «Непокрытый спрос». После утверждения текущего расчёта блок скрывается; принятые отклонения сохраняются.</p></section>`;
}
export function yearSwitch(id: string, year: string) {
  return `<div class="year-switch" role="group" aria-label="Год графика ${id}">${["2027", "2026"].map((y) => `<button data-action="chart-year" data-id="${id}|${y}" aria-pressed="${year === y}" class="btn ${year === y ? "primary" : "subtle"}">${y} · ${y === "2026" ? "Факт" : "План"}</button>`).join("")}</div>`;
}
