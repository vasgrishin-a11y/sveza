import { sum, type Data, type Workspace } from "./types";
export interface ProductionOrder {
  id: string;
  month: string;
  plant: string;
  item: string;
  unit: string;
  qty: number;
  startOperation: string;
  createdAt: string;
  status: "PLANNED" | "STALE";
  operations: { operationId: string; qty: number }[];
  requirements: { operationId: string; qty: number }[];
  materials: {
    flowId: string;
    item: string;
    loc: string;
    qty: number;
    unit: string;
    source: string;
    available: string;
    needed: string;
  }[];
  linkedOrders: string[];
  signature: string;
}
export function productionSignature(w: Workspace, ids: string[]) {
  return JSON.stringify([
    ids.map((id) => {
      const o = w.operations.find((o) => o.id === id);
      return o
        ? [
            o.id,
            o.item,
            o.plant,
            o.qty,
            o.start,
            o.end,
            o.res,
            o.predecessor,
            o.dependencies,
          ]
        : id;
    }),
    (w.supplyFlows || [])
      .filter((f) => ids.includes(f.to) || ids.includes(f.from))
      .map((f) => [
        f.id,
        f.item,
        f.qty,
        f.loc,
        f.source,
        f.from,
        f.to,
        f.available,
        f.needed,
      ]),
  ]);
}
/** Release execution documents against an existing quantitative plan. This never
 * creates a second demand or a second copy of the production. A downstream
 * release references already released upstream execution rather than claiming
 * its raw materials and resource hours again. */
export function createProductionOrder(
  d: Data,
  input: Workspace,
  operationId: string,
  qty: number,
): Workspace {
  if (input.planningIssues?.length)
    throw new Error(
      "Устраните конфликты расписания перед созданием производственного заказа",
    );
  const root = input.operations.find((o) => o.id === operationId);
  if (!root) throw new Error("Операция не найдена");
  if (!Number.isFinite(qty) || qty <= 0)
    throw new Error("Укажите положительный объём");
  const existing = (input.productionOrders || []).filter(
    (p) => p.status === "PLANNED",
  );
  const released = (id: string) =>
    sum(existing, (p) =>
      sum(
        p.operations.filter((o) => o.operationId === id),
        (o) => o.qty,
      ),
    );
  if (qty > root.qty - released(root.id) + 0.001)
    throw new Error("Этот объём операции уже включён в производственный заказ");
  const byId = new Map(input.operations.map((o) => [o.id, o]));
  const needs = new Map<string, number>();
  function walk(id: string, amount: number, stack: Set<string>) {
    if (stack.has(id)) throw new Error("Цикл предшествования в маршруте");
    const o = byId.get(id);
    if (!o) return;
    needs.set(id, (needs.get(id) || 0) + amount);
    const ratio = amount / o.qty,
      next = new Set([...stack, id]);
    const incoming = (input.supplyFlows || []).filter(
      (f) => f.to === id && f.source === "production",
    );
    const from = new Set<string>();
    for (const f of incoming) {
      walk(f.from, f.qty * ratio, next);
      from.add(f.from);
    }
    for (const predecessor of new Set([
      o.predecessor,
      ...(o.dependencies || []),
    ])) {
      if (!predecessor || from.has(predecessor)) continue;
      const prev = byId.get(predecessor);
      if (prev) walk(predecessor, (amount * prev.qty) / o.qty, next);
    }
  }
  walk(root.id, qty, new Set());
  const requirements = [...needs].map(([operationId, qty]) => ({
    operationId,
    qty,
  }));
  for (const r of requirements) {
    const o = byId.get(r.operationId)!;
    if (r.qty > o.qty + 0.02)
      throw new Error("Потребность превышает связанный выпуск " + o.id);
  }
  const operations = requirements
    .map((r) => ({
      ...r,
      qty: Math.max(
        0,
        Math.min(r.qty, byId.get(r.operationId)!.qty - released(r.operationId)),
      ),
    }))
    .filter((r) => r.qty > 0.0001);
  const linkedOrders = existing
    .filter((p) =>
      p.operations.some((a) =>
        requirements.some((r) => r.operationId === a.operationId),
      ),
    )
    .map((p) => p.id);
  const materials = operations.flatMap((r) => {
    const o = byId.get(r.operationId)!;
    return (input.supplyFlows || [])
      .filter((f) => f.to === o.id && f.source !== "production")
      .map((f) => ({
        flowId: f.id,
        item: f.item,
        loc: f.loc,
        qty: (f.qty * r.qty) / o.qty,
        unit: f.unit,
        source: f.source,
        available: f.available,
        needed: f.needed,
      }));
  });
  const w = structuredClone(input);
  const order: ProductionOrder = {
    id:
      "ПЗ-" +
      root.start.slice(5, 10).replace("-", "") +
      "-" +
      String((w.productionOrders?.length || 0) + 1).padStart(4, "0"),
    month: root.start.slice(0, 7),
    plant: root.plant,
    item: root.item,
    unit: d.item.find((i) => i.item === root.item)?.baseuom || "",
    qty,
    startOperation: root.id,
    createdAt: new Date().toISOString(),
    status: "PLANNED",
    operations,
    requirements,
    materials,
    linkedOrders,
    signature: productionSignature(
      input,
      requirements.map((r) => r.operationId),
    ),
  };
  w.productionOrders = [...(w.productionOrders || []), order];
  w.revision++;
  w.journal.push({
    date: order.createdAt,
    action: "Производственный заказ",
    detail: `${order.id}: ${root.plant} / ${root.item}, ${qty} ${order.unit}; существующая программа, без повторного выпуска`,
  });
  return w;
}
