/** Regenerate with npx tsx scripts/generate-order-reference.ts.
 * All dates come from the real finite-capacity scheduler. Infeasible wishes
 * stay requests, never accepted commitments. Roughly 7% of accepted orders have
 * a genuinely too-early customer requested delivery date in the teaching set. */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData, configuredData } from "../src/model/business-data";
import { initialBusiness } from "../src/model/business-engine";
import { buildCampaigns } from "../src/model/campaigns";
import { formAllPrograms } from "../src/model/campaign-planning";
import { forecastSignature } from "../src/model/reference-forecast";
import { orderOTIF, transitDays } from "../src/model/order-service";
import { addDays, sum, type Workspace } from "../src/model/types";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
raw.order_forecast_reference = [];
const d = businessData(raw),
  w = initialBusiness(d),
  configured = configuredData(d, w.config),
  months = ["2027-01", "2027-02", "2027-03"];
const previews = new Map<string, Workspace>();
for (let iteration = 0; iteration < 3; iteration++) {
  formAllPrograms(configured, w);
  for (const month of months) {
    const preview = buildCampaigns(configured, w, month);
    previews.set(month, preview);
    for (const o of w.orders.filter(
      (o) => o.status === "CONFIRMED" && o.requested.startsWith(month),
    )) {
      const dated = preview.orders.find((p) => p.id === o.id)!;
      const s = orderOTIF(configured, dated);
      if (s.missing || s.incomplete) {
        if (o.lines.some((l) => l.source === "STOCK")) continue;
        o.status = "REQUEST";
        o.lines = [];
        continue;
      }
      const lastDay = new Date(2027, Number(month.slice(5)), 0).getDate(),
        day = s.delivery.startsWith(month)
          ? Math.min(lastDay, Number(s.delivery.slice(8)))
          : lastDay;
      o.requested = month + "-" + String(day).padStart(2, "0");
      o.originalPromise = o.requested;
    }
  }
}
// Preserve real stock orders. Choose late requests only for production orders
// whose earliest physical delivery is bound by their actual campaign completion.
for (const month of months) {
  formAllPrograms(configured, w);
  const preview = buildCampaigns(configured, w, month);
  const orders = w.orders.filter(
    (o) => o.status === "CONFIRMED" && o.requested.startsWith(month),
  );
  const desired = Math.round(
    orders.filter(
      (o) => d.item.find((i) => i.item === o.item)?.baseuom === "M3",
    ).length * 0.07,
  );
  let risks = orders.filter(
    (o) =>
      !orderOTIF(configured, preview.orders.find((p) => p.id === o.id)!).good,
  ).length;
  for (const o of orders) {
    if (risks >= desired) break;
    if (
      d.item.find((i) => i.item === o.item)?.baseuom !== "M3" ||
      o.lines.some((l) => l.source === "STOCK")
    )
      continue;
    const dated = preview.orders.find((p) => p.id === o.id)!,
      s = orderOTIF(configured, dated);
    if (!s.delivery || !s.good) continue;
    const earliest = dated.lines
      .map((l) => addDays(l.ready, 1 + transitDays(configured, l.path, o.item)))
      .sort()
      .at(-1)!;
    const requested = addDays(earliest, -9);
    if (!requested.startsWith(month)) continue;
    o.requested = requested;
    o.originalPromise = requested;
    risks++;
  }
}
formAllPrograms(configured, w);
const headers = [
  "month",
  "signature",
  "order",
  "item",
  "order_qty",
  "status",
  "requested",
  "line",
  "line_qty",
  "promised",
  "ready",
  "shipment",
  "delivery",
  "cause",
  "origin",
];
const rows: string[][] = [];
for (const month of months) {
  const preview = buildCampaigns(configured, w, month),
    signature = forecastSignature(configured, w, month);
  let good = 0,
    total = 0;
  for (const o of w.orders.filter((o) => o.requested.startsWith(month))) {
    const p = preview.orders.find((p) => p.id === o.id)!;
    if (o.status === "CONFIRMED") {
      total++;
      good += Number(orderOTIF(configured, p).good);
    }
    for (const l of p.lines.length ? p.lines : [undefined])
      rows.push([
        month,
        signature,
        o.id,
        o.item,
        String(o.qty),
        o.status,
        o.requested,
        l?.id || "",
        String(l?.qty || 0),
        l?.promised || "",
        l?.ready || "",
        l?.forecast || "",
        l?.delivery || "",
        l?.cause || "",
        "FINITE_CAPACITY_REFERENCE_2026_12",
      ]);
  }
  console.log(month, {
    confirmed: total,
    good,
    otif: (100 * good) / total,
    stockOrders: preview.orders.filter(
      (o) =>
        o.status === "CONFIRMED" && o.lines.some((l) => l.source === "STOCK"),
    ).length,
    operations: preview.operations.length,
    scheduled: sum(preview.campaigns!, (c) => c.scheduled),
  });
}
const quote = (s: string) =>
  /[;"\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
writeFileSync(
  "data/order_forecast_reference.csv",
  "\ufeff" +
    [headers, ...rows].map((r) => r.map(quote).join(";")).join("\n") +
    "\n",
);
