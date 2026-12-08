import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseCSV } from "../src/model/data";
import { simplifyProduction, hasCampaigns } from "../src/model/processes";
import { veneerRoutes } from "../src/model/veneer-routes";
import { materialClosure, itemSlice } from "../src/model/item-selection";
import { materialStockNorm } from "../src/model/inventory-norm";
import {
  concreteLineCount,
  concreteLineNorm,
} from "../src/model/line-calendar";
import { processRecipe } from "../src/model/technology";
import {
  scheduleBatch,
  checkSchedule,
  type SchedulingInput,
} from "../src/model/scheduler";
import {
  num,
  defaults,
  type Data,
  type Order,
  type Operation,
} from "../src/model/types";
const raw: Data = Object.fromEntries(
  readdirSync("data")
    .filter((n) => n.endsWith(".csv"))
    .map((n) => [n.slice(0, -4), parseCSV(readFileSync("data/" + n, "utf8"))]),
);
const d = simplifyProduction(veneerRoutes(raw));
test("V12: veneer work is manufactured BOM, capacity norms conserved and board/bio routes retained", () => {
  assert.equal(d.item.length, raw.item.length + 3);
  const version = d.production_version.find(
    (v) => v.prodsource === "UI_FLEX_A",
  )!;
  const rr = d.routing_operation.filter((r) => r.routing === version.routing);
  assert.ok(!rr.some((r) => /SPLICE|EDGE|REPAIR/.test(r.res)));
  assert.equal(
    d.comp_req_sp.find(
      (r) => r.prodsource === "UI_FLEX_A" && r.component === "FACE_REPAIR",
    )?.qty,
    "0.25",
  );
  assert.ok(materialClosure(d, ["FLEX"]).has("LOG"));
  assert.ok(materialClosure(d, ["FLEX"]).has("FACE_LONG"));
  for (const code of ["SPLICE", "EDGE", "REPAIR"]) {
    const original = raw.routing_operation.find(
      (r) => r.routing === "R_UI_FLEX_A" && r.res === "UI_" + code,
    )!;
    const intermediate = d.routing_operation.find(
      (r) =>
        r.routing ===
        "R_UI_FLEX_A_" +
          { SPLICE: "FACE_LONG", EDGE: "CORE_WIDE", REPAIR: "FACE_REPAIR" }[
            code
          ],
    )!;
    assert.ok(
      Math.abs(
        num(original.duration) -
          num(intermediate.duration) * (code === "EDGE" ? 0.86 : 0.25),
      ) < 1e-7,
    );
  }
  for (const item of ["FACE_LONG", "CORE_WIDE", "FACE_REPAIR"]) {
    const source = d.prodsource_sp.find(
      (r) => r.loc === "UI" && r.item === item,
    )!;
    assert.ok(
      d.availability.some(
        (r) => r.prodsource === source.prodsource && r.enabled === "1",
      ),
    );
    assert.ok(!d.inventory_sp.some((r) => r.item === item));
  }
  const sorts = rr.filter((r) => r.res === "UI_SORT");
  assert.equal(sorts.length, 2);
  assert.notEqual(sorts[0].operdescrc, sorts[1].operdescrc);
  assert.equal(
    num(sorts[0].duration) + num(sorts[1].duration),
    num(
      raw.routing_operation.find(
        (r) => r.routing === "R_UI_FLEX_A" && r.res === "UI_SORT",
      )?.duration,
    ),
  );
  for (const code of [
    "CHIP",
    "BOARDDRY",
    "BOARDPRESS",
    "BOARDSAND",
    "BOARDLAM",
    "BIO",
  ])
    assert.ok(
      d.routing_operation.some((r) => r.res.endsWith("_" + code)),
      code,
    );
});
test("V12: process campaign rules and compatibility are technological, not just FG names", () => {
  for (const suffix of ["PREP", "DEBARK", "BUCK", "REPAIR", "SORT", "PACK"])
    assert.equal(hasCampaigns("KS_" + suffix), false);
  for (const suffix of [
    "PEEL",
    "DRY",
    "SPLICE",
    "EDGE",
    "LAY",
    "PRESS",
    "TRIM",
    "SAND",
    "LAM",
  ])
    assert.equal(hasCampaigns("KS_" + suffix), true);
  assert.equal(
    processRecipe(d, "KS_PEEL", "WET", "FK").key,
    processRecipe(d, "KS_PEEL", "WET", "FSF").key,
  );
  assert.notEqual(
    processRecipe(d, "KS_PEEL", "WET").key,
    processRecipe(d, "KS_PEEL", "WETS").key,
  );
  assert.notEqual(
    processRecipe(d, "KS_PRESS", "FK").key,
    processRecipe(d, "KS_PRESS", "FSF").key,
  );
  assert.equal(processRecipe(d, "KS_PACK", "FK").key, "");
  assert.ok(
    d.prod_cap_req_sp
      .filter((r) => !hasCampaigns(r.res))
      .every((r) => num(r.setup_hours) === 0),
  );
});
test("V12: synthetic material stock days and zero-consumption handling stay in native units", () => {
  const row = {
    month: "2027-01",
    loc: "KS_RM",
    item: "LOG",
    unit: "M3",
    consumed: 310,
    closing: 90,
  } as any;
  assert.deepEqual(
    [materialStockNorm(d, row).days, materialStockNorm(d, row).norm],
    [10, 100],
  );
  assert.equal(
    materialStockNorm(d, { ...row, item: "GLUE_PF", unit: "KG" }).norm,
    150,
  );
  assert.equal(materialStockNorm(d, { ...row, item: "FACE" }).norm, 30);
  assert.equal(materialStockNorm(d, { ...row, item: "WET" }).norm, 10);
  assert.equal(materialStockNorm(d, { ...row, consumed: 0 }).ratio, null);
});
function fixture() {
  const x = structuredClone(d),
    source = x.prodsource_sp.find((r) => r.prodsource === "KS_FSF_A")!;
  x.comp_req_sp = x.comp_req_sp.filter(
    (r) => r.prodsource !== source.prodsource,
  );
  const v = x.production_version.find(
    (r) => r.prodsource === source.prodsource,
  )!;
  v.prodvermaxlotsize = "100";
  x.routing_operation = x.routing_operation.filter(
    (r) => r.routing !== v.routing,
  );
  x.routing_operation.push({
    loc: "KS",
    routing: v.routing,
    opernum: "1",
    predecessor: "",
    operdescrc: "Прессование",
    res: "KS_PRESS",
    duration: "1",
    setupduration: "0",
  });
  x.capacity_model_notes = x.capacity_model_notes.map((r) =>
    r.res === "KS_PRESS" ? { ...r, equivalent_parallel_units: "1" } : r,
  );
  x.daily_calendar = x.daily_calendar.filter((r) => r.res !== "KS_PRESS");
  x.daily_calendar.push({
    res: "KS_PRESS",
    scenario: "TM_RESTART",
    date: "2027-01-01",
    available_hours: "8",
  });
  x.process_policy = x.process_policy.map((r) =>
    r.process === "PRESS"
      ? { ...r, start_hours: ".1", change_hours: ".25" }
      : r,
  );
  const order = {
    id: "V12",
    item: "FSF",
    qty: 2,
    requested: "2027-01-31",
    startFrom: "veneer",
    lines: [],
  } as unknown as Order;
  return { x, order };
}
test("V12: finite scheduler inserts in real gaps and refuses insertion that invalidates next setup", () => {
  const { x, order } = fixture();
  const base: Omit<SchedulingInput, "existing"> = {
    d: x,
    order,
    scenario: "TM_RESTART",
    mode: "network",
    plant: "KS",
    qty: 2,
    batch: "V12",
    earliest: "2027-01-01",
    forceProduction: true,
    reservations: [],
    downs: [],
    config: { ...defaults("TM_RESTART"), demoRevision: 9 },
    planning: { id: "P", family: "F", source: "KS_FSF_A" },
  };
  const prior = {
    id: "OLD",
    batch: "OLD",
    order: "OLD",
    pool: "KS_PRESS",
    res: "KS_PRESS",
    plant: "KS",
    item: "FSF",
    start: "2027-01-01T04:00",
    end: "2027-01-01T06:00",
    family: processRecipe(x, "KS_PRESS", "FSF").key,
    transitionHours: 0,
    qty: 2,
    setup: 0,
  } as Operation;
  const same = scheduleBatch({ ...base, existing: [prior] });
  assert.equal(same.operations[0].start, "2027-01-01T00:00");
  assert.deepEqual(checkSchedule([...same.operations, prior], []), []);
  const incompatible = { ...prior, family: "different", transitionHours: 0 };
  assert.throws(
    () => scheduleBatch({ ...base, existing: [incompatible] }),
    /Нет непрерывного окна/,
  );
});
test("V12: each daily norm uses concrete parallel lines, capacity factor, clipping and union of downtime", () => {
  const { x } = fixture(),
    cf = { ...defaults("TM_RESTART"), month: "2027-01", capacityFactor: 2 };
  assert.equal(concreteLineCount(x, "KS_PRESS", cf), 2);
  const downs = [
    {
      id: "D1",
      res: "KS_PRESS",
      start: "2027-01-01T02:00",
      end: "2027-01-01T04:00",
    },
    {
      id: "D2",
      res: "KS_PRESS#1",
      start: "2027-01-01T03:00",
      end: "2027-01-01T05:00",
    },
  ] as any;
  assert.equal(
    concreteLineNorm(x, "KS_PRESS#1", "2027-01-01", "TM_RESTART", cf, downs),
    5,
  );
  assert.equal(
    concreteLineNorm(x, "KS_PRESS#2", "2027-01-01", "TM_RESTART", cf, downs),
    6,
  );
  assert.equal(
    concreteLineNorm(
      x,
      "KS_PRESS#1",
      "2027-01-01",
      "TM_RESTART",
      cf,
      downs,
      Date.parse("2027-01-01T04:00Z"),
      Date.parse("2027-01-01T06:00Z"),
    ),
    1,
  );
  assert.equal(
    concreteLineNorm(x, "KS_PRESS#1", "2027-01-02", "TM_RESTART", cf),
    0,
  );
});

test("V12: shared SKU slice retains its BOM materials but excludes unrelated inputs", () => {
  const items = materialClosure(d, ["FLEX"]);
  assert.ok(items.has("FACE_REPAIR"));
  assert.ok(items.has("CORE_WIDE"));
  assert.ok(items.has("LOG"));
  assert.ok(!items.has("MEL"));
  const p = {
    rows: [],
    allocations: [],
    demand: [],
    materials: [
      { item: "FLEX" },
      { item: "FACE_REPAIR" },
      { item: "LOG" },
      { item: "MEL" },
    ],
    loads: [],
    margin: 0,
    revenue: 0,
  };
  const w = {
    plan: p,
    versions: [],
    orders: [],
    operations: [],
    campaigns: [],
  } as any;
  assert.deepEqual(
    itemSlice(w, ["FLEX"], d).plan!.materials.map((r) => r.item),
    ["FLEX", "FACE_REPAIR", "LOG"],
  );
});
test("V12: moisture is an explicit recipe attribute; full monthly calendar fund is conserved after day 24", () => {
  const changed = {
    ...d,
    technology_parameters: d.technology_parameters.map((r) =>
      r.item === "WET" ? { ...r, moisture_initial_pct: "70" } : r,
    ),
  };
  assert.notEqual(
    processRecipe(d, "KS_DRY", "WET").key,
    processRecipe(changed, "KS_DRY", "WET").key,
  );
  const cap = d.rescapacity.find(
    (r) =>
      r.res === "KS_PRESS" &&
      r.date.startsWith("2027-01") &&
      r.scenario === "TM_RESTART",
  )!;
  const calendar = d.daily_calendar.filter(
    (r) =>
      r.res === cap.res &&
      r.scenario === cap.scenario &&
      r.date.startsWith("2027-01"),
  );
  assert.ok(
    calendar.some((r) => r.date > "2027-01-24" && num(r.available_hours) > 0),
  );
  assert.ok(
    Math.abs(
      calendar.reduce((s, r) => s + num(r.available_hours), 0) -
        num(cap.netavailbucketcapacity),
    ) < 1e-6,
  );
});

test("V12: compatible transfer lots do not repeat the route base setup on each lot", () => {
  const { x, order } = fixture();
  const v = x.production_version.find((r) => r.prodsource === "KS_FSF_A")!;
  x.routing_operation.find((r) => r.routing === v.routing)!.setupduration = "1";
  const base: Omit<SchedulingInput, "existing" | "batch"> = {
    d: x,
    order,
    scenario: "TM_RESTART",
    mode: "network",
    plant: "KS",
    qty: 1,
    earliest: "2027-01-01",
    forceProduction: true,
    reservations: [],
    downs: [],
    config: { ...defaults("TM_RESTART"), demoRevision: 9 },
    planning: { id: "P", family: "F", source: "KS_FSF_A" },
  };
  const first = scheduleBatch({ ...base, batch: "FIRST", existing: [] });
  const next = scheduleBatch({
    ...base,
    batch: "NEXT",
    existing: first.operations,
  });
  assert.equal(first.operations[0].setup, 1.1);
  assert.equal(next.operations[0].setup, 0);
  assert.equal(next.operations[0].baseSetupHours, 1);
  assert.equal(
    Date.parse(next.operations[0].end + "Z") -
      Date.parse(next.operations[0].start + "Z"),
    3600000,
  );
});

test("V13: native resource maximum splits transfer lots and reserves same-recipe service", () => {
  const { x, order } = fixture();
  x.process_policy.find((r) => r.process === "PRESS")!.max_run_qty = "2";
  const v = x.production_version.find((r) => r.prodsource === "KS_FSF_A")!;
  v.qty_increment = ".1";
  v.prodverminlotsize = "0";
  v.prodvermaxlotsize = "100";
  x.routing_operation.find((r) => r.routing === v.routing)!.duration = ".1";
  const result = scheduleBatch({
    d: x,
    order,
    scenario: "TM_RESTART",
    mode: "network",
    plant: "KS",
    qty: 5,
    batch: "CAP",
    earliest: "2027-01-01",
    forceProduction: true,
    reservations: [],
    downs: [],
    existing: [],
    config: { ...defaults("TM_RESTART"), demoRevision: 9 },
    planning: { id: "CAP", family: "F", source: "KS_FSF_A" },
  });
  assert.deepEqual(
    result.operations.map((o) => o.qty),
    [2, 2, 1],
  );
  assert.deepEqual(
    result.operations.map((o) => o.setup),
    [0.1, 0.25, 0.25],
  );
  assert.deepEqual(checkSchedule(result.operations, []), []);
});
