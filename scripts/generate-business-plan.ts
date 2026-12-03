// Reproducible teaching targets; run explicitly, NEVER when a user recalculates.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { calculateIBP } from "../src/model/ibp";
import { businessData } from "../src/model/business-data";
import { businessEconomics } from "../src/model/economics";
import { defaults, sum, num, round, type Data } from "../src/model/types";
const raw: Data = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv") && !n.startsWith("business_"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
const d = businessData(raw);
const p = businessEconomics(
  d,
  calculateIBP(d, { ...defaults("BASE"), month: "2027-01", horizon: "year" }),
  defaults("BASE"),
);
function csv(file: string, rows: Record<string, unknown>[]) {
  const headers = Object.keys(rows[0]);
  const val = (v: unknown) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  writeFileSync(
    "data/" + file + ".csv",
    "\uFEFF" +
      [
        headers.join(";"),
        ...rows.map((r) => headers.map((h) => val(r[h])).join(";")),
      ].join("\n") +
      "\n",
  );
}
const closing = new Map<string, number>();
csv(
  "business_plan",
  p.rows.map((r, i) => {
    const group = p.rows.filter(
      (x) => x.month === r.month && x.item === r.item,
    );
    const shares = sum(group, (x) => x.shipments);
    const demand =
      sum(
        p.demand.filter((x) => x.month === r.month && x.item === r.item),
        (x) => x.requested,
      ) *
      (shares ? r.shipments / shares : 0) *
      1.025;
    const shipments = round(r.shipments * (1.035 + (i % 3) * 0.005)),
      targetStock = round((shipments / 30) * (r.unit === "T" ? 4 : 5));
    const key = r.plant + "|" + r.item,
      opening = closing.get(key) ?? r.opening,
      stock = round(Math.max(targetStock, opening - shipments));
    closing.set(key, stock);
    const alloc = p.allocations.filter(
      (a) => a.month === r.month && a.plant === r.plant && a.item === r.item,
    );
    const revenue = sum(alloc, (a) => a.cost + a.margin) * 1.045,
      margin = sum(alloc, (a) => a.margin) * 1.06;
    return {
      ...r,
      opening,
      production: round(Math.max(0, shipments + stock - opening)),
      shipments,
      closing: stock,
      demand: round(demand),
      coverage: 99.2,
      revenue: round(revenue),
      margin: round(margin),
      origin: "SYNTHETIC_FIXED_BP_2027",
    };
  }),
);
csv(
  "business_load",
  p.loads.map((l, i) => ({
    ...l,
    used: round(l.available * (0.87 + (i % 6) * 0.015)),
    origin: "SYNTHETIC_FIXED_BP_2027",
  })),
);
const materialClosing = new Map<string, number>();
csv(
  "business_material",
  p.materials.map((r) => {
    const days = new Date(2027, Number(r.month.slice(5)), 0).getDate();
    const closing = round((r.consumed / days) * 7);
    const key = r.loc + "|" + r.item,
      opening = materialClosing.get(key) ?? r.opening,
      missing = Math.max(0, r.consumed + closing - opening),
      produced = r.produced > 0 ? missing : 0,
      receipts = r.produced > 0 ? 0 : missing,
      consumed = round(opening + receipts + produced - closing);
    materialClosing.set(key, closing);
    return {
      ...r,
      opening,
      receipts,
      produced,
      consumed,
      closing,
      min_days: 3,
      target_days: 7,
      max_days: 12,
      origin: "SYNTHETIC_FIXED_BP_2027",
    };
  }),
);
csv(
  "business_targets",
  Array.from({ length: 12 }, (_, i) =>
    [
      "ALL",
      ...d.loc.filter((l) => l.loc_type === "PLANT").map((l) => l.loc),
    ].map((plant) => ({
      month: `2027-${String(i + 1).padStart(2, "0")}`,
      plant,
      otif: 96,
      coverage: 99.2,
      origin: "SYNTHETIC_FIXED_BP_2027",
    })),
  ).flat(),
);
console.log(
  "BP rows",
  p.rows.length,
  "resources",
  p.loads.length,
  "shortages by month",
  Array.from(
    { length: 12 },
    (_, i) =>
      p.demand.filter(
        (r) =>
          r.month === `2027-${String(i + 1).padStart(2, "0")}` &&
          r.requested - r.covered > 0.1,
      ).length,
  ),
);
console.log(
  "Peak loads",
  p.loads.filter((l) => l.available && l.used / l.available > 0.999).length,
);
