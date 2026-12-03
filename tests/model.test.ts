import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV, validateData } from "../src/model/data";
import { calculateIBP, checkPlan, controlIBP } from "../src/model/ibp";
import {
  createWorkspace,
  offerOrder,
  confirmOffer,
  cancelOrder,
  quotas,
  quotaRemaining,
  replan,
  forecastDeviations,
  checkWorkspace,
  publishPlan,
  changePromise,
  transferQuota,
  shipLine,
} from "../src/model/orders";
import { scheduleBatch, checkSchedule } from "../src/model/scheduler";
import { workbook } from "../src/export";
import { unzipSync, strFromU8 } from "fflate";
import { defaults, type Data, type Workspace } from "../src/model/types";
const d: Data = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
const lab = () => {
  const w = createWorkspace(d, "BASE", "control");
  w.config.name = "CONTROL";
  return w;
};
function accepted() {
  const w = lab(),
    o = w.orders[0],
    offer = offerOrder(d, w, o, "control");
  assert.equal(offer.complete, true, offer.reasons.join());
  return confirmOffer(d, w, o, offer);
}
test("CSV quoted values, BOM and validation", () => {
  assert.deepEqual(parseCSV('\ufeffa;b\r\n"x;y";"z""w"\r\n'), [
    { a: "x;y", b: 'z"w' },
  ]);
  assert.deepEqual(validateData(d), []);
  assert.equal(d.item.filter((r) => r.itemtype === "FG").length, 23);
});
test("Control April balances and redistribution", () => {
  const before = controlIBP(false),
    p = controlIBP(true);
  assert.equal(before.rows[0].production, 680);
  assert.equal(before.overload, 100);
  assert.deepEqual(
    p.rows.map((r) => r.production),
    [580, 400],
  );
  assert.equal(p.production, 980);
  assert.equal(p.shipments, 1000);
  assert.equal(p.closing, 100);
  for (const r of p.rows)
    assert.equal(r.opening + r.production - r.shipments, r.closing);
});
test("D-104 dry offer, exact quotas, calculated schedule fixtures and atomic confirmation", () => {
  const w = lab(),
    o = w.orders[0],
    a = offerOrder(d, w, o, "control");
  assert.equal(a.complete, true, a.reasons.join());
  assert.equal(w.operations.length, 0);
  assert.equal(w.reservations.length, 0);
  assert.deepEqual(
    a.lines.map((l) => [l.plant, l.qty, l.promised]),
    [
      ["KS", 80, "2027-04-20"],
      ["MN", 40, "2027-04-23"],
    ],
  );
  for (const f of d.order_schedule_fixture) {
    const op = a.operations.find((o) => o.pool === f.res && o.plant === f.loc);
    assert.ok(op);
    assert.equal(op.start, `${f.date}T${f.start_local}`);
    assert.equal(op.end, `${f.date}T${f.end_local}`);
  }
  const next = confirmOffer(d, w, o, a);
  assert.equal(next.operations.length, 14);
  assert.equal(confirmOffer(d, next, o, a), next);
  assert.deepEqual(
    ["KS", "MN"].map((p) =>
      quotaRemaining(
        next,
        quotas(d, next).find(
          (q) =>
            q.plant === p &&
            q.month === "2027-04" &&
            q.group === "FILM" &&
            q.segment === "DIST",
        )!,
      ),
    ),
    [0, 10],
  );
  assert.deepEqual(checkWorkspace(d, next, "control"), []);
});
test("No split, no multiple plants, cancel and reuse", () => {
  const w = lab();
  assert.equal(
    offerOrder(d, w, { ...w.orders[0], split: false }, "control").complete,
    false,
  );
  assert.equal(
    offerOrder(d, w, { ...w.orders[0], multiplant: false }, "control").complete,
    false,
  );
  const a = accepted(),
    next = cancelOrder(a, "D-104");
  assert.equal(next.operations.length, 0);
  assert.equal(next.reservations.length, 0);
  assert.deepEqual(
    ["KS", "MN"].map((p) =>
      quotaRemaining(
        next,
        quotas(d, next).find(
          (q) =>
            q.plant === p &&
            q.month === "2027-04" &&
            q.group === "FILM" &&
            q.segment === "DIST",
        )!,
      ),
    ),
    [80, 50],
  );
  assert.equal(
    offerOrder(d, next, { ...next.orders[0], status: "REQUEST" }, "control")
      .complete,
    true,
  );
});
test("Outage updates forecast not promise, deterministic and month-end movement", () => {
  const w = accepted(),
    down = {
      id: "stop",
      plant: "KS",
      res: "KS_LAM",
      start: "2027-04-18T00:00",
      end: "2027-04-20T00:00",
      reason: "Тест",
    };
  const a = replan(d, w, "control", down),
    b = replan(d, w, "control", down);
  assert.deepEqual(a.operations, b.operations);
  const lines = a.orders.find((o) => o.id === "D-104")!.lines;
  assert.deepEqual(
    lines.map((l) => l.forecast),
    ["2027-04-22", "2027-04-23"],
  );
  assert.deepEqual(
    lines.map((l) => l.promised),
    ["2027-04-20", "2027-04-23"],
  );
  assert.deepEqual(checkWorkspace(d, a, "control"), []);
  assert.deepEqual(forecastDeviations(a), []);
  const may = replan(d, w, "control", { ...down, end: "2027-05-02T00:00" });
  assert.deepEqual(forecastDeviations(may), [
    { month: "2027-04", plant: "KS", delta: -80 },
    { month: "2027-05", plant: "KS", delta: 80 },
  ]);
  assert.ok(may.orders.find((o) => o.id === "D-104")!.originalPromise);
  const q = quotas(d, may).find(
    (q) =>
      q.month === "2027-05" &&
      q.plant === "KS" &&
      q.group === "FILM" &&
      q.segment === "DIST",
  )!;
  const override = structuredClone(may);
  override.versions.push({
    id: "test",
    name: "test",
    plan: {} as any,
    quotas: [{ ...q, limit: 0 }],
    approvedAt: "",
    overrides: [],
  });
  assert.throws(
    () => changePromise(d, override, "D-104", "KS_104"),
    /Недостаточно квоты/,
  );
});
test("Stale offer and no negative stock through two orders", () => {
  const w = lab(),
    o = w.orders[0],
    a = offerOrder(d, w, o, "control");
  const copy = structuredClone(w);
  copy.revision++;
  assert.throws(() => confirmOffer(d, copy, o, a), /устарело/);
  const acceptedW = accepted();
  const second = { ...o, qty: 120 };
  assert.equal(offerOrder(d, acceptedW, second, "control").complete, false);
});
let base: ReturnType<typeof calculateIBP>;
test("Full network: material and resource balances, correct scope and zero Tyumen", () => {
  const t = performance.now();
  base = calculateIBP(d, defaults("BASE"));
  console.log("BASE ms", Math.round(performance.now() - t));
  assert.equal(base.rows.length, 12 * 7 * 23);
  assert.equal(base.demand.length, 1392);
  assert.ok(Number.isFinite(base.margin));
  assert.ok(
    base.allocations.every(
      (a) => Number.isFinite(a.margin) && Number.isFinite(a.cost),
    ),
  );
  assert.deepEqual(checkPlan(base), []);
  assert.equal(
    base.rows
      .filter((r) => r.plant === "TM")
      .reduce((s, r) => s + r.production, 0),
    0,
  );
  assert.equal(
    base.loads.filter((r) => r.plant === "TM").reduce((s, r) => s + r.used, 0),
    0,
  );
  assert.ok(
    base.allocations.some((a) => a.path.some((p) => p.startsWith("W_"))),
  );
});
test("Restart and capacity/demand/cost changes recalculate, stable repeat", () => {
  const c = defaults("TM_RESTART"),
    restart = calculateIBP(d, c);
  assert.deepEqual(checkPlan(restart), []);
  assert.ok(restart.rows.some((r) => r.plant === "TM" && r.production > 0));
  const one = calculateIBP(d, {
    ...defaults("BASE"),
    capacityFactor: 0.1,
    demandFactor: 1.5,
    costFactor: 1.2,
  });
  assert.deepEqual(checkPlan(one), []);
  assert.notEqual(JSON.stringify(one.rows), JSON.stringify(base.rows));
  const two = calculateIBP(d, {
    ...defaults("BASE"),
    capacityFactor: 0.1,
    demandFactor: 1.5,
    costFactor: 1.2,
  });
  assert.deepEqual(one, two);
});
test("Publish generates real segment quotas, immutable history and draft isolation", () => {
  const w = createWorkspace(d, "BASE"),
    before = JSON.stringify(quotas(d, w));
  const n = publishPlan(d, w, base, true);
  assert.equal(w.versions.length, 0);
  assert.equal(n.versions.length, 1);
  assert.equal(JSON.stringify(quotas(d, w)), before);
  for (const q of quotas(d, n).filter((q) => q.segment !== "OTHER")) {
    const allocated = base.allocations
      .filter(
        (a) =>
          a.month === q.month &&
          a.plant === q.plant &&
          a.segment === q.segment &&
          d.item_quota_group.find((g) => g.item === a.item)?.quota_group ===
            q.group,
      )
      .reduce((s, a) => s + a.qty, 0);
    assert.ok(Math.abs(q.limit - allocated) < 0.001);
  }
  assert.ok(quotas(d, n).some((q) => q.segment === "FURN"));
});
test("Routes from log, veneer, optional branches and actual line windows", () => {
  const w = createWorkspace(d, "BASE"),
    o = {
      ...w.orders.find((o) => o.id === "D-201")!,
      startFrom: "log" as const,
    };
  const full = scheduleBatch({
    d,
    scenario: "BASE",
    mode: "network",
    order: o,
    plant: "UI",
    qty: 30,
    batch: "UI_201",
    existing: [],
    reservations: [],
    downs: [],
  });
  assert.ok(full.operations.some((x) => x.sourceRows === "2"));
  assert.ok(full.operations.some((x) => x.sourceRows === "4"));
  assert.ok(full.operations.some((x) => x.sourceRows === "11"));
  assert.ok(full.operations.some((x) => x.sourceRows === "17"));
  assert.deepEqual(checkSchedule(full.operations), []);
  const branch = scheduleBatch({
    d,
    scenario: "BASE",
    mode: "network",
    order: { ...o, item: "FLEX", startFrom: "veneer" },
    plant: "UI",
    qty: 30,
    batch: "UI_BRANCH",
    existing: full.operations,
    reservations: full.reservations,
    downs: [],
  });
  for (const row of ["7", "8", "9"])
    assert.ok(branch.operations.some((x) => x.sourceRows === row));
  assert.deepEqual(
    checkSchedule([...full.operations, ...branch.operations]),
    [],
  );
});
test("Control_cases and outbound commitments verify computed results, network preferred plants are admissibility hints", () => {
  const w = accepted(),
    forecast = replan(d, w, "control", {
      id: "OUT",
      plant: "KS",
      res: "KS_LAM",
      start: "2027-04-18T00:00",
      end: "2027-04-20T00:00",
      reason: "Тест",
    }),
    o = forecast.orders.find((o) => o.id === "D-104")!;
  for (const row of d.outbound_commitments) {
    const line = w.orders
      .find((o) => o.id === row.order_id)!
      .lines.find((l) => l.plant === row.loc)!;
    assert.equal(line.qty, Number(row.confirmed_qty));
    assert.equal(line.promised, row.confirmed_ship_date);
  }
  for (const row of d.control_cases) {
    if (row.case_id === "NETWORK") {
      assert.ok(
        d.production_version.some(
          (v) => v.loc === row.expected_value && v.item === "FSF",
        ),
      );
      continue;
    }
    const actual: Record<string, string> = {
      quota_after_KS: String(
        quotaRemaining(
          w,
          quotas(d, w).find(
            (q) =>
              q.month === "2027-04" &&
              q.group === "FILM" &&
              q.segment === "DIST" &&
              q.plant === "KS",
          )!,
        ),
      ),
      quota_after_MN: String(
        quotaRemaining(
          w,
          quotas(d, w).find(
            (q) =>
              q.month === "2027-04" &&
              q.group === "FILM" &&
              q.segment === "DIST" &&
              q.plant === "MN",
          )!,
        ),
      ),
      qty_requested: String(o.qty),
      KS_delayed_forecast: o.lines.find((l) => l.plant === "KS")!.forecast,
      TM_base_capacity: d.plant_capacity.find((r) => r.loc === "TM")!
        .base_plywood_cap_m3_y,
    };
    assert.equal(actual[row.expected_key], row.expected_value);
  }
});
test("Manual quota transfer: immutable history, owner/reason and no cross-plant over-allocation", () => {
  const w = lab(),
    q = quotas(d, w),
    from = q.find(
      (q) =>
        q.month === "2027-04" &&
        q.group === "FILM" &&
        q.plant === "KS" &&
        q.segment === "OTHER",
    )!,
    to = q.find(
      (q) =>
        q.month === "2027-04" &&
        q.group === "FILM" &&
        q.plant === "KS" &&
        q.segment === "DIST",
    )!;
  w.plan = {
    id: "test",
    rows: [],
    config: w.config,
    demand: [],
    loads: [],
    materials: [],
    allocations: [],
    margin: 0,
    revenue: 0,
    warnings: [],
  };
  const moved = transferQuota(
    d,
    w,
    from.key,
    to.key,
    20,
    "Планировщик",
    "Согласовано",
  );
  assert.equal(moved.versions.length, 1);
  assert.equal(w.versions.length, 0);
  assert.equal(
    quotas(d, moved).find(
      (q) =>
        q.month === "2027-04" &&
        q.group === "FILM" &&
        q.plant === "KS" &&
        q.segment === "DIST",
    )!.limit,
    200,
  );
  assert.equal(sumLimits(quotas(d, moved)), sumLimits(q));
  assert.match(moved.journal.at(-1)!.detail, /Планировщик.*Согласовано/);
  assert.throws(
    () => transferQuota(d, w, from.key, to.key, 10000, "owner", "why"),
    /недостаточно/,
  );
  function sumLimits(qs: ReturnType<typeof quotas>) {
    return qs.reduce((s, q) => s + q.limit, 0);
  }
});
test("Shipment remains quota consumption; cancellation frees only unshipped lines", () => {
  const w = accepted(),
    shipped = shipLine(w, "D-104", "KS_104"),
    cancelled = cancelOrder(shipped, "D-104");
  const ks = quotas(d, cancelled).find(
      (q) =>
        q.month === "2027-04" &&
        q.plant === "KS" &&
        q.group === "FILM" &&
        q.segment === "DIST",
    )!,
    mn = quotas(d, cancelled).find(
      (q) =>
        q.month === "2027-04" &&
        q.plant === "MN" &&
        q.group === "FILM" &&
        q.segment === "DIST",
    )!;
  assert.equal(quotaRemaining(cancelled, ks), 0);
  assert.equal(quotaRemaining(cancelled, mn), 50);
  assert.equal(
    cancelled.orders.find((o) => o.id === "D-104")!.lines[0].shipped,
    80,
  );
});
test("Re-promise checks target month but does not erase deviation to original IBP month", () => {
  const w = replan(d, accepted(), "control", {
      id: "MAY",
      plant: "KS",
      res: "KS_LAM",
      start: "2027-04-18T00:00",
      end: "2027-05-02T00:00",
      reason: "Тест",
    }),
    changed = changePromise(d, w, "D-104", "KS_104");
  assert.match(
    changed.orders.find((o) => o.id === "D-104")!.originalPromise!,
    /2027-04-20/,
  );
  assert.deepEqual(forecastDeviations(changed), [
    { month: "2027-04", plant: "KS", delta: -80 },
    { month: "2027-05", plant: "KS", delta: 80 },
  ]);
});
test("XLSX archive contains valid sheet XML and escapes literal cell text", () => {
  const bytes = workbook([
    { name: "План IBP", rows: [{ текст: '<safe>&"', объём: 580 }] },
  ]);
  const files = unzipSync(bytes);
  assert.ok(files["xl/workbook.xml"]);
  assert.match(
    strFromU8(files["xl/worksheets/sheet1.xml"]),
    /&lt;safe&gt;&amp;&quot;/,
  );
  assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]), /<v>580<\/v>/);
});

test("Network aATP: full-route new production, daily split, dry ledgers and confirmation", () => {
  const w = createWorkspace(d, "BASE");
  const o = {
    ...w.orders.find((o) => o.id === "D-201")!,
    id: "D-BULK",
    qty: 600,
    startFrom: "log" as const,
    multiplant: false,
    split: true,
  };
  const offer = offerOrder(d, w, o, "network");
  assert.equal(offer.complete, true, offer.reasons.join("; "));
  assert.ok(offer.lines.length > 1);
  assert.equal(new Set(offer.lines.map((l) => l.plant)).size, 1);
  assert.equal(w.operations.length, 0);
  assert.equal(w.reservations.length, 0);
  const byDay = new Map<string, number>();
  for (const line of offer.lines)
    byDay.set(line.promised, (byDay.get(line.promised) || 0) + line.qty);
  assert.ok([...byDay.values()].every((q) => q <= 260));
  assert.ok(offer.operations.some((x) => x.sourceRows === "2"));
  const confirmed = confirmOffer(d, w, o, offer);
  assert.deepEqual(checkWorkspace(d, confirmed, "network"), []);
  assert.equal(confirmed.orders.find((x) => x.id === o.id)!.qty, 600);
  const plant = offer.lines[0].plant;
  const delayed = replan(d, confirmed, "network", {
    id: "BULK-PACK",
    plant,
    res: plant + "_PACK",
    start: "2027-04-10T00:00",
    end: "2027-05-01T00:00",
    reason: "Тест очереди отгрузки",
  });
  assert.deepEqual(checkWorkspace(d, delayed, "network"), []);
  const dispatch = new Map<string, number>();
  for (const l of delayed.orders.find((x) => x.id === o.id)!.lines)
    dispatch.set(l.forecast, (dispatch.get(l.forecast) || 0) + l.qty);
  assert.ok([...dispatch.values()].every((q) => q <= 260));
  const other = offerOrder(
    d,
    confirmed,
    { ...o, id: "D-OTHER", qty: 40 },
    "network",
  );
  if (other.complete) {
    const more = confirmOffer(
      d,
      confirmed,
      { ...o, id: "D-OTHER", qty: 40 },
      other,
    );
    assert.deepEqual(checkWorkspace(d, more, "network"), []);
  }
});
test("Network aATP checks quota of the offered month when capacity moves release to May", () => {
  const w = createWorkspace(d, "BASE");
  w.config = { ...w.config, capacityFactor: 0, month: "2027-04" };
  const o = {
    ...w.orders.find((o) => o.id === "D-201")!,
    id: "D-MAY",
    startFrom: "log" as const,
  };
  const offer = offerOrder(d, w, o, "network");
  assert.equal(offer.complete, true, offer.reasons.join("; "));
  assert.ok(
    offer.lines.every(
      (l) =>
        l.promised >= "2027-05-01" &&
        l.quotaKey.includes(l.promised.slice(0, 7)),
    ),
  );
});
