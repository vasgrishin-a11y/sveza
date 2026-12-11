import type { Data, Workspace, Config } from "../model/types";
import {
  defaultSettings,
  emptyScope,
  type ParameterRule,
  type VersionSettings,
} from "../model/settings";
import { esc, fmt, btn, groupNames } from "./helpers";
const definitions: Record<string, [string, string, string, number][]> = {
  sales: [
    [
      "discount",
      "Скидка к цене, %",
      "Коммерческая скидка уменьшает выручку и МД выбранных продаж.",
      0,
    ],
    [
      "demand",
      "Спрос к базе, %",
      "Меняет прогноз в выбранном периоде, но не уменьшает принятые обязательства.",
      100,
    ],
    [
      "seasonality",
      "Сила сезонности, %",
      "100% — исходный профиль, выше — сильнее месячные пики и провалы.",
      100,
    ],
    [
      "price",
      "Цена реализации, %",
      "Меняет выручку, маржу и экономическую допустимость поставки.",
      100,
    ],
  ],
  production: [
    [
      "conversionCost",
      "Стоимость передела, %",
      "Множитель переменных затрат производства выбранного продукта.",
      100,
    ],
    [
      "energyCost",
      "Тариф энергии, %",
      "Меняет энергетическую составляющую МД.",
      100,
    ],
    [
      "hours",
      "Доступный фонд, %",
      "Рабочие часы выбранных ресурсов. Меньше часов — выше загрузка и риск дефицита.",
      100,
    ],
    [
      "speed",
      "Производительность, %",
      "Выпуск за час: увеличение сокращает необходимое время.",
      100,
    ],
    [
      "setup",
      "Время переналадок, %",
      "Часы переходов между производственными сериями.",
      100,
    ],
    [
      "downtime",
      "Простой в месяц, ч",
      "Исключает время из фонда ресурса в выбранных месяцах.",
      0,
    ],
    [
      "campaignMin",
      "Минимум кампании, ед. SKU",
      "Меньшие остатки не запускаются отдельной кампанией.",
      10,
    ],
    [
      "campaignMax",
      "Максимум кампании, ед. SKU",
      "Большой объём делится на технологически допустимые кампании.",
      400,
    ],
  ],
  logistics: [
    [
      "throughput",
      "Пропускная способность, %",
      "Предельный объём на выбранном плече или складе.",
      100,
    ],
    [
      "freight",
      "Транспортный тариф, %",
      "Стоимость перевозки по выбранным плечам.",
      100,
    ],
    [
      "leadtime",
      "Срок перевозки, %",
      "Меняет дату поставки и попадание заказа в OTIF.",
      100,
    ],
    [
      "storage",
      "Вместимость склада, %",
      "Ограничивает накопление и пополнение складов.",
      100,
    ],
  ],
  raw: [
    [
      "rawPrice",
      "Закупочная цена сырья, %",
      "Меняет стоимость сырья в BOM и маржу готового продукта.",
      100,
    ],
    [
      "supply",
      "Поставки сырья, %",
      "Доступный объём закупок выбранных материалов.",
      100,
    ],
  ],
  inventory: [
    [
      "holdingCost",
      "Ставка хранения, %",
      "Стоимость средних запасов за календарные дни месяца.",
      100,
    ],
    [
      "target",
      "Целевой запас, %",
      "Желаемый уровень относительно базовой политики материалов и ГП.",
      100,
    ],
    [
      "safety",
      "Страховой запас, %",
      "Резерв, который нельзя обещать клиенту как свободный запас.",
      100,
    ],
  ],
};
const titles: Record<string, string> = {
  sales: "Продажи",
  production: "Производство",
  logistics: "Логистика",
  inventory: "Запасы",
  raw: "Сырьё",
};
function picks(
  name: string,
  title: string,
  rows: [string, string][],
  selected: string[],
) {
  return `<details class="scope-pick"><summary>${esc(title)} <small>${selected.length ? selected.length + " выбрано" : "Все · " + rows.length}</small></summary><div><button type="button" class="btn subtle scope-all">Выбрать всё</button><button type="button" class="btn subtle scope-clear">Очистить всё</button>${rows.map(([id, label]) => `<label><input type="checkbox" name="${name}" value="${esc(id)}" ${!selected.length || selected.includes(id) ? "checked" : ""}>${esc(label)}</label>`).join("")}</div></details>`;
}
function logisticsLanes(d: Data) {
  const groups = new Map<string, { ids: string[]; label: string }>();
  for (const lane of d.tlane_prod) {
    const key = lane.from_loc + "|" + lane.to_loc;
    const row = groups.get(key) || {
      ids: [],
      label: `${d.loc.find((l) => l.loc === lane.from_loc)?.locdescr || lane.from_loc} → ${d.loc.find((l) => l.loc === lane.to_loc)?.locdescr || lane.to_loc}`,
    };
    row.ids.push(lane.lane);
    groups.set(key, row);
  }
  return [...groups.values()].map(
    (r) => [r.ids.join(","), r.label] as [string, string],
  );
}
function lanePicks(d: Data, r: ParameterRule, prefix: string) {
  const rows = logisticsLanes(d);
  let html = picks(
    prefix + "lanes",
    "Плечи",
    rows,
    r.lanes.length
      ? rows
          .filter(([ids]) => ids.split(",").some((id) => r.lanes.includes(id)))
          .map(([ids]) => ids)
      : [],
  );
  // Preserve a previously product-scoped lane rule when merely reopening the editor.
  for (const [ids] of rows) {
    const members = ids.split(","),
      original = members.filter((id) => r.lanes.includes(id));
    if (original.length && original.length < members.length)
      html = html.replace(
        `value="${esc(ids)}"`,
        `value="${esc(ids)}" data-original-lanes="${esc(original.join(","))}" title="Частичный состав товарных плеч сохранён; изменение флажка применится ко всему направлению"`,
      );
  }
  return html;
}
function block(d: Data, r: ParameterRule, index: number) {
  const prefix = "r." + index + ".";
  const chosen = (key: string) => r[key as keyof ParameterRule] as string[];
  const items = d.item.filter(
    (i) => ["inventory", "raw"].includes(r.section) || i.itemtype === "FG",
  );
  return `<fieldset class="scenario-block ${r.section}-block" data-rule="${index}"><legend>${titles[r.section]}</legend><input type="hidden" name="${prefix}section" value="${r.section}"><div class="rule-scope"><label>С<input type="month" name="${prefix}from" value="${r.from}" min="2027-01" max="2027-12" required></label><label>По<input type="month" name="${prefix}to" value="${r.to}" min="2027-01" max="2027-12" required></label>${picks(
    prefix + "plants",
    "Заводы",
    d.loc.filter((l) => l.loc_type === "PLANT").map((l) => [l.loc, l.locdescr]),
    r.plants,
  )}${picks(
    prefix + "items",
    ["inventory", "raw"].includes(r.section)
      ? "Материалы / продукты"
      : "Продукты",
    items.map((i) => [i.item, i.proddescr]),
    r.items,
  )}${picks(
    prefix + "groups",
    "Группы",
    Object.entries(groupNames).filter(([k]) => k !== "ALL"),
    r.groups,
  )}${
    r.section === "production"
      ? picks(
          prefix + "resources",
          "Ресурсы",
          d.res
            .filter(
              (x) => !r.plants.length || r.plants.includes(x.res.split("_")[0]),
            )
            .map((x) => [x.res, x.resdescr]),
          r.resources,
        )
      : ""
  }${
    r.section === "sales"
      ? picks(
          prefix + "clients",
          "Клиенты",
          d.loc
            .filter((l) => l.loc.startsWith("C"))
            .map((l) => [l.loc, l.locdescr]),
          r.clients,
        ) +
        picks(
          prefix + "segments",
          "Сегменты",
          d.demand_stream.map((l) => [l.dmdstream, l.descr]),
          r.segments,
        )
      : ""
  }${
    ["logistics", "inventory", "raw"].includes(r.section)
      ? picks(
          prefix + "locations",
          "Склады",
          d.loc
            .filter(
              (l) => l.loc.startsWith("W_") || l.loc_type === "FACTORY_WH",
            )
            .map((l) => [l.loc, l.locdescr]),
          r.locations,
        )
      : ""
  }${
    r.section === "logistics" ? lanePicks(d, r, prefix) : ""
  }</div><div class="parameter-grid">${definitions[r.section].map(([key, title, help, initial]) => `<label>${title}<input type="number" name="${prefix}v.${key}" value="${r.values[key] === undefined ? initial : r.values[key] * (key === "downtime" || key.startsWith("campaign") ? 1 : 100)}" min="${["downtime", "discount"].includes(key) ? 0 : 0.1}" max="${key === "discount" ? 100 : key === "downtime" || key.startsWith("campaign") ? 100000 : 1000}" step="0.1" required><small class="param-help">${help}</small></label>`).join("")}</div><button type="button" class="btn subtle remove-rule">Убрать правило</button></fieldset>`;
}
export function versionEditor(
  d: Data,
  w: Workspace,
  all: Workspace[],
  edit: boolean,
) {
  const settings = w.config.settings || defaultSettings();
  const rules = settings.rules.flatMap((r) => {
    if (
      r.section !== "inventory" ||
      (r.values.rawPrice === undefined && r.values.supply === undefined)
    )
      return [r];
    const { rawPrice, supply, ...inventory } = r.values;
    return [
      { ...r, values: inventory },
      {
        ...r,
        id: r.id + "-raw",
        section: "raw" as const,
        values: {
          ...(rawPrice === undefined ? {} : { rawPrice }),
          ...(supply === undefined ? {} : { supply }),
        },
      },
    ];
  });
  return `<div class="version-manager">${all.map((v) => `<div><b>${esc(v.meta?.caseName)}</b><span>${fmt(v.plan?.margin ? v.plan.margin / 1e6 : 0, 1)} млн ₽ МД</span>${btn("Изменить", "manage-edit", "outline", `data-id="${v.meta?.caseId}"`)}${btn("Пересчитать", "manage-recalculate", "outline", `data-id="${v.meta?.caseId}"`)}${btn("Удалить", "manage-delete", "subtle", `data-id="${v.meta?.caseId}"`)}</div>`).join("")}</div><form id="config-form" class="version-editor"><input type="hidden" name="edit" value="${edit ? "yes" : "no"}"><input type="hidden" name="createType" value="edition"><div class="editor-heading"><label>Название версии<input name="name" value="${esc(edit ? w.meta?.caseName : w.meta?.caseName + " · копия")}" required></label>${edit ? "" : `<label>Основа<select name="basis"><option value="copy">Параметры выбранной версии · портфель Базовой</option><option value="fresh">Параметры с нуля · портфель Базовой</option></select></label>`}</div>${edit ? "" : `<p class="panel-note">Каждая новая версия получает независимую копию всех заказов Базовой версии вместе с обязательствами. Утверждение IBP не переносится. «С нуля» относится к параметрам, не к портфелю.</p>`}<details class="availability-tree"><summary>Доступность заводов и ресурсов · по умолчанию всё, кроме Тюмени</summary>${d.loc
    .filter((l) => l.loc_type === "PLANT")
    .map(
      (l) =>
        `<details><summary><label><input type="checkbox" name="enabledPlant" value="${l.loc}" ${settings.disabledPlants.includes(l.loc) ? "" : "checked"}>${esc(l.locdescr)}</label></summary><div>${d.res
          .filter((r) => r.res.startsWith(l.loc + "_"))
          .map(
            (r) =>
              `<label><input type="checkbox" name="enabledResource" value="${r.res}" ${settings.disabledResources.includes(r.res) ? "" : "checked"}>${esc(r.resdescr)}</label>`,
          )
          .join("")}</div></details>`,
    )
    .join(
      "",
    )}</details><p class="panel-note">«Выбрать всё» и «Очистить всё» — разные действия. Пустая обязательная область не позволяет сохранить правило. Отсутствующая карточка использует базовые параметры модели. Каждое правило имеет собственный период и заводы. При пересечении последнее правило заменяет значение того же параметра. Изменение снимает утверждение, но не переписывает исходные обещания.</p><div id="parameter-blocks">${rules.map((r, i) => block(d, r, i)).join("")}</div><div class="action-row">${Object.entries(
    titles,
  )
    .map(
      ([key, title]) =>
        `<button type="button" class="btn outline add-rule" data-section="${key}">+ ${title}</button>`,
    )
    .join(
      "",
    )}</div><fieldset class="scenario-block"><legend>Приоритеты обеспечения · сверху вниз</legend><p>При дефиците сначала обеспечивается приоритет 1, затем 2 и далее. Невыбранные потребности — после списка.</p><div class="action-row"><select id="priority-choice"><optgroup label="Сегменты">${d.demand_stream.map((x) => `<option value="segment|${x.dmdstream}">${esc(x.descr)}</option>`).join("")}</optgroup><optgroup label="Клиенты">${d.loc
    .filter((l) => l.loc.startsWith("C"))
    .map((x) => `<option value="client|${x.loc}">${esc(x.locdescr)}</option>`)
    .join("")}</optgroup><optgroup label="Продукты">${d.item
    .filter((i) => i.itemtype === "FG")
    .map(
      (x) => `<option value="product|${x.item}">${esc(x.proddescr)}</option>`,
    )
    .join(
      "",
    )}</optgroup></select><button type="button" id="priority-add" class="btn outline">Добавить приоритет</button></div><ol id="priority-list">${settings.priorities.map((p) => priorityRow(p.kind, p.id, d)).join("")}</ol></fieldset><div class="dialog-actions"><button type="reset" class="btn outline">Сбросить изменения</button>${btn("Отмена", "close-modal", "outline")}<button type="submit" class="btn primary">${edit ? "Сохранить и пересчитать" : "Создать и пересчитать"}</button></div></form>`;
}
function priorityRow(kind: string, id: string, d: Data) {
  const label =
    kind === "segment"
      ? d.demand_stream.find((s) => s.dmdstream === id)?.descr
      : kind === "client"
        ? d.loc.find((l) => l.loc === id)?.locdescr
        : d.item.find((i) => i.item === id)?.proddescr;
  return `<li data-kind="${kind}" data-id="${id}">${esc(label || id)} <button type="button" class="priority-up" aria-label="Выше">↑</button><button type="button" class="priority-down" aria-label="Ниже">↓</button><button type="button" class="priority-remove" aria-label="Убрать">×</button></li>`;
}
export function bindVersionEditor(d: Data) {
  const form = document.getElementById("config-form");
  if (!form) return;
  form.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!el) return;
    if (el.classList.contains("add-rule")) {
      const next = Date.now();
      document.getElementById("parameter-blocks")!.insertAdjacentHTML(
        "beforeend",
        block(
          d,
          {
            ...emptyScope(),
            id: String(next),
            section: el.dataset.section as ParameterRule["section"],
            values: {},
          },
          next,
        ),
      );
    }
    if (
      el.classList.contains("scope-all") ||
      el.classList.contains("scope-clear")
    ) {
      const scope = el.closest(".scope-pick")!;
      scope.querySelectorAll<HTMLInputElement>("input").forEach((x) => {
        x.checked = el.classList.contains("scope-all");
        delete x.dataset.originalLanes;
      });
      scope.querySelector("summary small")!.textContent = el.classList.contains(
        "scope-all",
      )
        ? "Все"
        : "Ничего не выбрано";
    }
    if (el.classList.contains("remove-rule")) el.closest("fieldset")?.remove();
    if (el.id === "priority-add") {
      const [kind, id] = (
        document.getElementById("priority-choice") as HTMLSelectElement
      ).value.split("|");
      if (!form.querySelector(`li[data-kind="${kind}"][data-id="${id}"]`))
        document
          .getElementById("priority-list")!
          .insertAdjacentHTML("beforeend", priorityRow(kind, id, d));
    }
    const li = el.closest("li");
    if (li && el.classList.contains("priority-up") && li.previousElementSibling)
      li.parentNode!.insertBefore(li, li.previousElementSibling);
    if (li && el.classList.contains("priority-down") && li.nextElementSibling)
      li.parentNode!.insertBefore(li.nextElementSibling, li);
    if (li && el.classList.contains("priority-remove")) li.remove();
  });
  form.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    delete input.dataset.originalLanes;
    if (input.name === "basis") {
      const blocks = form.querySelector("#parameter-blocks")!;
      if (input.value === "fresh") {
        blocks.setAttribute("data-copy", blocks.innerHTML);
        form.dataset.copyAvailability = JSON.stringify(
          Array.from(
            form.querySelectorAll<HTMLInputElement>(
              '[name="enabledPlant"],[name="enabledResource"]',
            ),
          ).map((x) => x.checked),
        );
        form.dataset.copyPriorities =
          form.querySelector("#priority-list")!.innerHTML;
        blocks.innerHTML = "";
        form
          .querySelectorAll<HTMLInputElement>('[name="enabledPlant"]')
          .forEach((x) => {
            x.checked = x.value !== "TM";
          });
        form
          .querySelectorAll<HTMLInputElement>('[name="enabledResource"]')
          .forEach((x) => {
            x.checked = !x.value.startsWith("TM_");
          });
        form.querySelector("#priority-list")!.innerHTML = "";
      } else if (blocks.hasAttribute("data-copy")) {
        blocks.innerHTML = blocks.getAttribute("data-copy")!;
        const checked = JSON.parse(form.dataset.copyAvailability || "[]");
        form
          .querySelectorAll<HTMLInputElement>(
            '[name="enabledPlant"],[name="enabledResource"]',
          )
          .forEach((x, i) => (x.checked = checked[i] ?? x.checked));
        form.querySelector("#priority-list")!.innerHTML =
          form.dataset.copyPriorities || "";
      }
    }
    if (input.name === "enabledPlant") {
      const box = input.closest("details");
      box
        ?.querySelectorAll<HTMLInputElement>("[name=enabledResource]")
        .forEach((x) => (x.checked = input.checked));
    }
    form.querySelectorAll<HTMLElement>(".scope-pick").forEach((p) => {
      const n = p.querySelectorAll("input:checked").length;
      p.querySelector("summary small")!.textContent = n
        ? n + " выбрано"
        : "Ничего не выбрано";
    });
  });
}
export function readVersionSettings(
  form: HTMLFormElement,
  d: Data,
): VersionSettings {
  const f = new FormData(form),
    settings = defaultSettings();
  settings.disabledPlants = d.loc
    .filter(
      (l) =>
        l.loc_type === "PLANT" && !f.getAll("enabledPlant").includes(l.loc),
    )
    .map((l) => l.loc);
  settings.disabledResources = d.res
    .filter((r) => !f.getAll("enabledResource").includes(r.res))
    .map((r) => r.res);
  settings.rules = Array.from(
    form.querySelectorAll<HTMLElement>("[data-rule]"),
  ).map((el) => {
    const prefix = "r." + el.dataset.rule + ".",
      scope = emptyScope(),
      section = String(f.get(prefix + "section")) as ParameterRule["section"];
    for (const key of Object.keys(scope))
      if (Array.isArray((scope as any)[key])) {
        const inputs = Array.from(
          el.querySelectorAll<HTMLInputElement>("input"),
        ).filter((x) => x.name === prefix + key);
        const checked = inputs.filter((x) => x.checked);
        if (inputs.length && !checked.length)
          throw new Error(
            "Выберите хотя бы один объект или нажмите «Выбрать все»",
          );
        (scope as any)[key] =
          checked.length === inputs.length &&
          !checked.some((x) => x.dataset.originalLanes)
            ? []
            : checked.flatMap((x) =>
                key === "lanes"
                  ? (x.dataset.originalLanes ?? x.value).split(",")
                  : [x.value],
              );
      } else (scope as any)[key] = String(f.get(prefix + key));
    if (scope.from > scope.to)
      throw new Error("Начало периода должно быть раньше окончания");
    const values = Object.fromEntries(
      definitions[section].map(([key]) => {
        const value = Number(f.get(prefix + "v." + key));
        if (
          !Number.isFinite(value) ||
          value < 0 ||
          (!["downtime", "discount"].includes(key) && value === 0) ||
          (key === "discount" && value > 100)
        )
          throw new Error("Проверьте параметры");
        return [
          key,
          value / (key === "downtime" || key.startsWith("campaign") ? 1 : 100),
        ];
      }),
    );
    if (section === "production" && values.campaignMax < values.campaignMin)
      throw new Error("Максимум кампании не может быть меньше минимума");
    return { ...scope, id: crypto.randomUUID(), section, values };
  });
  settings.priorities = Array.from(
    form.querySelectorAll<HTMLElement>("#priority-list li"),
  ).map((li) => ({ kind: li.dataset.kind as "segment", id: li.dataset.id! }));
  return settings;
}
