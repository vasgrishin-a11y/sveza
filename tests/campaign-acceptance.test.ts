import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import {
  businessData,
  configuredData,
  monthlySchedulingData,
} from "../src/model/business-data";
import { initialBusiness } from "../src/model/business-engine";
import { approveCampaignPlan } from "../src/model/campaign-publication";
import { offerOrder, confirmOffer, cancelOrder } from "../src/model/orders";
import {
  releaseProvisionalForecast,
  resetConfirmations,
} from "../src/model/portfolio-aatp";
import { checkProgram } from "../src/model/campaign-planning";
import { previewCampaignChange } from "../src/model/campaign-transaction";
import { checkSchedule } from "../src/model/scheduler";
import { orderOperationSelection } from "../src/model/order-gantt";
import { sum, type Data, type Workspace, type Order } from "../src/model/types";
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
let cached: Workspace;
let template: Order;
function fixture() {
  if (!cached) {
    const w = initialBusiness(d);
    // Real routing/material/calendar fixture, limited to one approved monthly SKU.
    const sample = w.orders.find((o) => o.id === "ЗК-01-0028")!;
    template = structuredClone(sample);
    w.plan!.rows = w.plan!.rows.filter(
      (r) =>
        r.month === "2027-01" && r.item === sample.item && r.plant === "KS",
    );
    w.orders = [];
    w.campaignPrograms = {};
    cached = approveCampaignPlan(d, w, ["2027-01"]);
    assert(cached.operations.length > 0);
  }
  return structuredClone(cached);
}
function request(w: Workspace, id = "TEST-1", qty = 5): Order {
  const c = w.campaigns!.find((c) => c.scheduled > 0 && c.plant === "KS")!;
  return {
    ...structuredClone(template),
    id,
    item: c.item,
    qty,
    requested: "2027-01-25",
    status: "REQUEST",
    lines: [],
    revision: 0,
    split: true,
    multiplant: true,
    startFrom: "veneer",
  };
}
function input(w: Workspace) {
  return monthlySchedulingData(configuredData(d, w.config), w, "2027-01");
}
function offered(w: Workspace, o: Order) {
  return offerOrder(input(w), w, o, w.mode);
}
test("approval materializes every monthly campaign; output shortages are explicit and AATP keeps the calendar", () => {
  const w = fixture();
  assert(w.approvedCampaignCalendar);
  assert(w.campaigns!.length > 0);
  assert(
    w.campaignPrograms!["2027-01"].campaigns.every((g) =>
      w.campaigns!.some((c) => c.planningId === g.id),
    ),
  );
  for (const r of w.reconciliation!)
    assert(Math.abs(r.planned - r.scheduled - r.unplaced) < 0.001);
  assert.deepEqual(releaseProvisionalForecast(w), w);
  assert.deepEqual(checkSchedule(w.operations, w.downs), []);
});
test("two customers consume one campaign without duplicate output, stock reservations or calendar operations", () => {
  let w = fixture();
  const original = structuredClone(w),
    o = request(w);
  const a = offered(w, o);
  assert(a.complete, a.reasons.join("; "));
  assert.equal(a.operations.length, 0);
  assert.equal(a.reservations.length, 0);
  const existing = new Set(w.campaigns!.map((c) => c.id));
  assert(a.lines.every((l) => existing.has(l.batch)));
  w = confirmOffer(input(w), w, o, a);
  assert.deepEqual(w.operations, original.operations);
  assert.deepEqual(w.reservations, original.reservations);
  assert.deepEqual(w.productionOutputs, original.productionOutputs);
  const o2 = { ...o, id: "TEST-2", lines: [] };
  const b = offered(w, o2);
  assert(b.complete, b.reasons.join("; "));
  assert.equal(a.lines[0].batch, b.lines[0].batch);
  assert.equal(
    confirmOffer(input(w), w, o, a),
    w,
    "confirmation is idempotent",
  );
  w = confirmOffer(input(w), w, o2, b);
  assert.deepEqual(checkProgram(w, w.campaignPrograms!["2027-01"]), []);
  assert(orderOperationSelection(w, [o.id]).size > 0);
  assert.deepEqual(w.operations, original.operations);
  const lot = w.campaigns!.find((c) => c.id === a.lines[0].batch)!;
  assert(
    sum(
      lot.assignments!.filter((a) => a.kind === "order"),
      (a) => a.qty,
    ) >= 10,
  );
  const cancelled = cancelOrder(w, o.id);
  assert.deepEqual(cancelled.operations, w.operations);
  assert.deepEqual(
    cancelled.orders.find((x) => x.id === o2.id),
    w.orders.find((x) => x.id === o2.id),
  );
  const reset = resetConfirmations(w);
  assert.deepEqual(reset.operations, w.operations);
  assert.deepEqual(reset.reservations, w.reservations);
  assert.deepEqual(checkProgram(reset, reset.campaignPrograms!["2027-01"]), []);
  assert(
    reset.campaigns!.every((c) =>
      (c.assignments || []).every((a) => a.kind === "forecast"),
    ),
  );
});
test("unplaced output is not promiseable; incomplete offers never mutate ledgers", () => {
  const w = fixture(),
    o = request(w);
  for (const c of w.campaigns!) c.scheduled = 0;
  const before = structuredClone(w),
    a = offered(w, o);
  assert(!a.complete);
  assert.deepEqual(w, before);
});
test("manual campaign preview reallocates forecast inside IBP and protects accepted slots", () => {
  let w = fixture();
  const o = request(w),
    a = offered(w, o);
  assert(a.complete, a.reasons.join("; "));
  w = confirmOffer(input(w), w, o, a);
  const before = structuredClone(w);
  const donor = w.campaignPrograms!["2027-01"].campaigns.find(
    (c) => c.assignments.every((a) => a.kind === "forecast") && c.qty > 10,
  )!;
  const command = {
    type: "create" as const,
    plant: donor.plant,
    item: donor.item,
    qty: 10,
    earliest: "2027-01-15",
    source: donor.source,
  };
  const after = previewCampaignChange(d, w, "2027-01", command);
  assert.deepEqual(w, before);
  assert(
    after.campaignPrograms!["2027-01"].campaigns.some((c) =>
      c.id.includes("-MAN-"),
    ),
  );
  assert.equal(
    sum(after.campaignPrograms!["2027-01"].campaigns, (c) => c.qty),
    sum(w.campaignPrograms!["2027-01"].campaigns, (c) => c.qty),
  );
  assert.deepEqual(checkProgram(after, after.campaignPrograms!["2027-01"]), []);
  for (const l of a.lines)
    assert.deepEqual(
      after.operations.filter((op) => op.batch === l.batch),
      w.operations.filter((op) => op.batch === l.batch),
    );
  assert.throws(
    () => previewCampaignChange(d, w, "2027-01", { ...command, qty: 1e9 }),
    /максимум|свободного/,
  );
  assert.throws(
    () =>
      previewCampaignChange(d, w, "2027-01", {
        ...command,
        earliest: "2027-02-01",
      }),
    /Дата/,
  );
  assert.throws(
    () =>
      previewCampaignChange(d, w, "2027-01", { ...command, source: "INVALID" }),
    /Маршрут/,
  );
});
test("approving another month retains the first month's full physical ledgers", () => {
  const w = fixture();
  const row = structuredClone(w.plan!.rows[0]);
  row.month = "2027-02";
  w.plan!.rows.push(row);
  const next = approveCampaignPlan(d, w, ["2027-02"]);
  const oldBatches = new Set(w.campaigns!.map((c) => c.id));
  assert.deepEqual(
    next.operations.filter((op) => oldBatches.has(op.batch)),
    w.operations,
  );
  assert.deepEqual(
    next.reservations.filter((r) => oldBatches.has(r.line)),
    w.reservations,
  );
  assert.deepEqual(
    next.campaigns!.filter((c) => c.month === "2027-01"),
    w.campaigns,
  );
  assert.deepEqual(
    next.reconciliation!.filter((r) => r.month === "2027-01"),
    w.reconciliation,
  );
  assert(next.reconciliation!.some((r) => r.month === "2027-02"));
  assert.deepEqual(checkSchedule(next.operations, next.downs), []);
});
test("allocation respects no-split, free volume, expired proposals and executed quantities", () => {
  let w = fixture();
  const o = request(w),
    a = offered(w, o);
  assert(a.complete);
  const noSplit = { ...o, id: "NO-SPLIT", qty: 1e6, split: false };
  assert(!offered(w, noSplit).complete);
  const blocked = structuredClone(w);
  for (const c of blocked.campaigns!)
    c.assignments = c.assignments?.filter((a) => a.kind !== "forecast");
  assert(!offered(blocked, { ...o, id: "NO-FREE" }).complete);
  w = confirmOffer(input(w), w, o, a);
  const o2 = { ...o, id: "STALE" },
    b = offered(w, o2);
  assert(b.complete);
  const changed = structuredClone(w);
  changed.revision++;
  assert.throws(() => confirmOffer(input(changed), changed, o2, b), /устарело/);
  const live = w.orders.find((x) => x.id === o.id)!;
  live.lines[0].shipped = 2;
  const reset = resetConfirmations(w, true);
  assert.equal(reset.orders.find((x) => x.id === o.id)!.status, "SHIPPED");
  assert.equal(reset.orders.find((x) => x.id === o.id)!.qty, 2);
  assert.deepEqual(reset.operations, w.operations);
  assert.deepEqual(reset.reservations, w.reservations);
  assert.equal(
    sum(
      reset
        .campaigns!.flatMap((c) => c.assignments || [])
        .filter((a) => a.orderId === o.id),
      (a) => a.qty,
    ),
    2,
  );
  assert(!offered(reset, { ...o, id: "UNAPPROVED" }).complete);
});
test("no-split delivery can consume several transfer lots on one site and date", () => {
  const w = fixture();
  const o = request(w, "ONE-DELIVERY", 60);
  o.split = false;
  const offer = offered(w, o);
  assert(offer.complete, offer.reasons.join("; "));
  assert(
    offer.lines.length > 1,
    "fixture spans more than one technological transfer lot",
  );
  assert.equal(new Set(offer.lines.map((l) => l.plant)).size, 1);
  assert.equal(new Set(offer.lines.map((l) => l.promised)).size, 1);
  const next = confirmOffer(input(w), w, o, offer);
  assert.deepEqual(next.operations, w.operations);
  assert.deepEqual(checkProgram(next, next.campaignPrograms!["2027-01"]), []);
});
test("regenerating a program around inherited shared lots does not produce their forecast fraction twice", () => {
  let w = fixture();
  const o = request(w),
    a = offered(w, o);
  assert(a.complete);
  w = confirmOffer(input(w), w, o, a);
  // New version parameters may regenerate all parent program IDs. Physical
  // accepted lots (including their forecast remainder) must still count fully.
  const linked = new Set(a.lines.map((l) => l.batch));
  for (const lot of w.campaigns!.filter((c) => linked.has(c.id)))
    lot.planningId = "INHERITED-OLD";
  for (const op of w.operations.filter((op) => linked.has(op.batch)))
    op.planningId = "INHERITED-OLD";
  const before = structuredClone(w);
  w.campaignPrograms = {};
  w.reconciliation = [];
  const next = approveCampaignPlan(d, w, ["2027-01"]);
  const anchored = new Set(a.lines.map((l) => l.batch));
  assert.deepEqual(
    next.operations.filter((op) => anchored.has(op.batch)),
    before.operations.filter((op) => anchored.has(op.batch)),
  );
  for (const r of next.reconciliation!)
    assert(r.scheduled <= r.planned + 0.011);
  assert(
    sum(next.campaigns!, (c) => c.qty) <=
      sum(w.plan!.rows, (r) => r.production) + 0.011,
  );
  assert(
    sum(next.campaigns!, (c) => c.scheduled) <=
      sum(w.plan!.rows, (r) => r.production) + 0.011,
  );
  assert.deepEqual(checkSchedule(next.operations, next.downs), []);
});
