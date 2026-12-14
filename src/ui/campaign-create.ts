import type { Context } from "./context";
import { esc } from "./helpers";
export function campaignCreateForm({ w, d, ui }: Context) {
  const rows =
    w.plan?.rows.filter((r) => r.month === ui.month && r.production > 0) || [];
  const options = [...new Set(rows.map((r) => r.plant + "|" + r.item))];
  return `<p>Новая кампания выделяется из свободного прогнозного объёма утверждённого IBP. Общий выпуск не увеличивается. Подтверждённые кампании и история сохраняются. Внеплановый объём требует изменения IBP.</p><form id="campaign-create-form"><div class="form-grid"><label>Площадка / продукт<select name="scope" required>${options
    .map((x) => {
      const [plant, item] = x.split("|");
      return `<option value="${esc(x)}">${esc(plant)} · ${esc(d.item.find((i) => i.item === item)?.proddescr || item)}</option>`;
    })
    .join(
      "",
    )}</select></label><label>Объём в базовой единице продукта<input name="qty" type="number" min="0.1" step="0.1" required/></label><label>Начало не ранее<input name="earliest" type="date" value="${ui.month}-01" required/></label><label>Маршрут<select name="source"><option value="">Автоподбор по технологии</option>${d.production_version
    .filter((v) => rows.some((r) => r.plant === v.loc && r.item === v.item))
    .map(
      (v) =>
        `<option value="${esc(v.prodsource)}">${esc(v.loc)} · ${esc(v.item)} · ${esc(v.prodsource)}</option>`,
    )
    .join(
      "",
    )}</select></label></div><button class="btn primary" type="submit">Предпросмотр размещения</button></form>`;
}
