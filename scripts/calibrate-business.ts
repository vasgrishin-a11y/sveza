import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { businessData } from "../src/model/business-data";
import { calculateBusiness } from "../src/model/business-engine";
import { createWorkspace } from "../src/model/orders";
import { defaults, type Data, sum } from "../src/model/types";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv") && n !== "business_capacity_input.csv")
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
) as Data;
const originalBASE = new Map(
  raw.rescapacity
    .filter((r) => r.scenario === "BASE")
    .map((r) => [
      r.date.slice(0, 7) + "|" + r.res,
      Number(r.netavailbucketcapacity),
    ]),
);
const goals = [
  0.87, 0.89, 0.9, 0.92, 0.93, 0.94, 0.93, 0.91, 0.9, 0.89, 0.88, 0.86,
];
let d = businessData(raw);
let w = createWorkspace(d, "BASE");
w.orders = [];
w.config = { ...defaults("BASE"), month: "2027-01", horizon: "year" };
let p = calculateBusiness(d, w).plan!;
for (let iter = 0; iter < 6; iter++) {
  const limits = new Map<string, number>();
  for (let m = 1; m <= 12; m++) {
    const month = `2027-${String(m).padStart(2, "0")}`,
      ll = p.loads.filter((l) => l.month === month && !l.res.startsWith("TM_"));
    const used = sum(ll, (l) => l.used),
      idle = sum(
        ll.filter((l) => l.used < 0.001),
        (l) => (l.res.includes("ALT_PRESS") ? 480 : 4),
      ),
      target = goals[m - 1];
    const activeRatio = used / (used / target - idle);
    for (const l of ll)
      limits.set(
        month + "|" + l.res,
        l.used > 0.001
          ? l.used / activeRatio
          : l.res.includes("ALT_PRESS")
            ? 480
            : 4,
      );
  }
  raw.business_capacity_input = raw.rescapacity.map((r) => ({
    scenario: r.scenario,
    month: r.date.slice(0, 7),
    res: r.res,
    available_hours: String(
      Math.min(
        new Date(
          Number(r.date.slice(0, 4)),
          Number(r.date.slice(5, 7)),
          0,
        ).getDate() *
          24 *
          Math.max(
            1,
            Number(
              raw.capacity_model_notes.find((n) => n.res === r.res)
                ?.equivalent_parallel_units,
            ) || 1,
          ),
        r.res.startsWith("TM_")
          ? Number(r.netavailbucketcapacity)
          : (limits.get(r.date.slice(0, 7) + "|" + r.res) ??
              Number(r.netavailbucketcapacity)) *
              (Number(r.netavailbucketcapacity) /
                (originalBASE.get(r.date.slice(0, 7) + "|" + r.res) ||
                  Number(r.netavailbucketcapacity) ||
                  1)),
      ),
    ),
    origin: "SYNTHETIC_OPERATING_CALENDAR",
  }));
  d = businessData(raw);
  p = calculateBusiness(d, w).plan!;
  console.log(
    "iteration",
    iter + 1,
    ...goals.map((_, i) => {
      const l = p.loads.filter(
        (r) => r.month === `2027-${String(i + 1).padStart(2, "0")}`,
      );
      return (
        (100 * sum(l, (r) => r.used)) /
        sum(l, (r) => r.available)
      ).toFixed(2);
    }),
  );
}
writeFileSync(
  "data/business_capacity_input.csv",
  "\ufeffscenario;month;res;available_hours;origin\n" +
    raw.business_capacity_input
      .map((r) =>
        [
          r.scenario,
          r.month,
          r.res,
          Number(r.available_hours).toFixed(6),
          r.origin,
        ].join(";"),
      )
      .join("\n") +
    "\n",
);
for (let i = 1; i <= 12; i++) {
  const m = `2027-${String(i).padStart(2, "0")}`;
  console.log(
    m,
    ...["M3", "T"].map((u) => {
      const rows = p.demand.filter((r) => r.month === m && r.unit === u);
      return (
        (100 * sum(rows, (r) => r.covered)) /
        sum(rows, (r) => r.requested)
      ).toFixed(2);
    }),
  );
}
