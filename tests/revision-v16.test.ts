import { service } from "../src/model/analytics";
import { presentation } from "../src/model/presentation";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import {
  businessData,
  configuredData,
  monthlySchedulingData,
} from "../src/model/business-data";
import { initialBusiness } from "../src/model/business-engine";
import { publishPlan, offerOrder, confirmOffer } from "../src/model/orders";
import {
  runPortfolioAATP,
  resetConfirmations,
} from "../src/model/portfolio-aatp";
import { buildCampaigns } from "../src/model/campaigns";
import { checkSchedule } from "../src/model/scheduler";
import { checkSetupTransitions } from "../src/model/technology";
import { applyDemoRequestProfile } from "../src/model/demo-orders";
import { orderOTIF } from "../src/model/order-service";
import {
  productionDate,
  forecastOrder,
  portfolioOrders,
} from "../src/model/order-timeline";
import { campaignSequences } from "../src/ui/campaign-sequences";
import { obligationsTable } from "../src/ui/order-analytics";
import type { Context } from "../src/ui/context";
import { sum, type Data, type Workspace, type Order } from "../src/model/types";
const raw = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
) as Data;
const d = businessData(raw);
let base: Workspace;
const get = () => (base ??= initialBusiness(d));

test("V16 fixed demo request profiles preserve volumes, customer dates after acceptance, and edited requests", () => {
  const w = get();
  assert.equal(w.orders.length, 358);
  for (const o of w.orders) {
    const p = d.demo_order_profile.find((r) => r.order === o.id)!;
    assert.equal(o.qty, Number(p.original_qty));
    assert.equal(o.requested, p.requested);
    assert.equal(o.releaseDate, p.release_date);
  }
  const changed = structuredClone(w);
  const row = d.demo_order_profile[0];
  const o = changed.orders[0];
  o.requested = "2027-01-18";
  applyDemoRequestProfile(d, changed);
  assert.equal(o.requested, "2027-01-18");
  o.status = "CONFIRMED";
  o.requested = row.original_requested;
  applyDemoRequestProfile(d, changed, true);
  assert.equal(o.requested, row.original_requested);
});
test("V16 every rendered campaign block carries its name independently of its month share", () => {
  const c = { d, w: get(), ui: { month: "2027-01", group: "ALL" } } as Context;
  const html = campaignSequences(c, "KS", ["2027-01", "2027-02"]);
  assert.ok(html.includes("sequence-label"));
  assert.equal(
    [...html.matchAll(/data-sequence-block=/g)].length,
    [...html.matchAll(/class="sequence-label">[^<]+</g)].length,
  );
});
test("V16 portfolio filters are independent and IBP/review do not replace the actual order status", () => {
  const w = structuredClone(get());
  const a = w.orders[0],
    b = w.orders[1];
  a.status = "CONFIRMED";
  a.confirmation = { method: "MANUAL", at: "2027-01-01" };
  b.status = "REQUEST";
  b.reviewReasons = ["Нужен выбор"];
  assert.deepEqual(
    portfolioOrders(d, [a, b], "confirmed").map((o) => o.id),
    [a.id],
  );
  assert.deepEqual(
    portfolioOrders(d, [a, b], "request").map((o) => o.id),
    [b.id],
  );
  assert.equal(portfolioOrders(d, [a, b]).length, 2);
  const html = obligationsTable({ d, w } as Context, [a, b]);
  assert.ok(html.includes("Подтверждение IBP"));
  assert.ok(html.includes("Вручную пользователем"));
  assert.ok(html.includes("Заявка"));
  const outside = portfolioOrders(d, [a, b], "outside");
  assert.deepEqual(
    outside.map((o) => o.id),
    [a.id],
  );
});
test("V16 accepted manual production dates and operations survive opening/rebuilding Gantt without duplicate production", () => {
  let w = publishPlan(d, get(), get().plan!, true);
  const o = w.orders.find((o) => o.id === "ЗК-01-0028")!;
  const dated = monthlySchedulingData(
    configuredData(d, w.config),
    w,
    "2027-01",
  );
  const offer = offerOrder(dated, w, o, "network");
  assert.ok(offer.complete, offer.reasons.join(";"));
  assert.ok(
    offer.operations.length > 0,
    "The fixture must exercise real production, not only stock",
  );
  w = confirmOffer(dated, w, o, offer);
  assert.equal(
    w.orders.find((x) => x.id === o.id)!.confirmation!.method,
    "MANUAL",
  );
  const before = structuredClone(w.orders.find((x) => x.id === o.id)!);
  const ops = w.operations
    .filter((op) => op.order === o.id)
    .map((op) => [op.id, op.res, op.start, op.end]);
  const next = buildCampaigns(configuredData(d, w.config), w, "2027-01");
  assert.deepEqual(next.orders.find((x) => x.id === o.id)!.lines, before.lines);
  assert.deepEqual(
    next.operations
      .filter((op) => op.order === o.id)
      .map((op) => [op.id, op.res, op.start, op.end]),
    ops,
  );
  assert.equal(
    new Set(next.operations.map((op) => op.id)).size,
    next.operations.length,
  );
  assert.deepEqual(checkSchedule(next.operations, next.downs), []);
  for (const l of before.lines.filter((l) => (l.productionQty || 0) > 0)) {
    const end = next.operations
      .filter((op) => op.batch === l.batch && op.item === o.item)
      .map((op) => op.end.slice(0, 10))
      .sort()
      .at(-1);
    assert.equal(productionDate(next, before, l), end);
    assert.equal(
      sum(
        next.campaigns!.filter((c) => c.id === l.batch),
        (c) => c.scheduled,
      ),
      l.productionQty,
    );
  }
  const feb = buildCampaigns(configuredData(d, next.config), next, "2027-02");
  assert.deepEqual(feb.orders.find((x) => x.id === o.id)!.lines, before.lines);
  assert.deepEqual(
    feb.operations
      .filter((op) => op.order === o.id)
      .map((op) => [op.id, op.res, op.start, op.end]),
    ops,
  );
  assert.deepEqual(
    feb.supplyFlows?.filter((f) =>
      ops.some(
        ([id]) => w.operations.find((op) => op.id === id)?.batch === f.batch,
      ),
    ),
    next.supplyFlows?.filter((f) =>
      ops.some(
        ([id]) => w.operations.find((op) => op.id === id)?.batch === f.batch,
      ),
    ),
  );
  assert.deepEqual(checkSchedule(feb.operations, feb.downs), []);
  const reset = resetConfirmations(w);
  assert.equal(
    reset.orders.find((x) => x.id === o.id)!.confirmation,
    undefined,
  );
});
test("V16 real AATP delivery forecasts cover approximately 80 percent of the whole demo portfolio, without accepting bad promises", () => {
  const original = get();
  const w = runPortfolioAATP(d, publishPlan(d, original, original.plan!, true));
  const good = w.orders.filter(
    (o) => orderOTIF(d, forecastOrder(o)).good,
  ).length;
  const ratio = good / w.orders.length;
  assert.ok(
    ratio >= 0.78 && ratio <= 0.83,
    `${good}/${w.orders.length} = ${100 * ratio}%`,
  );
  const confirmed = w.orders.filter((o) => o.status === "CONFIRMED");
  assert.ok(confirmed.length > 50);
  assert.ok(
    confirmed.every(
      (o) => o.confirmation?.method === "AUTO" && orderOTIF(d, o).good,
    ),
  );
  assert.ok(
    w.orders
      .filter((o) => o.releaseDate! > o.requested)
      .every((o) => o.status === "REQUEST"),
  );
  assert.deepEqual(checkSchedule(w.operations, w.downs), []);
  assert.deepEqual(checkSetupTransitions(d, w.operations, w.config), []);
  assert.ok(
    w.orders.some((o) =>
      forecastOrder(o).lines.some((l) => l.delivery === l.forecast),
    ),
  );
  assert.ok(
    w.orders.some((o) =>
      forecastOrder(o).lines.some((l) => l.delivery! > l.forecast),
    ),
  );
  const slice = {
    month: "2027-01",
    months: ["2027-01", "2027-02", "2027-03"],
    plant: "ALL",
    group: "ALL",
    unit: "M3" as const,
  };
  const score = service(d, w, slice, "active");
  assert.equal(score.total, 358);
  assert.equal(score.good, good);
  const acceptedIds = new Set(confirmed.map((o) => o.id));
  const acceptedTimes = (v: Workspace) =>
    v.operations
      .filter((op) => acceptedIds.has(op.order))
      .map((op) => [op.id, op.res, op.start, op.end])
      .sort((a, b) => a[0].localeCompare(b[0]));
  const gantt = buildCampaigns(configuredData(d, w.config), w, "2027-01");
  assert.deepEqual(
    acceptedTimes(gantt),
    acceptedTimes(w),
    "Opening Gantt preserves every automatically accepted operation across all promise months",
  );
  for (const o of confirmed)
    assert.deepEqual(gantt.orders.find((x) => x.id === o.id)!.lines, o.lines);
  assert.deepEqual(checkSchedule(gantt.operations, gantt.downs), []);
  assert.deepEqual(
    checkSetupTransitions(d, gantt.operations, gantt.config),
    [],
  );
  const tonnes = presentation(d, w, "T");
  assert.equal(
    service(tonnes.d, tonnes.w, { ...slice, unit: "T" }, "active").good,
    good,
    "OTIF must be unit-independent, including unaccepted proposals",
  );
  assert.equal(get().orders.filter((o) => o.status === "CONFIRMED").length, 0);
});
