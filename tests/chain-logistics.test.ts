import { test } from "node:test";
import assert from "node:assert/strict";
import "../src/vendor/inplan-graph.js";
import { order576Graph } from "./helpers/chain-576";
import { networkFlows } from "../src/model/network";
import type { Data, Plan } from "../src/model/types";
const G = (globalThis as any).InplanGraph;
const view = (model: any, all = false) => {
  const state = {
    ...G.stateFor("test"),
    all,
    expanded: new Set(),
    expandedEdges: new Set(),
    force: new Set(),
  };
  const physical = G.physicalRoutes(model);
  return G.layout(
    G.bundleParallel(
      G.project(physical, state, { classicStages: true }),
      state,
    ),
    { classicStages: true, businessOrder: true },
  );
};
test("576: movement endpoints override sourcing ownership; quantities/costs and input stay unchanged", () => {
  const model = order576Graph(),
    before = structuredClone(model);
  const resolved = G.physicalRoutes(model);
  assert.equal(resolved.edges.find((e: any) => e.key === "A").from, "W_KA");
  assert.equal(resolved.edges.find((e: any) => e.key === "A").to, "C011");
  assert.equal(resolved.edges.find((e: any) => e.key === "A").v, 3385);
  assert.equal(resolved.edges.find((e: any) => e.key === "A").cost, 2911100);
  assert.equal(
    resolved.edges
      .filter((e: any) => e.to === "W_KA")
      .reduce((q: number, e: any) => q + e.v, 0),
    3385,
  );
  assert.equal(
    resolved.edges
      .filter((e: any) => e.to === "W_KA")
      .reduce((q: number, e: any) => q + e.cost, 0),
    3046500,
  );
  for (const all of [false, true]) {
    const result = view(model, all);
    assert.ok(
      result.edges.some((e: any) => e.from === "W_KA" && e.to === "C011"),
    );
    assert.ok(
      !result.edges.some((e: any) => e.from === "UR" && e.to === "C011"),
    );
    for (const edge of result.edges) {
      assert.equal(edge.source.key, edge.from);
      assert.equal(edge.target.key, edge.to);
    }
  }
  assert.deepEqual(model, before);
});
test("Dispatch warehouse stays visible in collapsed and selected chains, not a production block", () => {
  const model = order576Graph();
  model.nodes.push(
    ...Array.from({ length: 12 }, (_, i) => ({
      key: "W_" + i,
      title: "A warehouse " + i,
      role: "Распределительный центр",
      logisticsRole: "warehouse",
      locations: ["W_" + i],
      classicLevel: 1,
    })),
  );
  for (const all of [false, true]) {
    const result = view(model, all);
    assert.equal(result.mapping.get("W_KA"), "W_KA");
    assert.equal(result.nodes.find((n: any) => n.key === "W_KA").level, 1);
  }
  const resolved = G.physicalRoutes(model),
    state = { ...G.stateFor("selected"), chainOnly: true, selected: "A" };
  const chain = G.project(resolved, state, { classicStages: true });
  assert.ok(chain.nodes.some((n: any) => n.key === "W_KA"));
  assert.ok(!chain.edges.some((e: any) => e.from === "UR" && e.to === "C011"));
});
test("Direct delivery, DC opening stock and multi-DC paths retain their actual endpoints", () => {
  const base = order576Graph();
  const cases = [
    ["UR", "C011"],
    ["W_KA", "C011"],
    ["UR", "W_KA", "W_OTHER", "C011"],
  ];
  for (const path of cases) {
    const nodes = [
      ...base.nodes,
      {
        ...base.nodes[1],
        key: "W_OTHER",
        locations: ["W_OTHER"],
        title: "Other DC",
      },
    ];
    const edges = path.slice(0, -1).map((from, i) => ({
      key: String(i),
      from: "UR",
      to: path[i + 1],
      v: 25,
      unit: "т",
      physicalLeg: {
        from,
        to: path[i + 1],
        kind: i === path.length - 2 ? "customer-shipment" : "transfer",
      },
    }));
    const result = view({ nodes, edges });
    assert.deepEqual(
      result.edges.map((e: any) => [e.from, e.to]),
      path.slice(0, -1).map((from, i) => [from, path[i + 1]]),
    );
    assert.equal(
      result.edges
        .filter((e: any) => e.physicalLeg.kind === "customer-shipment")
        .reduce((n: number, e: any) => n + e.v, 0),
      25,
    );
  }
});
test("Unknown/ambiguous locations warn instead of falling back to the production owner; legacy edges do not change", () => {
  const model = order576Graph();
  model.edges[0].physicalLeg.from = "MISSING";
  const result = G.physicalRoutes(model);
  assert.ok(result.routeIssues.length > 0);
  assert.ok(!result.edges.some((e: any) => e.to === "C011"));
  assert.ok(!result.edges.some((e: any) => e.from === "UR" && e.to === "C011"));
  const ambiguous = order576Graph();
  ambiguous.nodes[0].locations.push("W_KA");
  assert.ok(G.physicalRoutes(ambiguous).routeIssues.length > 0);
  const legacy = {
    nodes: [{ key: "p" }, { key: "s" }],
    edges: [{ key: "bom", from: "p", to: "s", v: 20 }],
  };
  assert.equal(G.physicalRoutes(legacy), legacy);
});
test("Physical parallel bundles do not mix materials, units or modes, and reconcile original costs", () => {
  const base = order576Graph(),
    state = G.stateFor("parallel");
  const edges = Array.from({ length: 9 }, (_, i) => ({
    ...base.edges[0],
    key: "a" + i,
    v: 1,
    cost: 10,
    from: "W_KA",
    to: "C011",
  }));
  const more = [
    { ...edges[0], key: "m3", unit: "м³", v: 70 },
    { ...edges[0], key: "rail", tm: "RAIL" },
    {
      ...edges[0],
      key: "other",
      physicalLeg: { ...edges[0].physicalLeg, item: "FK" },
    },
  ];
  const result = G.bundleParallel(
    G.project({ nodes: base.nodes, edges: [...edges, ...more] }, state, {
      classicStages: true,
    }),
    state,
  );
  assert.equal(
    result.edges
      .filter((e: any) => e.unit === "т")
      .reduce((n: number, e: any) => n + e.v, 0),
    11,
  );
  assert.equal(
    result.edges
      .filter((e: any) => e.unit === "м³")
      .reduce((n: number, e: any) => n + e.v, 0),
    70,
  );
  assert.equal(
    result.edges.reduce((n: number, e: any) => n + e.cost, 0),
    120,
  );
  for (const e of result.edges)
    assert.ok(
      e.originals.every(
        (o: any) =>
          o.unit === e.unit &&
          o.tm === e.tm &&
          o.physicalLeg.item === e.physicalLeg.item,
      ),
    );
});
test("Monthly allocation projection preserves a mixed direct/DC portfolio and replenishment without double counting", () => {
  const d = {
    item: [{ item: "FSF", baseuom: "T", itemgroup: "PLY" }],
    loc: [
      { loc: "UR", locdescr: "UR", loc_type: "PLANT" },
      { loc: "W_KA", locdescr: "W_KA", loc_type: "3PL" },
      { loc: "C011", locdescr: "C011", loc_type: "CUSTOMER" },
    ],
  } as Data;
  const p = {
    allocations: [
      {
        plant: "UR",
        item: "FSF",
        qty: 3385,
        month: "2027-01",
        customer: "C011",
        path: ["UR_FG", "W_KA", "C011"],
      },
      {
        plant: "UR",
        item: "FSF",
        qty: 50,
        month: "2027-01",
        customer: "C011",
        path: ["UR_FG", "C011"],
      },
    ],
    replenishments: [
      {
        month: "2027-01",
        plant: "UR",
        item: "FSF",
        from: "UR_FG",
        to: "W_KA",
        qty: 10,
      },
    ],
    rows: [],
    materials: [],
  } as unknown as Plan;
  const graph = networkFlows(d, p, {
    month: "2027-01",
    plant: "UR",
    group: "ALL",
    analyticsUnit: "T",
  });
  assert.equal(graph.total, 3435);
  assert.equal(
    graph.edges.find((e) => e.from === "W_KA" && e.to === "C011")!.qty,
    3385,
  );
  assert.equal(
    graph.edges.find((e) => e.from === "UR" && e.to === "C011")!.qty,
    50,
  );
  assert.equal(
    graph.edges.find((e) => e.from === "UR" && e.to === "W_KA")!.qty,
    3395,
  );
});

test("Nested production branches keep the dispatch warehouse explicit; legacy BOM is untouched", () => {
  const model = order576Graph();
  const nodes = [
    ...model.nodes,
    ...Array.from({ length: 30 }, (_, i) => ({
      key: "part" + i,
      title: "Part " + i,
      role: "Полуфабрикаты",
      classicLevel: 3,
    })),
  ];
  const edges = [
    ...model.edges,
    ...Array.from({ length: 30 }, (_, i) => ({
      key: "bom" + i,
      from: "UR",
      to: "part" + i,
      v: 1,
    })),
  ];
  const state = {
    ...G.stateFor("bom"),
    bomCollapsed: true,
    expanded: new Set(),
    force: new Set(),
    expandedEdges: new Set(),
  };
  const result = G.projectBom({ nodes, edges }, state, {});
  assert.equal(result.mapping.get("W_KA"), "W_KA");
  assert.ok(
    result.edges.some((e: any) => e.from === "W_KA" && e.to === "C011"),
  );
  assert.ok(!result.edges.some((e: any) => e.from === "UR" && e.to === "C011"));
  const legacy = {
    nodes: [
      { key: "parent", title: "P" },
      { key: "child", title: "C" },
    ],
    edges: [{ key: "recipe", from: "parent", to: "child", v: 9 }],
  };
  const before = structuredClone(legacy);
  const bom = G.projectBom(legacy, { ...state, expanded: new Set() }, {});
  assert.deepEqual(
    bom.edges.map((e: any) => [e.from, e.to, e.v]),
    [["parent", "BOM_CHILD:parent:0", 9]],
  );
  assert.deepEqual(legacy, before);
});
