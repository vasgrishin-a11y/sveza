import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import {
  businessData,
  configuredData,
  monthlySchedulingData,
} from "../src/model/business-data";
import {
  initialBusiness,
  calculateBusiness,
} from "../src/model/business-engine";
import {
  publishPlan,
  confirmOffer,
  offerOrder,
  createWorkspace,
} from "../src/model/orders";
import {
  baselineWorkspace,
  inheritBaselinePortfolio,
} from "../src/model/version-portfolio";
import {
  orderOperationSelection,
  orderOperationScopes,
} from "../src/model/order-gantt";
import { isApproved } from "../src/model/presentation";
import { approvalStatus } from "../src/ui/approval-status";
import { acceptanceCriteria } from "../src/ui/order-analytics";
import {
  runPortfolioAATP,
  portfolioAATPOptions,
} from "../src/model/portfolio-aatp";
import { orderOTIF } from "../src/model/order-service";
import { checkSchedule } from "../src/model/scheduler";
import {
  defaults,
  type Data,
  type Workspace,
  type Operation,
} from "../src/model/types";
const d = businessData(
  Object.fromEntries(
    readdirSync("data")
      .filter((n) => n.endsWith(".csv"))
      .map((n) => [
        n.slice(0, -4),
        parseCSV(readFileSync("data/" + n, "utf8")),
      ]),
  ) as Data,
);
let original: Workspace;
const get = () => (original ??= initialBusiness(d));
let committed: Workspace;
function accepted() {
  if (committed) return committed;
  const w = publishPlan(d, get(), get().plan!, true);
  const o = w.orders.find((o) => o.id === "ЗК-01-0028")!;
  const input = monthlySchedulingData(
    configuredData(d, w.config),
    w,
    "2027-01",
  );
  const offer = offerOrder(input, w, o, w.mode);
  assert(offer.complete, offer.reasons.join("; "));
  assert(offer.operations.length > 0);
  return (committed = confirmOffer(input, w, o, offer));
}

test("approval badge tracks the current calculation, not a historical approval", () => {
  const w = get();
  assert.match(approvalStatus(w), /data-approval="calculated"/);
  const approved = publishPlan(d, w, w.plan!, true);
  assert.equal(isApproved(approved), true);
  assert.match(approvalStatus(approved), /data-approval="approved"/);
  assert.match(approvalStatus(approved), /UTC/);
  approved.portfolioAATP = {
    minimumMargin: 20,
    expandWindow: true,
    toleranceDays: 12,
  };
  assert.equal(
    isApproved(approved),
    true,
    "AATP criteria must not invalidate IBP",
  );
  approved.config = { ...approved.config, costFactor: 1.1 };
  assert.equal(isApproved(approved), false);
  assert.match(approvalStatus(approved), /Требуется пересчёт/);
});

test("fresh/copy scenarios inherit the exact baseline registry and commitments independently, without copying IBP approval", () => {
  const base = accepted(),
    before = structuredClone(base);
  const unrelated = structuredClone(base);
  unrelated.meta!.caseId = "OTHER";
  unrelated.orders = [];
  assert.equal(baselineWorkspace([unrelated, base]), base);
  assert.throws(() => baselineWorkspace([unrelated]), /Базовая версия/);
  const fresh = createWorkspace(d, "BASE");
  fresh.config = {
    ...defaults("BASE"),
    month: "2027-01",
    horizon: "year",
    name: "Fresh",
  };
  inheritBaselinePortfolio(fresh, base);
  const next = calculateBusiness(d, fresh);
  inheritBaselinePortfolio(next, base);
  assert.deepEqual(next.orders, base.orders);
  assert.equal(isApproved(next), false);
  assert.deepEqual(next.versions, []);
  assert.deepEqual(checkSchedule(next.operations, next.downs), []);
  const ids = new Set(orderOperationSelection(base, ["ЗК-01-0028"]));
  assert(ids.size > 0);
  assert.deepEqual(
    next.operations.filter((op) => ids.has(op.id)),
    base.operations.filter((op) => ids.has(op.id)),
  );
  assert.deepEqual(
    next.reservations,
    base.reservations.filter((r) => r.order === "ЗК-01-0028"),
  );
  next.orders[0].qty++;
  assert.deepEqual(base, before);
  assert.notDeepEqual(next.orders, base.orders);
});

test("all manual-order operations resolve without a runtime campaign entry and retain all dependency branches", () => {
  const w = structuredClone(accepted()),
    id = "ЗК-01-0028";
  w.campaigns = [];
  const found = orderOperationSelection(w, [id]);
  for (const op of w.operations.filter((op) => op.order === id))
    assert(found.has(op.id), op.id);
  assert(found.size > 0);
  assert(orderOperationScopes(w, [id]).length > 0);
  const op = w.operations.find((op) => found.has(op.id))!;
  const end = {
    ...op,
    id: "MONTH-BOUNDARY",
    start: "2027-01-31T23:00",
    end: "2027-02-01T02:00",
    dependencies: [],
    predecessor: "",
  };
  w.operations = [end];
  assert.deepEqual(
    orderOperationScopes(w, [id]).map((s) => s.month),
    ["2027-01", "2027-02"],
  );
  w.operations = [];
  assert.equal(
    orderOperationScopes(w, [id]).length,
    0,
    "Stock/unplaced supply must not fabricate operations",
  );
});

test("batch linkage, shared planning assignments and upstream dependencies work without matching operation.order", () => {
  const w = structuredClone(accepted()),
    id = "ЗК-01-0028";
  const template = w.operations[0];
  const op = (id: string, patch: Partial<Operation>): Operation => ({
    ...template,
    id,
    batch: "OTHER",
    order: "PROGRAM",
    predecessor: "",
    dependencies: [],
    ...patch,
  });
  w.operations = [
    op("RAW", { plant: "UR" }),
    op("TARGET", {
      batch: w.orders.find((o) => o.id === id)!.lines[0].batch,
      dependencies: ["RAW"],
    }),
    op("NOT-MINE", { dependencies: ["RAW"] }),
  ];
  assert.deepEqual([...orderOperationSelection(w, [id])].sort(), [
    "RAW",
    "TARGET",
  ]);
  assert.equal(orderOperationScopes(w, [id]).length, 2);
  // The same order may own a fraction of a shared planning campaign without
  // its number appearing on the materialized operation or a runtime campaign.
  const program = Object.values(w.campaignPrograms!)[0];
  const campaign = program.campaigns[0];
  campaign.id = "SHARED-PLANNING";
  campaign.assignments = [
    {
      needId: "N",
      kind: "order",
      orderId: id,
      lineId: "L",
      qty: 1,
      due: "2027-01-20",
    },
  ];
  w.campaignPrograms = {
    [program.month]: { ...program, campaigns: [campaign] },
  };
  w.campaigns = [];
  w.orders.find((o) => o.id === id)!.lines = [];
  w.operations = [
    op("ASSIGNED", { planningId: campaign.id }),
    op("UNASSIGNED", { planningId: "OTHER" }),
  ];
  assert.deepEqual([...orderOperationSelection(w, [id])], ["ASSIGNED"]);
});

test("AATP validates version-local parameters and expanded acceptance does not redefine standard OTIF", () => {
  const base = structuredClone(get());
  const o = structuredClone(base.orders.find((o) => o.id === "ЗК-01-0028")!);
  o.qty = 5;
  o.requested = "2027-01-10";
  o.releaseDate = "2027-01-20";
  base.orders = [o];
  const w = publishPlan(d, base, base.plan!, true);
  w.portfolioAATP = {
    minimumMargin: 0,
    expandWindow: false,
    toleranceDays: 21,
  };
  const strict = runPortfolioAATP(d, w);
  assert.equal(strict.orders[0].status, "REQUEST");
  assert(strict.orders[0].reviewReasons!.some((r) => r.includes("±7")));
  w.portfolioAATP.expandWindow = true;
  const loose = runPortfolioAATP(d, w);
  assert.equal(
    loose.orders[0].status,
    "CONFIRMED",
    loose.orders[0].reviewReasons?.join("; "),
  );
  assert.equal(loose.orders[0].requested, o.requested);
  assert.equal(loose.orders[0].confirmation!.acceptanceWindowDays, 21);
  assert.equal(orderOTIF(d, loose.orders[0]).good, false);
  assert.equal(orderOTIF(d, loose.orders[0], 21).good, true);
  assert.match(acceptanceCriteria(d, loose.orders[0]), /вне стандартного OTIF/);
  assert.deepEqual(checkSchedule(loose.operations, loose.downs), []);
  assert.deepEqual(
    runPortfolioAATP(d, loose).orders,
    loose.orders,
    "Re-run preserves accepted promises",
  );
  w.portfolioAATP.minimumMargin = 100;
  const expensive = runPortfolioAATP(d, w);
  assert.equal(expensive.orders[0].status, "REQUEST");
  assert(
    expensive.orders[0].reviewReasons!.some((r) =>
      r.includes("Маржинальность"),
    ),
  );
  w.portfolioAATP.minimumMargin = -1;
  assert.throws(() => portfolioAATPOptions(d, w), /от 0 до 100/);
  w.portfolioAATP.minimumMargin = 0;
  w.portfolioAATP.toleranceDays = 6;
  assert.throws(() => runPortfolioAATP(d, w), /от 7 до 31/);
});
