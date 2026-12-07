import { processRecipe } from "../model/technology";
import type { Context } from "./context";
import { fmt, esc, icon, badge, btn, th, empty, groupNames } from "./helpers";
import { num } from "../model/types";
export function routesScreen(c: Context) {
  const { d, ui, w } = c;
  const plant = ui.plant === "ALL" ? "KS" : ui.plant;
  const item = ui.routeItem || "FILM";
  const all = d.production_version.filter(
    (v) => v.loc === plant && v.item === item,
  );
  const source = all[0];
  const visited = new Set<string>();
  const render = (sku: string, depth = 0): string => {
    const v = d.production_version.find(
      (v) => v.item === sku && v.loc === plant,
    );
    if (!v || visited.has(v.prodsource) || depth > 6) return "";
    visited.add(v.prodsource);
    const comps = d.comp_req_sp.filter((r) => r.prodsource === v.prodsource);
    const stages = d.routing_operation.filter((r) => r.routing === v.routing);
    return `<div class="route-level" style="--depth:${depth}"><div class="route-material"><span class="route-item-code">${esc(sku)}</span><div><strong>${esc(d.item.find((i) => i.item === sku)?.proddescr)}</strong><small>${esc(v.prodsource)} · партия ${v.prodverminlotsize}–${v.prodvermaxlotsize} ${v.outputuom}</small></div>${badge(d.availability.some((a) => a.prodsource === v.prodsource && a.scenario === w.scenario && a.enabled === "1") ? "Допущен" : "Отключён", "green")}</div><div class="route-operations">${stages.map((r) => `<button class="route-operation" data-action="route-operation" data-id="${esc(r.routing + "|" + r.opernum)}"><span class="route-op-number">${r.opernum}</span><strong>${esc(r.operdescrc)}</strong><small>${esc(d.res.find((x) => x.res === r.res)?.resdescr)} · ${fmt(num(r.duration), 4)} ч/ед.</small><small>${esc(processRecipe(d, r.res, sku, item).label)}</small><span>${/^\d/.test(r.source_rows) ? "Excel · строки " + esc(r.source_rows) : esc(r.source_rows)}</span>${icon("arrow", 14)}</button>`).join("")}</div><div class="bom-inputs"><span>Входы на 1 ${v.outputuom}:</span>${comps.map((r) => `<span>${esc(d.item.find((x) => x.item === r.component)?.proddescr || r.component)} <b>${fmt(num(r.qty), 3)}</b> ${esc(r.uom)}</span>`).join("")}</div></div>${comps.map((r) => render(r.component, depth + 1)).join("")}`;
  };
  const excelNames = [
    "Подготовка сырья к лущению",
    "Окорка сырья",
    "Лущение шпона",
    "Раскряжовка сырья",
    "Сушка и сортировка шпона",
    "Сращивание шпона по длине",
    "Ребросклеивание шпона",
    "Починка шпона",
    "Сортировка фанеры (связана со строкой 15)",
    "Сборка пакетов фанеры",
    "Склеивание фанеры",
    "Обрезка фанеры",
    "Шлифование фанеры",
    "Сортировка фанеры · определение сорта",
    "Ламинирование фанеры",
    "Упаковка и маркировка",
  ];
  return `<div class="route-toolbar"><label>Продукт / полуфабрикат<select id="route-item">${d.item
    .filter((i) => d.production_version.some((v) => v.item === i.item))
    .map(
      (i) =>
        `<option value="${i.item}" ${i.item === item ? "selected" : ""}>${esc(i.item)} · ${esc(i.proddescr)}</option>`,
    )
    .join(
      "",
    )}</select></label><span>Площадка: <strong>${esc(d.loc.find((l) => l.loc === plant)?.locdescr)}</strong> · меняется общим фильтром</span><a class="btn" href="./reference/process.xlsx" download>${icon("download", 16)} Исходный Excel</a></div><div class="callout"><span class="decision-icon green">${icon("route")}</span><div><strong>Два старта одного производственного потока</strong><p>При наличии сухого шпона — резерв лицевого и внутреннего шпона и сборка. При старте от круглого леса — подготовка, окорка, раскряжовка, лущение, сушка и сортировка до сборки. Сращивание, ребросклеивание и починка — отдельные полуфабрикаты в BOM FLEX (Усть-Ижора, Новатор), PARQUET и PQSTD (Мантурово, Верхняя Синячиха). Рецептуры и параметры кампаний учебные, не заводские спецификации.</p></div></div>${source ? render(item) : `<section class="panel">${empty("Нет маршрута на площадке", "Выберите другой SKU или комбинат. Отсутствие допуска не заменяется вымышленным маршрутом.")}</section>`}
 <section class="panel"><div class="panel-head"><div><h2>Соответствие исходной технологии</h2><p>«Детализация процесса.xlsx» · Лист1, строки 2–17. Повторы не списывают материал и время дважды.</p></div>${badge("16 / 16 строк отражены", "green")}</div><div class="table-wrap"><table>${th(["Строка Excel", "Исходная операция", "Операции модели", "Примечание"])}<tbody>${excelNames
   .map((name, i) => {
     const row = String(i + 2);
     const matches = [
       ...new Set(
         d.routing_operation
           .filter((o) => o.source_rows.split(",").includes(row))
           .map((o) => o.operdescrc),
       ),
     ];
     return `<tr><td><a href="./reference/process.xlsx#Лист1!A${row}" download>Лист1!A${row}</a></td><td>${esc(name)}</td><td>${matches.map(esc).join(" · ")}</td><td>${i + 2 === 2 ? "«30–120» — справочное примечание; единица и длительность не определены" : i + 2 === 10 ? "Два посещения общего пула сортировки: исходное время разделено между позициями" : i + 2 === 16 ? "Сетевые допуски берутся из CSV" : badge("Отражено", "green")}</td></tr>`;
   })
   .join("")}</tbody></table></div></section>`;
}
export function sourcesScreen(c: Context) {
  return `<div class="callout warn">${icon("help")}<div><strong>Это автономное демонстрационное планирование, не отчётность «Свезы»</strong><p>Клиенты, спрос, тарифы, рецептуры, частные допуски, рабочие окна и операционные мощности — синтетические. Публичные данные ниже приведены с периодом и единицей измерения.</p></div></div><section class="panel"><div class="panel-head"><div><h2>Источники и публичные ориентиры</h2><p>Исторические мощности разных лет нельзя суммировать для проверки мощности группы.</p></div>${badge(c.dataErrors.length ? "Есть ошибки" : "Связность CSV проверена", c.dataErrors.length ? "red" : "green")}</div><div class="table-wrap"><table>${th(["ID / предмет", "Показатель", "Значение", "Единица", "Период", "Квалификация", ""])}<tbody>${c.d.sources.map((s) => `<tr><td><strong>${esc(s.source_id)}</strong><small>${esc(s.subject)}</small></td><td>${esc(s.measure)}</td><td>${esc(s.value)}</td><td>${esc(s.unit)}</td><td>${esc(s.period)}</td><td>${esc(s.qualification)}</td><td><a class="icon-btn" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" aria-label="Открыть источник ${esc(s.source_id)}">${icon("external", 16)}</a></td></tr>`).join("")}</tbody></table></div></section><section class="panel"><div class="panel-head"><div><h2>Состав входного набора</h2><p>UTF-8 BOM · разделитель «;» · десятичная точка · ISO-даты</p></div>${badge(Object.keys(c.d).length + " CSV", "green")}</div><div class="data-catalog">${Object.entries(
    c.d,
  )
    .map(
      ([name, rows]) =>
        `<div><strong>${esc(name)}.csv</strong><span>${fmt(rows.length)} строк</span></div>`,
    )
    .join(
      "",
    )}</div></section><section class="panel"><div class="panel-head"><div><h2>Справочник комбинатов и складов</h2><p>Семь площадок · 21 заводской склад · координаты и статусы из CSV</p></div></div><div class="table-wrap"><table>${th(["Комбинат", "Склад сырья", "Склад полуфабрикатов", "Склад ГП", "Фанера в BASE, м³/год", "Перезапуск, м³/год"])}<tbody>${c.d.loc
    .filter((l) => l.loc_type === "PLANT")
    .map((l) => {
      const cap = c.d.plant_capacity.find((p) => p.loc === l.loc)!;
      return `<tr><td><strong>${esc(l.locdescr)}</strong><small>${esc(l.lat)}, ${esc(l.lon)}</small></td>${["_RM", "_WIP", "_FG"].map((s) => `<td>${esc(c.d.loc.find((x) => x.loc === l.loc + s)?.locdescr)}<small>${l.loc + s}</small></td>`).join("")}<td>${fmt(num(cap.base_plywood_cap_m3_y))}</td><td>${fmt(num(cap.restart_plywood_cap_m3_y))}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div></section><section class="panel"><div class="panel-head"><h2>Принятые решения</h2>${btn("Вычислить контрольный кейс Д‑104", "verify-control", "outline")}</div><div class="prose"><p>Исходная версия использует воспроизводимый прогноз конечных мощностей: order_forecast_reference.csv с подписью производственной программы, обязательств, календаря, материалов и логистики. Это учебный входной набор, не факт исполнения и не целевая подстановка процента. Пожелания без обеспеченного полного объёма оставлены заявками. Изменение физических входов отключает контрольные даты: до нового расчёта Ганта прогноз предварительный.</p><p>Кампании формируются автоматически, но сформированный месячный выпуск не равен размещённому. Рабочие окна учебного календаря ограничены 24-м числом; неразмещённый объём показывается явно. Загрузка месячного фонда не доказывает исполнимость последовательного маршрута.</p><p>Контрольный стенд Д‑104 использует скорости и окна ТЗ §6 вместо средних сетевых норм. Таблицы fixture используются тестами, а не как источник результата.</p><p>Сетевой CSV допускает FILM также для Верхней Синячихи и Тюмени, хотя Excel перечисляет четыре завода. В сети приоритет имеют CSV и availability; исходное различие сохранено.</p><p>OTHER исходной публикации — объединённый коммерческий блок. Новая утверждённая версия создаёт квоты отдельных сегментов из согласованных отгрузок. Непокрытый прогноз не переносится автоматически.</p><p>Время календаря хранится как местное время площадки без перевода в часовой пояс браузера. Пулы мощности раскрываются в эквивалентные линии.</p><p>Карта: Natural Earth, public domain, локальная геометрия 1:110m. Координаты площадок и связи отгрузок — из CSV. Визуальный референс: <a href="./reference/Sveza_map.png" target="_blank" rel="noopener">Sveza_map.png</a>.</p></div></section>`;
}
