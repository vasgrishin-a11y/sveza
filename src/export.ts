import { zipSync, strToU8 } from "fflate";
import { type Workspace, type Data, type Mode } from "./model/types";
import { quotas, quotaUsage, forecastDeviations, risk } from "./model/orders";
import { controlIBP } from "./model/ibp";
const xml = (x: unknown) =>
  String(x ?? "").replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
function column(n: number) {
  let out = "";
  while (n > 0) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}
export function workbook(
  sheets: { name: string; rows: object[] }[],
): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const put = (p: string, s: string) =>
    (files[p] = strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s,
    ));
  put(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
  );
  put(
    "_rels/.rels",
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  put(
    "xl/workbook.xml",
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
  );
  put(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
  );
  sheets.forEach((s, i) => {
    const headers = [...new Set(s.rows.flatMap((r) => Object.keys(r)))];
    const rows = [
      headers,
      ...s.rows.map((r) =>
        headers.map((h) => (r as Record<string, unknown>)[h]),
      ),
    ];
    put(
      `xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetData>${rows.map((r, j) => `<row r="${j + 1}">${r.map((v, k) => (typeof v === "number" ? `<c r="${column(k + 1)}${j + 1}"><v>${Number.isFinite(v) ? v : 0}</v></c>` : `<c r="${column(k + 1)}${j + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`)).join("")}</row>`).join("")}</sheetData></worksheet>`,
    );
  });
  return zipSync(files);
}
export function exportWorkspace(
  d: Data,
  w: Workspace,
  mode: Mode,
  month: string,
  plant: string,
  group: string,
  redistributed = true,
) {
  const p = w.plan;
  const filter = (r: { month: string; plant: string; group?: string }) =>
    r.month === month &&
    (plant === "ALL" || r.plant === plant) &&
    (group === "ALL" || !r.group || r.group === group);
  const unit = (item: string) =>
    d.item.find((i) => i.item === item)?.baseuom || "";
  const sheets = [
    {
      name: "Параметры",
      rows: [
        {
          режим: mode,
          сценарий: w.scenario,
          месяц: month,
          площадка: plant,
          группа: group,
          версия: w.versions.at(-1)?.id || "CSV-" + w.scenario,
          данные: "Демонстрационные",
          область:
            "План, квоты, материалы и загрузка — текущий срез; заказы, расписание, маршруты и отклонения — весь рабочий портфель",
          дата: new Date().toISOString(),
        },
      ],
    },
    {
      name: "План IBP",
      rows:
        mode === "control"
          ? controlIBP(redistributed).rows.map((r) => ({
              ...r,
              month: "2027-04",
              unit: "M3",
            }))
          : p?.rows.filter(filter) || [],
    },
    {
      name: "Квоты",
      rows: quotas(d, w)
        .filter(filter)
        .map((q) => ({
          ...q,
          занято: quotaUsage(w, q),
          свободно: Math.max(0, q.limit - quotaUsage(w, q)),
          единица: q.group === "BIO" ? "T" : "M3",
        })),
    },
    {
      name: "Заказы",
      rows: w.orders.flatMap<Record<string, unknown>>((o) =>
        o.lines.length
          ? o.lines.map((l) => ({
              заказ: o.id,
              клиент: o.customer,
              SKU: o.item,
              единица: unit(o.item),
              статус: o.status,
              запрос: o.requested,
              исходное_обещание: o.originalPromise,
              ...l,
            }))
          : [
              {
                заказ: o.id,
                клиент: o.customer,
                SKU: o.item,
                единица: unit(o.item),
                статус: o.status,
                запрос: o.requested,
                объём: o.qty,
              },
            ],
      ),
    },
    {
      name: "Расписание",
      rows: w.operations.map((o) => ({
        ...o,
        unit: unit(o.item),
        time_zone: "Местное время площадки",
      })),
    },
    { name: "Загрузка", rows: p?.loads.filter(filter) || [] },
    {
      name: "Материалы",
      rows:
        p?.materials.filter(
          (r) =>
            r.month === month &&
            (plant === "ALL" || r.loc.startsWith(plant + "_")),
        ) || [],
    },
    { name: "Маршруты", rows: d.routing_operation },
    {
      name: "Отклонения",
      rows: [
        ...forecastDeviations(w).map((x) => ({ ...x, unit: "M3" })),
        ...risk(w).map((x) => ({ ...x, unit: "M3" })),
      ] as Record<string, unknown>[],
    },
    { name: "Журнал", rows: w.journal },
  ];
  const bytes = workbook(sheets);
  const blob = new Blob([bytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `InPlan_Свеза_${mode}_${w.scenario}_${month}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
