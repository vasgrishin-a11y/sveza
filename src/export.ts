import { inPeriod, selectedMonths } from "./model/selection";
import { bufferDiagnostics } from "./model/campaign-planning";
import { budgetPlan, serviceTarget } from "./model/business-plan";
import { zipSync, strToU8 } from "fflate";
import { type Workspace, type Data, type Mode } from "./model/types";
import { quotas, quotaUsage, forecastDeviations, risk } from "./model/orders";
import { controlIBP } from "./model/ibp";
import {
  metrics,
  comparison,
  service,
  SERVICE_TARGET,
  resourceLoads,
} from "./model/analytics";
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
  analyticsUnit: "M3" | "T" = "M3",
  months?: string[],
  nativeWorkspace: Workspace = w,
) {
  const p = w.plan;
  const filter = (r: { month: string; plant: string; group?: string }) =>
    inPeriod(r.month, { month, months }) &&
    (plant === "ALL" || r.plant === plant) &&
    (group === "ALL" || !r.group || r.group === group);
  const unit = (item: string) =>
    d.item.find((i) => i.item === item)?.baseuom || "";
  const itemFilter = (item: string) =>
    unit(item) === analyticsUnit &&
    (group === "ALL" ||
      d.item.find((i) => i.item === item)?.itemgroup === group);
  const planFilter = (r: { month: string; plant: string; item: string }) =>
    filter(r) && itemFilter(r.item);
  const materialFilter = (r: { month: string; loc: string; item: string }) =>
    inPeriod(r.month, { month, months }) &&
    (plant === "ALL" ||
      r.loc.startsWith(plant + "_") ||
      r.loc.startsWith("W_")) &&
    itemFilter(r.item);
  const slice = { month, months, plant, group, unit: analyticsUnit };
  const summary = p ? metrics(d, p, slice) : undefined;
  const baseline = comparison(d, w, slice);
  const otif = service(d, w, slice, "active");
  const sheets: { name: string; rows: object[] }[] = [
    {
      name: "Параметры",
      rows: [
        {
          режим: mode,
          профиль_мощностей: w.scenario,
          месяцы: selectedMonths({ month, months }).join(", "),
          площадка: plant,
          группа: group,
          версия:
            w.meta?.editionName || w.versions.at(-1)?.id || "CSV-" + w.scenario,
          название_версии: w.meta?.caseName || w.scenario,
          родитель: w.meta?.parent || "",
          ...w.config,
          данные: "Демонстрационные",
          область:
            "Операционные данные — выбранные период, заводы и продукты; коммерческие квоты — исходные единицы группы; технологии, журнал и история утверждений — справочно",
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
          : p?.rows.filter(planFilter) || [],
    },
    {
      name: "Квоты",
      rows: quotas(d, nativeWorkspace)
        .filter((q) => filter(q))
        .map((q) => ({
          ...q,
          занято: quotaUsage(nativeWorkspace, q),
          свободно: Math.max(0, q.limit - quotaUsage(nativeWorkspace, q)),
          единица: q.group === "BIO" ? "T" : "M3",
          примечание: "Квоты зафиксированы в исходных единицах группы",
        })),
    },
    {
      name: "Заказы",
      rows: w.orders
        .filter(
          (o) =>
            inPeriod(o.requested, { month, months }) &&
            itemFilter(o.item) &&
            (plant === "ALL" || o.lines.some((l) => l.plant === plant)),
        )
        .flatMap<Record<string, unknown>>((o) =>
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
      rows: w.operations
        .filter(
          (o) =>
            filter({ month: o.start.slice(0, 7), plant: o.plant }) &&
            (group === "ALL" ||
              (w.campaigns || []).some(
                (c) => c.id === o.batch && itemFilter(c.item),
              )),
        )
        .map((o) => ({
          ...o,
          unit: unit(o.item),
          time_zone: "Местное время площадки",
        })),
    },
    { name: "Загрузка", rows: p ? resourceLoads(d, p, slice) : [] },
    {
      name: "Материалы",
      rows: p?.materials.filter((r) => materialFilter(r)) || [],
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
    {
      name: "Обзор KPI",
      rows: summary
        ? [
            {
              месяцы: selectedMonths({ month, months }).join(", "),
              площадка: plant,
              группа: group,
              единица_объёма: analyticsUnit,
              выпуск: summary.production,
              отгрузки: summary.shipments,
              конечный_запас: summary.stock,
              покрытие_или_вклад_в_спрос_сети_проц:
                summary.coverage ?? "Нет спроса",
              выручка_руб: summary.revenue,
              МД_руб: summary.margin,
              финансовый_срез:
                "Выбранная единица и группа, обеспеченные распределения спроса",
              база_сравнения: baseline?.label || "Нет базы",
              отгрузки_база: baseline?.metrics.shipments ?? "Нет базы",
              выручка_база_руб: baseline?.metrics.revenue ?? "Нет базы",
              МД_база_руб: baseline?.metrics.margin ?? "Нет базы",
              OTIF_прогноз_проц: otif.rate ?? "Нет обязательств",
              OTIF_успешных_заказов: otif.good,
              OTIF_всего_заказов: otif.total,
              OTIF_цель_проц: serviceTarget(d, month, plant),
              цель: "Демонстрационная, не норматив Свезы",
              статус: "План и прогноз, не факт",
            },
          ]
        : [],
    },
    {
      name: "Сервис OTIF",
      rows: otif.rows.map((r) => ({
        заказ: r.order.id,
        клиент:
          d.loc.find((l) => l.loc === r.order.customer)?.locdescr ||
          r.order.customer,
        продукция:
          d.item.find((i) => i.item === r.order.item)?.proddescr ||
          r.order.item,
        месяц_исходного_обещания: r.due.slice(0, 7),
        исходное_обещание: r.due,
        прогноз: r.forecast || "Нет прогноза",
        вовремя_и_полностью: r.good ? "Да" : "Нет",
        дефицит_объёма: r.incomplete ? "Да" : "Нет",
        нет_прогноза: r.missing ? "Да" : "Нет",
        метод:
          "Целый подтверждённый заказ; все партии против исходного обещания, не фактический OTIF",
      })),
    },
  ];
  const bp = budgetPlan(d);
  if (bp)
    sheets.push(
      { name: "Бизнес-план", rows: bp.rows.filter(planFilter) },
      { name: "БП загрузка", rows: resourceLoads(d, bp, slice) },
      {
        name: "БП материалы",
        rows: bp.materials.filter((r) => materialFilter(r)),
      },
    );
  sheets.push(
    {
      name: "Структура затрат",
      rows: (p?.allocations || [])
        .filter(
          (a) =>
            inPeriod(a.month, { month, months }) &&
            (plant === "ALL" || a.plant === plant) &&
            itemFilter(a.item),
        )
        .map((a) => ({
          month: a.month,
          plant: a.plant,
          item: a.item,
          qty: a.qty,
          unit: unit(a.item),
          revenue: a.cost + a.margin,
          margin: a.margin,
          ...a.costs,
        })),
    },
    {
      name: "Кампании",
      rows: (w.campaigns || [])
        .filter(planFilter)
        .map(({ assignments, ...c }) => ({ ...c, unit: unit(c.item) })),
    },
    {
      name: "Потребности выпуска",
      rows: Object.values(w.campaignPrograms || {}).flatMap((p) =>
        p.needs.filter(planFilter),
      ),
    },
    {
      name: "Плановые кампании",
      rows: Object.values(w.campaignPrograms || {}).flatMap((p) =>
        p.campaigns.filter(planFilter).map(({ assignments, ...c }) => c),
      ),
    },
    {
      name: "Распределения выпуска",
      rows: Object.values(w.campaignPrograms || {}).flatMap((p) =>
        p.campaigns
          .filter(planFilter)
          .flatMap((c) =>
            c.assignments.map((a) => ({ campaignId: c.id, ...a })),
          ),
      ),
    },
    {
      name: "Назначения лотов",
      rows: (w.campaigns || []).filter(planFilter).flatMap((l) =>
        (l.assignments || []).map((a) => ({
          batch: l.id,
          planningId: l.planningId,
          scheduled: l.scheduled > 0,
          ...a,
        })),
      ),
    },
    {
      name: "Баланс партий",
      rows:
        w.productionOutputs?.filter((r) =>
          materialFilter({
            ...r,
            month:
              w.operations
                .find((o) => o.id === r.operationId)
                ?.end.slice(0, 7) || month,
          }),
        ) || [],
    },
    {
      name: "Связи обеспечения",
      rows:
        w.supplyFlows?.filter((r) =>
          materialFilter({ ...r, month: r.needed.slice(0, 7) }),
        ) || [],
    },
    {
      name: "Ресурсные серии",
      rows: (w.stageCampaigns || [])
        .filter((s) => filter({ month: s.start.slice(0, 7), plant: s.plant }))
        .map((s) => ({
          ...s,
          planningIds: s.planningIds.join(", "),
          batches: s.batches.join(", "),
          operationIds: s.operationIds.join(", "),
        })),
    },
    { name: "Буферы НЗП", rows: bufferDiagnostics(d, w) },
    { name: "Предложения IBP", rows: w.campaignProposals || [] },
    { name: "Переходы кампаний", rows: w.campaignEconomics || [] },
    {
      name: "Сверка программы",
      rows: w.reconciliation?.filter(planFilter) || [],
    },
    {
      name: "Параметры утверждений",
      rows: w.versions
        .filter((v) => !v.bootstrap)
        .map((v) => ({
          id: v.id,
          approvedAt: v.approvedAt,
          ...v.plan.config,
        })),
    },
  );
  const bytes = workbook(sheets);
  const blob = new Blob([bytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `InPlan_Sveza_${mode}_${w.scenario}_${month}.xlsx`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
