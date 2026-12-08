import type { Context } from "./context";
import { subgroup } from "../model/presentation";
import { esc, groupNames } from "./helpers";
/** Uses the shared SKU selection, including selections made outside inventory. */
export function productTree(c: Context, allowEmpty = false) {
  const items = c.d.item.filter((i) => i.itemtype === "FG"),
    selected = new Set(
      allowEmpty && c.ui.items !== undefined
        ? c.ui.items
        : c.ui.items?.length
          ? c.ui.items
          : items.map((i) => i.item),
    );
  const check = (ids: string[], label: string) => {
    const count = ids.filter((id) => selected.has(id)).length;
    return `<label><input type="checkbox" data-sku-set="${esc(ids.join("|"))}" ${count === ids.length ? "checked" : ""} ${count && count < ids.length ? 'data-indeterminate="true" aria-checked="mixed"' : ""}/>${esc(label)} <small>${count}/${ids.length}</small></label>`;
  };
  return `<details class="product-tree panel" data-product-branch="root"><summary>Продукция · группы → подгруппы → SKU · выбрано ${selected.size} из ${items.length}</summary><div class="product-tree-body">${check(
    items.map((i) => i.item),
    "Вся продукция",
  )}${[...new Set(items.map((i) => i.itemgroup))]
    .map((group) => {
      const rows = items.filter((i) => i.itemgroup === group);
      return `<details open data-product-branch="${esc(group)}"><summary>${esc(groupNames[group] || group)}</summary>${check(
        rows.map((i) => i.item),
        "Вся группа",
      )}${[...new Set(rows.map((i) => subgroup(c.d, i.item)))]
        .map((name) => {
          const rr = rows.filter((i) => subgroup(c.d, i.item) === name);
          return `<details data-product-branch="${esc(group + "|" + name)}"><summary>${esc(name)}</summary>${check(
            rr.map((i) => i.item),
            "Вся подгруппа",
          )}${rr.map((i) => `<label><input type="checkbox" data-sku="${esc(i.item)}" ${selected.has(i.item) ? "checked" : ""}/>${esc(i.proddescr)}</label>`).join("")}</details>`;
        })
        .join("")}</details>`;
    })
    .join("")}</div></details>`;
}
