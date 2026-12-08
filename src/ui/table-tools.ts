type State = {
  sort: number;
  direction: number;
  query: string;
  filters: Record<number, string[]>;
  selected: Set<string>;
};
const states = new Map<string, State>();
const collator = new Intl.Collator("ru", {
  numeric: true,
  sensitivity: "base",
});
export function numeric(s: string) {
  const t = s.replace(/[\s\u00a0₽%↑↓+!]/g, "").replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
export function dateValue(s: string): number | null {
  const iso = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/,
  );
  if (iso) {
    const value = Date.parse(s.replace(" ", "T"));
    return Number.isFinite(value) ? value : null;
  }
  const local = s.match(
    /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/,
  );
  if (local)
    return Date.UTC(
      +local[3],
      +local[2] - 1,
      +local[1],
      +(local[4] || 0),
      +(local[5] || 0),
    );
  const ru = s
    .toLowerCase()
    .match(
      /^(?:([0-9]{1,2})\s+)?(январь|января|февраль|февраля|март|марта|апрель|апреля|май|мая|июнь|июня|июль|июля|август|августа|сентябрь|сентября|октябрь|октября|ноябрь|ноября|декабрь|декабря)\s+(\d{4})$/,
    );
  if (ru) {
    const month = [
      "янв",
      "фев",
      "мар",
      "апр",
      "ма",
      "июн",
      "июл",
      "авг",
      "сен",
      "окт",
      "ноя",
      "дек",
    ].findIndex((m) => ru[2].startsWith(m));
    return Date.UTC(+ru[3], month, +(ru[1] || 1));
  }
  return null;
}
export function compareValues(a: string, b: string) {
  const da = dateValue(a),
    db = dateValue(b);
  if (da !== null && db !== null) return da - db;
  const na = numeric(a),
    nb = numeric(b);
  return na !== null && nb !== null ? na - nb : collator.compare(a, b);
}
/** Protect spreadsheet apps without altering typed negative numbers. */
export function csvValue(value: string) {
  const safe =
    /^[=+@\t\r]/.test(value) || (/^[-]/.test(value) && numeric(value) === null)
      ? "'" + value
      : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
/** Shared, non-mutating analytical table UI. Business action checkboxes are left intact. */
let activeFilter:
  | { details: HTMLDetailsElement; menu: HTMLDivElement }
  | undefined;
let filterEvents = false;
let pinObserver: ResizeObserver | undefined;
function closeColumnFilter() {
  if (!activeFilter) return;
  activeFilter.menu.hidePopover?.();
  activeFilter.details.open = false;
  activeFilter = undefined;
}
function positionFilter(details: HTMLDetailsElement, menu: HTMLDivElement) {
  const rect = details.getBoundingClientRect(),
    width = Math.min(260, window.innerWidth - 24);
  const below = window.innerHeight - rect.bottom - 12,
    above = rect.top - 12;
  const height = Math.min(300, Math.max(below, above));
  Object.assign(menu.style, {
    position: "fixed",
    width: width + "px",
    maxHeight: height + "px",
    margin: "0",
    right: "auto",
    bottom: "auto",
    left:
      Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) + "px",
    top:
      (below >= Math.min(300, above)
        ? rect.bottom + 6
        : Math.max(12, rect.top - Math.min(menu.scrollHeight, height) - 6)) +
      "px",
  });
}
function freezeColumns(root: HTMLElement) {
  root.querySelectorAll<HTMLTableElement>("table").forEach((table) => {
    const cells = table.tHead?.rows[0]?.cells;
    if (!cells?.length) return;
    const selection = !!cells[0].querySelector("input[data-analytical]");
    const count = Math.min(
      cells.length,
      (selection ? 1 : 0) +
        (table.classList.contains("coverage-heatmap") ? 1 : 2),
    );
    let left = 0;
    for (let col = 0; col < count; col++) {
      const width = cells[col].getBoundingClientRect().width;
      // Keep at least half the viewport available for values at narrow widths.
      const pin =
        col <= (selection ? 1 : 0) ||
        left + width <
          Math.max(250, (table.parentElement?.clientWidth || 1000) * 0.6);
      for (const row of Array.from(table.rows)) {
        const cell = row.cells[col];
        if (!cell || cell.colSpan > 1) continue;
        cell.classList.toggle("frozen-column", pin);
        cell.style.setProperty("--pin-left", left + "px");
      }
      if (pin) left += width;
    }
  });
}
export function enhanceTables(root: HTMLElement, scope: string) {
  closeColumnFilter();
  if (!filterEvents) {
    filterEvents = true;
    document.addEventListener("pointerdown", (e) => {
      if (activeFilter && !activeFilter.details.contains(e.target as Node))
        closeColumnFilter();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeColumnFilter();
    });
    window.addEventListener("resize", closeColumnFilter);
    document.addEventListener(
      "scroll",
      (e) => {
        if (activeFilter && !activeFilter.menu.contains(e.target as Node))
          closeColumnFilter();
      },
      true,
    );
  }
  root.querySelectorAll<HTMLTableElement>("table").forEach((table, index) => {
    // Small decision summaries deliberately omit analytical search/filter/export controls.
    if (
      table.hasAttribute("data-static-table") ||
      table.dataset.enhanced ||
      !table.tHead ||
      !table.tBodies[0]
    )
      return;
    const rows = Array.from(table.tBodies[0].rows);
    if (!rows.length) return;
    table.dataset.enhanced = "true";
    const headers = Array.from(table.tHead.rows[0].cells);
    const key =
      scope + "|" + index + "|" + headers.map((h) => h.textContent).join("|");
    const st = states.get(key) || {
      sort: -1,
      direction: 1,
      query: "",
      filters: {},
      selected: new Set<string>(),
    };
    states.set(key, st);
    const values = rows.map((r) =>
      Array.from(r.cells).map((c) => c.textContent?.trim() || ""),
    );
    const ids = rows.map(
      (r, i) => r.dataset.customer || r.textContent || String(i),
    );
    const toolbar = document.createElement("div");
    toolbar.className = "table-toolbar";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Поиск по таблице";
    search.setAttribute("aria-label", "Поиск по таблице");
    search.value = st.query;
    const count = document.createElement("span");
    count.setAttribute("aria-live", "polite");
    const clear = document.createElement("button");
    clear.className = "btn subtle";
    clear.textContent = "Сбросить";
    const exportButton = document.createElement("button");
    exportButton.className = "btn subtle";
    exportButton.textContent = "CSV";
    toolbar.append(search, count, clear, exportButton);
    table.before(toolbar);
    function apply() {
      rows.forEach((r, i) => {
        r.hidden =
          (!!st.query &&
            !values[i]
              .join(" ")
              .toLowerCase()
              .includes(st.query.toLowerCase())) ||
          Object.entries(st.filters).some(
            ([col, selected]) =>
              selected.length > 0 && !selected.includes(values[i][Number(col)]),
          );
      });
      if (st.sort >= 0) {
        [...rows]
          .sort((a, b) => {
            const va = values[rows.indexOf(a)][st.sort] || "",
              vb = values[rows.indexOf(b)][st.sort] || "";
            return st.direction * compareValues(va, vb);
          })
          .forEach((r) => table.tBodies[0].append(r));
      }
      const visible = rows.filter(
        (r) => !r.hidden && r.cells[0]?.querySelector("[data-analytical]"),
      );
      const n = visible.filter((r) =>
        st.selected.has(ids[rows.indexOf(r)]),
      ).length;
      all.checked = visible.length > 0 && n === visible.length;
      all.indeterminate = n > 0 && n < visible.length;
      count.textContent = `${rows.filter((r) => !r.hidden).length} из ${rows.length} · выбрано ${rows.filter((r, i) => !r.hidden && st.selected.has(ids[i])).length}`;
    }
    const selection = document.createElement("th");
    const all = document.createElement("input");
    all.type = "checkbox";
    all.dataset.analytical = "true";
    all.setAttribute("aria-label", "Выбрать все отфильтрованные строки");
    selection.append(all);
    if (!table.hasAttribute("data-no-selection"))
      table.tHead.rows[0].prepend(selection);
    rows.forEach((r, i) => {
      if (table.hasAttribute("data-no-selection")) return;
      if (r.cells.length !== headers.length) return;
      const cell = document.createElement("td"),
        box = document.createElement("input");
      box.type = "checkbox";
      box.dataset.analytical = "true";
      box.checked = st.selected.has(ids[i]);
      box.setAttribute("aria-label", "Выбрать строку " + (i + 1));
      box.addEventListener("change", () => {
        box.checked ? st.selected.add(ids[i]) : st.selected.delete(ids[i]);
        apply();
      });
      cell.append(box);
      r.prepend(cell);
    });
    all.addEventListener("change", () => {
      rows.forEach((r, i) => {
        if (r.hidden) return;
        all.checked ? st.selected.add(ids[i]) : st.selected.delete(ids[i]);
        const box = r.cells[0].querySelector<HTMLInputElement>("input");
        if (box) box.checked = all.checked;
      });
      apply();
    });
    headers.forEach((h, col) => {
      const title = h.textContent || "";
      h.textContent = "";
      const sort = document.createElement("button");
      sort.className = "table-sort";
      sort.textContent = title + " ↕";
      sort.addEventListener("click", () => {
        st.direction = st.sort === col ? -st.direction : 1;
        st.sort = col;
        headers.forEach((x) => x.removeAttribute("aria-sort"));
        h.setAttribute(
          "aria-sort",
          st.direction === 1 ? "ascending" : "descending",
        );
        apply();
      });
      h.append(sort);
      const unique = [...new Set(values.map((v) => v[col] || ""))].sort(
        collator.compare,
      );
      if (unique.length > 1) {
        const details = document.createElement("details");
        details.className = "column-filter";
        const summary = document.createElement("summary");
        summary.textContent = "▾";
        summary.setAttribute("aria-label", "Фильтр: " + title);
        details.append(summary);
        const menu = document.createElement("div");
        menu.className = "table-filter-menu";
        menu.popover = "manual";
        menu.addEventListener("click", (e) => e.stopPropagation());
        const filterSearch = document.createElement("input");
        filterSearch.type = "search";
        filterSearch.placeholder = "Поиск значений";
        filterSearch.setAttribute("aria-label", "Поиск: " + title);
        menu.append(filterSearch);
        filterSearch.addEventListener("input", () =>
          menu
            .querySelectorAll("label")
            .forEach(
              (label) =>
                (label.hidden = !label.textContent
                  ?.toLowerCase()
                  .includes(filterSearch.value.toLowerCase())),
            ),
        );
        let filled = false;
        details.addEventListener("toggle", () => {
          if (!details.open) {
            menu.hidePopover?.();
            if (activeFilter?.details === details) activeFilter = undefined;
            return;
          }
          if (activeFilter?.details !== details) closeColumnFilter();
          activeFilter = { details, menu };
          menu.showPopover?.();
          positionFilter(details, menu);
          if (filled) return;
          filled = true;
          unique.forEach((value) => {
            const label = document.createElement("label"),
              check = document.createElement("input");
            check.type = "checkbox";
            check.dataset.analytical = "true";
            check.checked = st.filters[col]?.includes(value) || false;
            check.addEventListener("change", () => {
              st.filters[col] = check.checked
                ? [...(st.filters[col] || []), value]
                : (st.filters[col] || []).filter((v) => v !== value);
              apply();
            });
            label.append(check, document.createTextNode(value || "Пусто"));
            menu.append(label);
          });
          positionFilter(details, menu);
        });
        details.append(menu);
        h.append(details);
      }
    });
    search.addEventListener("input", () => {
      st.query = search.value;
      apply();
    });
    clear.addEventListener("click", () => {
      st.query = "";
      st.filters = {};
      st.sort = -1;
      st.selected.clear();
      search.value = "";
      table
        .querySelectorAll<HTMLInputElement>("input[data-analytical]")
        .forEach((e) => (e.checked = false));
      rows.forEach((r) => table.tBodies[0].append(r));
      apply();
    });
    exportButton.addEventListener("click", () => {
      const quote = csvValue;
      const csv =
        "\ufeff" +
        [
          headers.map(
            (h) =>
              h.querySelector("button")?.textContent?.replace(" ↕", "") || "",
          ),
          ...Array.from(table.tBodies[0].rows)
            .map((r) => ({ r, i: rows.indexOf(r) }))
            .filter(
              ({ r, i }) =>
                !r.hidden && (!st.selected.size || st.selected.has(ids[i])),
            )
            .map(({ i }) => values[i]),
        ]
          .map((r) => r.map(quote).join(";"))
          .join("\n");
      const url = URL.createObjectURL(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "InPlan_table.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    apply();
  });
  pinObserver?.disconnect();
  pinObserver = new ResizeObserver(() => freezeColumns(root));
  pinObserver.observe(root);
  requestAnimationFrame(() => freezeColumns(root));
}
