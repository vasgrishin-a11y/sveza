import { budgetPlan } from "../model/business-plan";
import "../vendor/inplan-graph.js";
import "../vendor/inplan-graph.css";
import type { Context } from "./context";
import { networkFlows, networkBudget } from "../model/network";
import { inPeriod, lastPeriod } from "../model/selection";
import { sum } from "../model/types";
import { fmt, esc } from "./helpers";
export function chainPanel() {
  return `<div class="chain-heading"><div><span class="eyebrow">СКВОЗНОЙ МАТЕРИАЛЬНЫЙ ПОТОК</span><h3>Цепочка пополнения заказа</h3></div><span class="badge blue">Эшелоны цепочки</span></div><p class="panel-note">Нажмите объект или связь: выделится связанная цепочка. Масштаб, перемещение, раскрытие групп и поиск — внутри схемы.</p><div id="sveza-chain"></div>`;
}
export function mountChain(c: Context, onNode: (id: string) => void) {
  const host = document.getElementById("sveza-chain");
  if (!host) return;
  const g = networkFlows(c.d, c.w.plan!, c.ui);
  const bp = budgetPlan(c.d)!;
  const budget = networkFlows(c.d, networkBudget(c.d, bp, c.ui), c.ui);
  const variance = (value: number, base: number, unit = u) =>
    `${value >= base ? "↑ +" : "↓ "}${fmt(value - base, 1)} ${unit}${base ? " · " + fmt((value / base - 1) * 100, 1) + "%" : ""} к БП`;
  const u = g.unit === "T" ? "т" : "м³";
  const nodes = g.nodes.map((n) => {
    const balances = c.w.plan!.materials.filter(
      (r) =>
        r.loc === n.id &&
        r.month === lastPeriod(c.ui) &&
        r.unit === g.unit &&
        (c.ui.group === "ALL" ||
          c.d.item.find((i) => i.item === r.item)?.itemgroup === c.ui.group),
    );
    const stock = n.type === "3PL" ? sum(balances, (r) => r.closing) : n.stock;
    const target = budget.nodes.find((b) => b.id === n.id);
    const value = n.type === "PLANT" ? n.production : n.incoming,
      base =
        n.type === "PLANT" ? target?.production || 0 : target?.incoming || 0;
    return {
      variance: variance(value, base),
      varianceTone: value >= base ? "positive" : "warning",
      key: n.id,
      locations: n.type === "PLANT" ? [n.id, n.id + "_FG"] : [n.id],
      logisticsRole:
        n.type === "3PL"
          ? "warehouse"
          : n.type === "PLANT"
            ? "plant"
            : "customer",
      title: n.name,
      role:
        n.type === "PLANT"
          ? "Производство"
          : n.type === "3PL"
            ? "Распределительный центр"
            : "Покупатель",
      classicLevel: n.type === "PLANT" ? 2 : n.type === "3PL" ? 1 : 0,
      sub:
        n.type === "PLANT"
          ? `Выпуск ${fmt(n.production)} ${u}`
          : `Поток ${fmt(n.incoming)} ${u}`,
      extra: `Запас ${fmt(stock)} ${u}`,
      metric: `${n.type === "PLANT" ? "Выпуск" : "Поток"} ${fmt(n.type === "PLANT" ? n.production : n.incoming)} ${u} · запас ${fmt(stock)} ${u}`,
      cost: sum(
        c.w.plan!.allocations.filter(
          (a) =>
            inPeriod(a.month, c.ui) &&
            a.path.some((id) => id === n.id || id === n.id + "_FG"),
        ),
        (a) => a.cost,
      ),
      stage:
        n.type === "PLANT" ? "finished" : n.type === "3PL" ? "stock" : "client",
      v: n.type === "PLANT" ? n.production : n.incoming,
      unit: u,
      color:
        n.type === "PLANT"
          ? "#24a58c"
          : n.type === "3PL"
            ? "#4769ff"
            : "#9360cc",
      details: [
        `БП ${fmt(base, 1)} ${u} · ${n.type === "PLANT" ? "фиксированный выпуск" : "расчётная детализация исходного спроса"}`,
        variance(value, base),
        `Вход ${fmt(n.incoming)} ${u}`,
        `Выход ${fmt(n.outgoing)} ${u}`,
        `Конечный запас ${fmt(stock)} ${u}`,
      ],
    };
  });
  const edges = g.edges.map((e, i) => ({
    key: "route-" + i,
    from: e.from,
    to: e.to,
    v: e.qty,
    unit: u,
    physicalLeg: {
      from: e.from,
      to: e.to,
      kind:
        g.nodes.find((n) => n.id === e.to)?.type === "CUSTOMER"
          ? "customer-shipment"
          : "transfer",
    },
    tm:
      g.nodes.find((n) => n.id === e.to)?.type === "CUSTOMER"
        ? "Отгрузка клиенту"
        : "Перемещение",
    label: `${fmt(e.qty)} ${u}`,
    details: Object.entries(e.products).map(
      ([item, qty]) =>
        `${c.d.item.find((i) => i.item === item)?.proddescr || item}: ${fmt(qty, 1)} ${u}`,
    ),
    cost: sum(
      g.routes.flatMap((r) => r.allocations),
      (a) => {
        const ix = a.path.findIndex(
          (id, j) =>
            j < a.path.length - 1 &&
            (id === e.from || id === e.from + "_FG") &&
            a.path[j + 1] === e.to,
        );
        if (ix < 0) return 0;
        const lane = c.d.tlane_prod.find(
          (l) =>
            l.from_loc === a.path[ix] &&
            l.to_loc === a.path[ix + 1] &&
            l.item === a.item,
        );
        return (
          a.qty *
          Number(
            c.d.transport_cost_input.find((t) => t.lane === lane?.lane)
              ?.cost_rub_uom || 0,
          )
        );
      },
    ),
  }));
  // Real incoming material receipts are grouped by plant and physical unit, never summed across unlike units.
  const pools = new Map<string, { plant: string; unit: string; qty: number }>();
  for (const r of c.w.plan!.materials.filter(
    (r) =>
      inPeriod(r.month, c.ui) &&
      r.receipts > 0 &&
      !r.loc.startsWith("W_") &&
      c.d.item.find((i) => i.item === r.item)?.itemtype !== "FG",
  )) {
    const plant = r.loc.split("_")[0];
    if (!nodes.some((n) => n.key === plant)) continue;
    const key = plant + "|" + r.unit;
    const pool = pools.get(key) || { plant, unit: r.unit, qty: 0 };
    pool.qty += r.receipts;
    pools.set(key, pool);
  }
  for (const [key, p] of pools) {
    nodes.push({
      key: "supply-" + key,
      locations: ["supply-" + key],
      logisticsRole: "supplier",
      title: "Снабжение · " + p.plant,
      role: "Входящие материалы · " + p.unit,
      classicLevel: 3,
      sub: `Поступило ${fmt(p.qty)} ${p.unit}`,
      extra: "Плановый поток модели",
      variance: variance(
        p.qty,
        sum(
          bp.materials.filter(
            (r) =>
              inPeriod(r.month, c.ui) &&
              r.loc.startsWith(p.plant + "_") &&
              r.unit === p.unit,
          ),
          (r) => r.receipts,
        ),
        p.unit,
      ),
      varianceTone: "",
      metric: `Поступило ${fmt(p.qty)} ${p.unit}`,
      cost: 0,
      stage: "supplier",
      v: p.qty,
      unit: p.unit,
      color: "#bf8a32",
      details: ["Поставки сырья и материалов по складскому балансу"],
    });
    edges.push({
      key: "receipt-" + key,
      from: "supply-" + key,
      to: p.plant,
      v: p.qty,
      unit: p.unit,
      physicalLeg: { from: "supply-" + key, to: p.plant, kind: "transfer" },
      tm: "Поставка",
      label: `${fmt(p.qty)} ${p.unit}`,
      details: c.w
        .plan!.materials.filter(
          (r) =>
            inPeriod(r.month, c.ui) &&
            r.loc.startsWith(p.plant + "_") &&
            r.unit === p.unit &&
            r.receipts > 0,
        )
        .map(
          (r) =>
            `${c.d.item.find((i) => i.item === r.item)?.proddescr || r.item}: ${fmt(r.receipts, 1)} ${r.unit}`,
        ),
      cost: 0,
    });
  }
  (globalThis as any).InplanGraph.mount(
    host,
    { nodes, edges },
    {
      stateKey:
        "sveza|" +
        c.ui.months?.join(",") +
        "|" +
        c.ui.plant +
        "|" +
        c.ui.group +
        "|" +
        g.unit,
      unit: u,
      classicStages: true,
      businessOrder: true,
      columnTitles: [
        "Покупатели",
        "Распределительные центры",
        "Комбинаты и склады ГП",
        "Снабжение",
      ],
      badgeOnly: true,
      onAction: (n: any) => {
        if (!n.key.startsWith("supply-")) onNode(n.key);
      },
      describe: (n: any) => ({ ...n, details: n.details || [] }),
    },
  );
}
