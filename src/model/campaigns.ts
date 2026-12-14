import { checkSetupTransitions } from "./technology";
import { concreteLineWindow } from "./line-calendar";
import { productionSignature } from "./production-orders";
import { orderOTIF, transitDays } from "./order-service";
import { campaignEconomics } from "./economics";
import {
  ensureProgram,
  takeAssignments,
  deriveStages,
  programFingerprint,
  checkProgram,
} from "./campaign-planning";
import { monthlySchedulingData } from "./business-data";
import { readableReason } from "./diagnostics";
import { scheduleBatch, checkSchedule } from "./scheduler";
import { deliveryPath, quotaKey, quotaGroup, quotas } from "./orders";
import {
  addDays,
  round,
  sum,
  num,
  type Data,
  type Workspace,
  type Order,
  type Campaign,
  type Operation,
  type Plan,
} from "./types";
const H = 3600000;
/** All seeded commitments are drawn from the already covered forecast. No
 * additional demand, stock or production is created by the seed process. */
export function seedPortfolio(d: Data, w: Workspace) {
  if (!w.plan) throw new Error("Нет месячного плана для формирования портфеля");
  const p = w.plan;
  let sequence = 0;
  w.orders = [];
  w.reservations = [];
  for (const row of p.rows.filter((r) => r.shipments > 0.5)) {
    const share =
      row.month === "2027-01"
        ? 0.3
        : row.month === "2027-02"
          ? 0.15
          : row.month === "2027-03"
            ? 0.05
            : 0;
    if (!share) continue;
    const demand = p.demand.filter(
      (r) => r.month === row.month && r.item === row.item,
    );
    const requested = sum(demand, (r) => r.requested),
      covered = sum(demand, (r) => r.covered);
    const site = sum(
      p.allocations.filter(
        (a) =>
          a.month === row.month && a.item === row.item && a.plant === row.plant,
      ),
      (a) => a.qty,
    );
    const target = round(requested * share * (covered ? site / covered : 0));
    const aa = p.allocations.filter(
      (a) =>
        a.month === row.month &&
        a.plant === row.plant &&
        a.item === row.item &&
        a.qty > 0,
    );
    const grouped = new Map<
      string,
      { customer: string; segment: string; qty: number; path: string[] }
    >();
    for (const a of aa) {
      const k = a.customer + "|" + a.segment;
      const z = grouped.get(k) || {
        customer: a.customer,
        segment: a.segment,
        qty: 0,
        path: a.path,
      };
      z.qty += a.qty;
      grouped.set(k, z);
    }
    const alloc = [...grouped.values()],
      total = sum(alloc, (a) => a.qty);
    if (!total) continue;
    let left = target;
    alloc.forEach((a, i) => {
      const qty =
        i === alloc.length - 1
          ? left
          : Math.min(left, round((target * a.qty) / total));
      left = round(left - qty);
      if (qty < 0.01) return;
      const id = `ЗК-${row.month.slice(5)}-${String(++sequence).padStart(4, "0")}`,
        day = 12 + (sequence % 16),
        due = `${row.month}-${String(day).padStart(2, "0")}`;
      const q = quotas(d, w).find(
        (q) =>
          q.month === row.month &&
          q.plant === row.plant &&
          q.group === quotaGroup(d, row.item) &&
          [a.segment, "OTHER"].includes(q.segment),
      );
      w.orders.push({
        id,
        customer: a.customer,
        segment: a.segment,
        item: row.item,
        qty,
        requested: due,
        split: true,
        multiplant: true,
        status: "CONFIRMED",
        lines: [
          {
            id: id + "-1",
            plant: row.plant,
            qty,
            baselineShip: due,
            promised: due,
            forecast: "",
            ready: "",
            source: "PRODUCTION",
            batch: "CP-" + id,
            quotaKey:
              q?.key ||
              quotaKey(
                "INITIAL",
                row.month,
                row.plant,
                quotaGroup(d, row.item),
                a.segment,
              ),
            path: a.path,
            shipped: 0,
            cause: "Ожидает детального размещения",
          },
        ],
        revision: 0,
        originalPromise: due,
        forecastConsumption: true,
        startFrom: "veneer",
      });
    });
  }
  // Include incoming requests independently from committed production; small enough
  // for live ATP checks, not a hidden extra load until confirmed by the user.
  const templates = d.salesord_p.slice(0, 8);
  templates.forEach((r, i) =>
    w.orders.push({
      id: "ЗАЯВКА-" + (i + 1),
      customer:
        d.salesord_h.find((h) => h.order_id === r.order_id)?.sold_to || "C011",
      segment: "DIST",
      item: r.item,
      qty: num(r.qty) / 5,
      requested: "2027-01-" + (20 + i),
      split: true,
      multiplant: true,
      status: "REQUEST",
      lines: [],
      revision: 0,
      forecastConsumption: true,
      startFrom: "veneer",
    }),
  );
}
/** Finite-capacity route scheduling. Each full FG lot is committed atomically;
 * failures remain explicitly unplaced. Forecast campaigns occupy the same
 * resource/stock ledgers as customer campaigns. */
export function buildCampaigns(
  d: Data,
  input: Workspace,
  month: string,
): Workspace {
  const next = buildMonth(monthlySchedulingData(d, input, month), input, month);
  const batches = new Set(
    input.orders
      .filter(
        (o) =>
          o.confirmation &&
          (o.status === "CONFIRMED" || o.status === "SHIPPED"),
      )
      .flatMap((o) =>
        o.lines
          .filter((l) => !l.promised.startsWith(month))
          .map((l) => l.batch),
      ),
  );
  if (input.approvedCampaignCalendar) {
    for (const c of input.campaigns || [])
      if (c.month !== month) batches.add(c.id);
    for (const op of input.operations) if (op.fixed) batches.add(op.batch);
  }
  if (input.approvedCampaignCalendar)
    next.campaignDispatch = [
      ...(next.campaignDispatch || []),
      ...(input.campaignDispatch || []).filter((r) => r.month !== month),
    ];
  next.reconciliation = [
    ...(next.reconciliation || []),
    ...(input.approvedCampaignCalendar
      ? (input.reconciliation || []).filter((r) => r.month !== month)
      : []),
  ];
  for (const op of input.operations.filter((op) => batches.has(op.batch)))
    if (!next.operations.some((x) => x.id === op.id))
      next.operations.push(structuredClone(op));
  for (const r of input.reservations.filter((r) => batches.has(r.line)))
    if (!next.reservations.some((x) => x.id === r.id))
      next.reservations.push(structuredClone(r));
  for (const lot of (input.campaigns || []).filter((c) => batches.has(c.id)))
    if (!next.campaigns!.some((x) => x.id === lot.id))
      next.campaigns!.push(structuredClone(lot));
  next.supplyFlows ||= [];
  for (const row of input.supplyFlows || [])
    if (
      batches.has(row.batch) &&
      !next.supplyFlows.some((x) => x.id === row.id)
    )
      next.supplyFlows.push(structuredClone(row));
  next.productionOutputs ||= [];
  for (const row of input.productionOutputs || [])
    if (
      batches.has(row.batch) &&
      !next.productionOutputs.some((x) => x.id === row.id)
    )
      next.productionOutputs.push(structuredClone(row));
  return next;
}
function buildMonth(d: Data, input: Workspace, month: string): Workspace {
  const w = structuredClone(input),
    p = w.plan!;
  const monthEnd = addDays(
    month === "2027-12"
      ? "2028-01-01"
      : `2027-${String(Number(month.slice(5)) + 1).padStart(2, "0")}-01`,
    -1,
  );
  // Accepted AATP operations are calendar commitments, not a provisional monthly forecast.
  const anchoredOrders = w.orders.filter(
    (o) =>
      o.confirmation && (o.status === "CONFIRMED" || o.status === "SHIPPED"),
  );
  const anchorLines = anchoredOrders.flatMap((o) =>
    o.lines.filter((l) => l.promised.startsWith(month)).map((l) => ({ o, l })),
  );
  const anchoredIds = new Set(anchorLines.map(({ l }) => l.id));
  // Keep every accepted batch in the finite-capacity ledger, including spillover
  // from another promise month, before scheduling new work around it.
  const anchoredBatches = new Set(
    anchoredOrders.flatMap((o) => o.lines.map((l) => l.batch)),
  );
  if (input.approvedCampaignCalendar) {
    for (const c of input.campaigns || [])
      if (c.month !== month) anchoredBatches.add(c.id);
    for (const op of input.operations)
      if (op.fixed) anchoredBatches.add(op.batch);
  }
  const acceptedOperations = input.operations.filter((op) =>
    anchoredBatches.has(op.batch),
  );
  const acceptedReservations = input.reservations.filter((r) =>
    anchoredBatches.has(r.line),
  );
  // A fresh monthly opening snapshot replaces previous detailed ledgers. Annual
  // balances stay in IBP. Missing daily output is explicit, not rolled forward.
  w.operations = structuredClone(acceptedOperations);
  w.planningIssues = [];
  delete w.planningImpact;
  w.reservations = structuredClone(acceptedReservations);
  w.campaigns = [];
  w.reconciliation = [];
  const monthOrders = w.orders.filter(
    (o) =>
      o.status === "CONFIRMED" &&
      o.lines.some((l) => l.promised.startsWith(month)),
  );
  for (const o of w.orders.filter((o) => o.status === "CONFIRMED"))
    for (const l of o.lines) {
      if (!l.promised.startsWith(month) || anchoredIds.has(l.id)) continue;
      l.forecast = "";
      l.delivery = "";
      l.feasible = true;
      l.ready = "";
      l.cause = l.promised.startsWith(month)
        ? ""
        : "Детальное расписание месяца ещё не рассчитано";
    }
  // Stock-backed commitments reserve physical FG as well; recalculation cannot
  // erase their ATP ledger just because they do not need a production campaign.
  for (const order of monthOrders)
    for (const line of order.lines.filter(
      (l) =>
        l.source === "STOCK" &&
        l.promised.startsWith(month) &&
        !anchoredIds.has(l.id),
    )) {
      const loc = line.sourceLoc || line.plant + "_FG";
      const stock =
        sum(
          d.inventory_sp.filter(
            (r) =>
              r.item === order.item &&
              r.loc === loc &&
              r.available_status === "AVAILABLE",
          ),
          (r) => num(r.qty),
        ) +
        sum(
          d.firmed_material_receipts.filter(
            (r) =>
              r.scenario === w.scenario &&
              r.loc === loc &&
              r.item === order.item &&
              r.date <= month + "-01",
          ),
          (r) => num(r.qty),
        );
      const used = sum(
        w.reservations.filter(
          (r) => r.source === "STOCK" && r.loc === loc && r.item === order.item,
        ),
        (r) => r.qty,
      );
      if (used + line.qty > stock + 0.001) {
        line.cause = "Подтверждённый запас недоступен после пересчёта";
        continue;
      }
      w.reservations.push({
        id: line.id + "-FG",
        order: order.id,
        line: line.batch,
        loc,
        item: order.item,
        qty: line.qty,
        source: "STOCK",
        date: month + "-01",
      });
      line.ready = month + "-01";
      line.forecast = [
        month + "-01",
        addDays(order.requested, -transitDays(d, line.path, order.item)),
      ]
        .sort()
        .at(-1)!;
      line.cause = "";
    }
  const program = ensureProgram(d, w, month);
  const validation = checkProgram(w, program);
  if (validation.length) throw new Error(validation.join("; "));
  if (input.approvedCampaignCalendar)
    w.campaigns!.push(
      ...structuredClone(
        (input.campaigns || []).filter(
          (c) => c.month === month && anchoredBatches.has(c.id),
        ),
      ),
    );
  for (const { o, l } of anchorLines) {
    if (w.campaigns!.some((c) => c.id === l.batch)) continue;
    const qty = l.productionQty ?? (l.source === "STOCK" ? 0 : l.qty);
    if (qty <= 0.009) continue;
    const group = program.campaigns.find((g) =>
      g.assignments.some((a) => a.lineId === l.id),
    );
    w.campaigns!.push({
      id: l.batch,
      planningId: group?.id,
      month,
      plant: l.plant,
      item: o.item,
      qty,
      scheduled: qty,
      orderId: o.id,
      kind: "order",
      ready: l.ready,
      reason: "",
      assignments: [
        {
          kind: "order",
          orderId: o.id,
          lineId: l.id,
          qty,
          needId: "ПВ-" + l.id,
          due: l.promised,
        },
      ],
    });
    for (const op of w.operations.filter((op) => op.batch === l.batch))
      op.planningId = group?.id;
  }
  const unassigned = new Map<string, number>();
  for (const { o, l } of input.approvedCampaignCalendar ? [] : anchorLines) {
    const k = l.plant + "|" + o.item;
    unassigned.set(
      k,
      (unassigned.get(k) || 0) +
        (l.productionQty ?? (l.source === "STOCK" ? 0 : l.qty)),
    );
  }
  if (input.approvedCampaignCalendar)
    for (const lot of w.campaigns!.filter((c) => c.month === month)) {
      const k = lot.plant + "|" + lot.item;
      unassigned.set(k, (unassigned.get(k) || 0) + lot.scheduled);
    }
  for (const g of program.campaigns)
    for (const a of g.assignments.filter((a) => anchoredIds.has(a.lineId))) {
      const k = g.plant + "|" + g.item;
      unassigned.set(k, Math.max(0, (unassigned.get(k) || 0) - a.qty));
    }
  if (input.approvedCampaignCalendar)
    for (const g of program.campaigns) {
      const held = new Map<string, number>();
      for (const lot of w.campaigns!.filter((c) => c.planningId === g.id))
        for (const a of lot.assignments || [])
          if (a.kind === "forecast")
            held.set(a.needId, (held.get(a.needId) || 0) + a.qty);
      for (const a of g.assignments.filter((a) => a.kind === "forecast")) {
        const matched = Math.min(a.qty, held.get(a.needId) || 0),
          k = g.plant + "|" + g.item;
        held.set(a.needId, (held.get(a.needId) || 0) - matched);
        unassigned.set(k, Math.max(0, (unassigned.get(k) || 0) - matched));
      }
    }
  const monthOperations: Operation[] = [...w.operations];
  w.supplyFlows =
    input.supplyFlows?.filter((f) => anchoredBatches.has(f.batch)) || [];
  w.productionOutputs =
    input.productionOutputs?.filter((f) => anchoredBatches.has(f.batch)) || [];
  let sequence = 0;
  for (const group of [...program.campaigns].sort((a, b) =>
    w.config.demoRevision
      ? Number(!a.assignments.some((x) => x.kind === "order")) -
          Number(!b.assignments.some((x) => x.kind === "order")) ||
        a.sequence - b.sequence
      : a.sequence - b.sequence,
  )) {
    const key = group.plant + "|" + group.item;
    const held = new Map<string, number>();
    if (input.approvedCampaignCalendar)
      for (const c of w.campaigns!.filter((c) => c.planningId === group.id))
        for (const a of c.assignments || [])
          held.set(a.needId, (held.get(a.needId) || 0) + a.qty);
    const remainingAssignments = group.assignments
      .map((a) => {
        if (!input.approvedCampaignCalendar) return a;
        const skip = Math.min(a.qty, held.get(a.needId) || 0);
        held.set(a.needId, (held.get(a.needId) || 0) - skip);
        return { ...a, qty: a.qty - skip };
      })
      .filter((a) => !anchoredIds.has(a.lineId))
      .map((a) => {
        if (a.kind !== "forecast") return a;
        const skip = Math.min(a.qty, unassigned.get(key) || 0);
        unassigned.set(key, (unassigned.get(key) || 0) - skip);
        return { ...a, qty: a.qty - skip };
      })
      .filter((a) => a.qty > 0.009);
    let remaining = sum(remainingAssignments, (a) => a.qty),
      offset = 0,
      transferSize = group.lotSize;
    while (remaining > 0.009) {
      const qty = round(Math.min(remaining, transferSize));
      let id: string;
      do {
        id = `КМ-${month}-${group.plant}-${++sequence}`;
      } while (anchoredBatches.has(id));
      const assignments = takeAssignments(remainingAssignments, offset, qty);
      const order: Order = {
        id: group.id,
        customer: "",
        segment: "",
        item: group.item,
        qty,
        requested: monthEnd,
        split: true,
        multiplant: false,
        status: "REQUEST",
        lines: [],
        revision: 0,
        forecastConsumption: true,
        startFrom: group.startFrom,
      };
      const lot: Campaign = {
        id,
        planningId: group.id,
        assignments,
        month,
        plant: group.plant,
        item: group.item,
        qty,
        scheduled: 0,
        orderId: assignments.find((a) => a.kind === "order")?.orderId || "",
        kind: assignments.some((a) => a.kind === "order")
          ? "order"
          : "forecast",
        ready: "",
        reason: "",
      };
      try {
        const result = scheduleBatch({
          d,
          scenario: w.scenario,
          mode: "network",
          order,
          plant: group.plant,
          qty,
          batch: id,
          existing: monthOperations,
          reservations: w.reservations,
          downs: w.downs,
          earliest: group.earliest,
          config: w.config,
          forceProduction: true,
          planning: {
            id: group.id,
            family: group.family,
            source: group.source,
          },
        });
        if (result.ready > monthEnd)
          throw new Error("Не помещается до конца выбранного месяца");
        for (const op of result.operations) op.fixed = group.locked;
        w.operations.push(...result.operations);
        monthOperations.push(...result.operations);
        for (const r of result.reservations) {
          assignments.forEach((a, i) =>
            w.reservations.push({
              ...r,
              id: r.id + "-A" + i,
              order: a.orderId || group.id,
              qty: (r.qty * a.qty) / qty,
            }),
          );
        }
        w.supplyFlows.push(...result.flows);
        w.productionOutputs.push(...result.outputs);
        lot.scheduled = qty;
        lot.ready = result.ready;
      } catch (e) {
        // A failed atomic trial consumes no ledger. Smaller transfer lots can
        // fit fragmented shifts without changing the demand or the campaign.
        if (qty > 10.001) {
          transferSize = qty > 25 ? 25 : 10;
          continue;
        }
        lot.qty = remaining;
        lot.assignments = takeAssignments(
          remainingAssignments,
          offset,
          remaining,
        );
        lot.reason = readableReason(d, (e as Error).message);
      }
      w.campaigns.push(lot);
      if (!lot.scheduled) break;
      remaining = round(remaining - qty);
      offset += qty;
    }
  }
  // Many-to-many line coverage: no single arbitrary owner of a shared lot.
  for (const order of monthOrders)
    for (const line of order.lines.filter(
      (l) =>
        l.source !== "STOCK" &&
        l.promised.startsWith(month) &&
        !anchoredIds.has(l.id),
    )) {
      const assigned = w.campaigns.filter((c) =>
        c.assignments?.some((a) => a.lineId === line.id),
      );
      const covered = sum(assigned, (c) =>
        c.scheduled
          ? sum(
              c.assignments!.filter((a) => a.lineId === line.id),
              (a) => a.qty,
            )
          : 0,
      );
      line.ready =
        assigned
          .filter((c) => c.scheduled)
          .map((c) => c.ready)
          .sort()
          .at(-1) || "";
      if (covered + 0.011 < line.qty) {
        line.forecast = "";
        line.cause =
          assigned.find((c) => c.reason)?.reason ||
          "Не сформировано / не размещено: проверьте минимум, кратность кампании и ресурсное окно";
      } else {
        line.forecast = [
          addDays(order.requested, -transitDays(d, line.path, order.item)),
          addDays(line.ready || month + "-01", 1),
        ]
          .sort()
          .at(-1)!;
        line.cause =
          line.forecast > line.promised
            ? "Кампания завершится позже исходного срока"
            : "";
      }
    }
  for (const row of p.rows.filter(
    (r) => r.month === month && r.production > 0.009,
  )) {
    const lots = w.campaigns.filter(
        (c) => c.plant === row.plant && c.item === row.item,
      ),
      scheduled = sum(lots, (c) => c.scheduled);
    w.reconciliation.push({
      month,
      plant: row.plant,
      item: row.item,
      planned: row.production,
      scheduled,
      unplaced: Math.max(0, round(row.production - scheduled)),
      reason: lots.find((c) => c.reason)?.reason || "",
    });
  }
  program.status = "scheduled";
  program.fingerprint = programFingerprint(w, month);
  program.summaries = program.campaigns.map((c) => {
    const lots = w.campaigns!.filter((l) => l.planningId === c.id),
      ops = w.operations.filter((o) => o.planningId === c.id);
    return {
      id: c.id,
      qty: c.qty,
      scheduled: sum(lots, (l) => l.scheduled),
      setup: sum(ops, (o) => o.setup),
      extraCost: sum(ops, (o) => o.transitionCost || 0),
      setupCost: sum(
        ops,
        (o) =>
          o.setup *
            (num(d.res.find((r) => r.res === o.pool)?.standard_cost_rub_h) ||
              1000) +
          (o.transitionCost || 0),
      ),
      ready:
        lots
          .map((l) => l.ready)
          .sort()
          .at(-1) || "",
      reason: lots.find((l) => l.reason)?.reason || "",
    };
  });
  const resourceRows = new Map<
    string,
    NonNullable<typeof program.resourceSummaries>[number]
  >();
  for (const o of w.operations.filter((o) => o.start.startsWith(month))) {
    const product =
      program.campaigns.find((c) => c.id === o.planningId)?.item || o.item;
    const key = [o.res, o.item, product].join("|");
    const r = resourceRows.get(key) || {
      month,
      plant: o.plant,
      resource: o.res,
      pool: o.pool,
      item: o.item,
      product,
      qty: 0,
      hours: 0,
      setup: 0,
      planningIds: [],
    };
    r.qty += o.qty;
    r.hours += (Date.parse(o.end) - Date.parse(o.start)) / 3600000;
    r.setup += o.setup;
    if (o.planningId && !r.planningIds.includes(o.planningId))
      r.planningIds.push(o.planningId);
    resourceRows.set(key, r);
  }
  program.resourceSummaries = [...resourceRows.values()];
  deriveStages(w, d);
  rebuildDispatch(d, w, month);
  const errors = [
    ...checkSchedule(w.operations, w.downs),
    ...checkSetupTransitions(d, w.operations, w.config),
  ];
  if (errors.length) throw new Error(errors.slice(0, 4).join("; "));
  for (const old of input.operations.filter(
    (o) => o.fixed && o.start.startsWith(month),
  )) {
    const replacement = w.operations.find((o) => o.id === old.id);
    if (
      !replacement ||
      replacement.start !== old.start ||
      replacement.end !== old.end ||
      replacement.res !== old.res
    )
      throw new Error(
        "Пересчёт изменяет фиксированные операции; снимите фиксацию",
      );
  }
  for (const order of monthOrders)
    for (const line of order.lines.filter(
      (l) => l.promised.startsWith(month) && !anchoredIds.has(l.id),
    ))
      line.delivery = line.forecast
        ? addDays(line.forecast, transitDays(d, line.path, order.item))
        : "";
  campaignEconomics(w, month);
  for (const p of w.productionOrders || [])
    if (
      p.month === month &&
      p.signature !==
        productionSignature(
          w,
          p.requirements.map((r) => r.operationId),
        )
    )
      p.status = "STALE";
  w.campaignOriginal = structuredClone(w.operations);
  return w;
}
export function moveCampaign(
  w: Workspace,
  batch: string,
  hours: number,
  cascade: boolean,
  d?: Data,
): Workspace {
  const next = structuredClone(w),
    selected = new Set(
      next.operations.filter((o) => o.batch === batch).map((o) => o.id),
    );
  if (!selected.size) throw new Error("Кампания не найдена");
  if (cascade || w.config.demoRevision) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const o of next.operations)
        if (
          (selected.has(o.predecessor) ||
            (o.dependencies || []).some((id) => selected.has(id))) &&
          !selected.has(o.id)
        ) {
          selected.add(o.id);
          changed = true;
        }
    }
  }
  for (const o of next.operations.filter((o) => selected.has(o.id))) {
    if (o.fixed) throw new Error("Есть зафиксированные операции");
    o.start = new Date(Date.parse(o.start + "Z") + hours * H)
      .toISOString()
      .slice(0, 16);
    o.end = new Date(Date.parse(o.end + "Z") + hours * H)
      .toISOString()
      .slice(0, 16);
  }
  if (!d) throw new Error("Для сдвига необходим календарь и параметры версии");
  const moved = next.operations.filter((o) => selected.has(o.id));
  for (const o of moved) {
    const c = next.campaigns?.find((c) => c.id === o.batch);
    if (!c || !o.start.startsWith(c.month) || !o.end.startsWith(c.month))
      throw new Error("Сдвиг за границы месяца требует пересчёта IBP");
  }
  const materialIssues: string[] = [];
  for (const f of next.supplyFlows || []) {
    const from = next.operations.find((o) => o.id === f.from),
      to = next.operations.find((o) => o.id === f.to);
    if (from) f.available = from.end;
    if (to) f.needed = to.start;
    if (f.available > f.needed)
      materialIssues.push(
        "Материал " + f.item + ": готовность позже потребности",
      );
  }
  for (const o of moved) {
    const campaign = next.campaignPrograms?.[
      o.start.slice(0, 7)
    ]?.campaigns.find((c) => c.id === o.planningId);
    const incoming = (next.supplyFlows || [])
      .filter((f) => f.to === o.id)
      .map((f) => f.available);
    const preds = [o.predecessor, ...(o.dependencies || [])].map(
      (id) => next.operations.find((p) => p.id === id)?.end || "",
    );
    o.materialDate =
      [
        campaign?.earliest ? campaign.earliest + "T00:00" : "",
        ...incoming,
        ...preds,
      ]
        .sort()
        .at(-1) || o.start.slice(0, 7) + "-01T00:00";
  }
  const issues = [
    ...checkSchedule(next.operations, next.downs),
    ...checkSetupTransitions(d, next.operations, next.config),
    ...materialIssues,
  ];
  for (const o of moved) {
    const [start, end] = concreteLineWindow(
      d,
      o.pool,
      o.start.slice(0, 10),
      next.scenario,
      next.config,
    );
    if (Date.parse(o.start + "Z") < start || Date.parse(o.end + "Z") > end)
      issues.push(
        "Ресурс " + o.pool + ": выход за рабочее окно " + o.start.slice(0, 10),
      );
  }
  if (!w.config.demoRevision && issues.length)
    throw new Error("Сдвиг отклонён: " + issues.slice(0, 3).join("; "));
  next.planningIssues = issues;
  for (const c of next.campaigns || [])
    if (next.operations.some((o) => selected.has(o.id) && o.batch === c.id))
      c.ready =
        next.operations
          .filter((o) => o.batch === c.id)
          .map((o) => o.end.slice(0, 10))
          .sort()
          .at(-1) || "";
  for (const o of next.orders.filter((o) => o.status === "CONFIRMED"))
    for (const l of o.lines) {
      const cc = next.campaigns?.filter(
        (c) =>
          (c.assignments?.some((a) => a.lineId === l.id) ||
            c.orderId === o.id) &&
          c.plant === l.plant,
      );
      if (cc?.length && cc.some((c) => moved.some((op) => op.batch === c.id))) {
        const covered = sum(cc, (c) =>
          c.scheduled
            ? sum(
                c.assignments?.filter((a) => a.lineId === l.id) || [],
                (a) => a.qty,
              )
            : 0,
        );
        l.feasible = issues.length === 0;
        const ready =
          cc
            .map((c) => c.ready)
            .sort()
            .at(-1) || "";
        l.ready = ready;
        l.forecast = ready && covered >= l.qty - 0.011 ? addDays(ready, 1) : "";
        l.delivery = l.forecast
          ? addDays(l.forecast, transitDays(d, l.path, o.item))
          : "";
        l.cause = issues.length
          ? "Ручной вариант: конфликты мощности / материалов. Прогноз условный."
          : "Ручной вариант: цепочка перестроена; требуется подтверждение логистики";
      }
    }
  // A sequence-dependent transition cannot be moved across its resource neighbour.
  for (const res of new Set(moved.map((o) => o.res))) {
    const before = w.operations
      .filter((o) => o.res === res)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((o) => o.id)
      .join("|");
    const after = next.operations
      .filter((o) => o.res === res)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((o) => o.id)
      .join("|");
    if (before !== after) {
      const message =
        "Изменение последовательности " +
        res +
        " требует пересчёта межпродуктовых переходов";
      if (!w.config.demoRevision) throw new Error(message);
      next.planningIssues!.push(message);
    }
  }
  deriveStages(next, d);
  const month = moved[0]?.start.slice(0, 7);
  if (month && next.campaignPrograms?.[month])
    next.campaignPrograms[month].status = "stale";
  if (month) rebuildDispatch(d, next, month);
  next.planningIssues = [...new Set(next.planningIssues)];
  if (next.planningIssues.length)
    for (const o of next.orders.filter((o) => o.status === "CONFIRMED"))
      for (const l of o.lines) {
        const affected = next.campaigns?.some(
          (c) =>
            c.assignments?.some((a) => a.lineId === l.id) &&
            moved.some((op) => op.batch === c.id),
        );
        if (affected) {
          l.feasible = false;
          l.cause =
            "Ручной вариант не выполним без устранения конфликтов: " +
            next.planningIssues.slice(0, 3).join("; ");
        }
      }
  for (const p of next.productionOrders || [])
    if (
      p.signature !==
      productionSignature(
        next,
        p.requirements.map((r) => r.operationId),
      )
    )
      p.status = "STALE";
  const monthOrders = (workspace: Workspace) =>
    workspace.orders.filter(
      (o) => o.status === "CONFIRMED" && o.requested.startsWith(month),
    );
  next.planningImpact = {
    month,
    hours,
    operations: moved.length,
    beforeGood: monthOrders(w).filter((o) => orderOTIF(d, o).good).length,
    afterGood: monthOrders(next).filter((o) => orderOTIF(d, o).good).length,
    total: monthOrders(next).length,
    conflicts: next.planningIssues.length,
  };
  next.revision++;
  return next;
}

/** Rebuild the monthly edge/day and warehouse ledgers from all commitments,
 * including untouched orders. A manual move may not bypass dispatch limits. */
function rebuildDispatch(d: Data, w: Workspace, month: string) {
  const monthEnd = new Date(
    Number(month.slice(0, 4)),
    Number(month.slice(5)),
    0,
  )
    .toISOString()
    .slice(0, 10);
  const monthOrders = w.orders.filter(
    (o) =>
      o.status === "CONFIRMED" &&
      o.lines.some((l) => l.promised.startsWith(month)),
  );
  // Dispatch limits are checked on every edge/day; order promises are NOT moved.
  w.campaignDispatch = [];
  const traffic = new Map<string, number>();
  for (const o of monthOrders.sort(
    (a, b) =>
      Number(!!b.confirmation) - Number(!!a.confirmation) ||
      a.requested.localeCompare(b.requested),
  ))
    for (const l of o.lines.filter(
      (l) => l.promised.startsWith(month) && l.forecast,
    )) {
      const path = l.path.length
        ? l.path
        : deliveryPath(d, l.plant, o.customer, o.item);
      const days = new Map<string, number>();
      let rest = l.qty,
        day = l.forecast;
      while (rest > 0.001 && day <= monthEnd) {
        let volume = rest;
        const ids: string[] = [];
        for (let i = 0; i < path.length - 1; i++) {
          const lane = d.tlane_prod.find(
            (r) =>
              r.from_loc === path[i] &&
              r.to_loc === path[i + 1] &&
              r.item === o.item,
          );
          if (!lane) {
            volume = 0;
            break;
          }
          const id = lane.lane + "|" + day;
          ids.push(id);
          volume = Math.min(
            volume,
            Math.max(
              0,
              num(
                d.shipqty_constraints.find((r) => r.lane === lane.lane)
                  ?.max_per_day,
              ) - (traffic.get(id) || 0),
            ),
          );
        }
        for (const loc of path.filter((x) => x.startsWith("W_"))) {
          const wh = d.warehouse_limits.find(
            (r) =>
              r.loc === loc &&
              r.uom === d.item.find((i) => i.item === o.item)?.baseuom,
          );
          if (wh) {
            const id = loc + "|" + wh.uom + "|" + day;
            ids.push(id);
            volume = Math.min(
              volume,
              Math.max(0, num(wh.max_throughput_day) - (traffic.get(id) || 0)),
            );
          }
        }
        if (volume > 0.001) {
          for (const id of ids) {
            traffic.set(id, (traffic.get(id) || 0) + volume);
            w.campaignDispatch.push({ month, key: id, qty: volume });
          }
          days.set(day, volume);
          rest -= volume;
        }
        if (rest > 0.001) day = addDays(day, 1);
      }
      if (o.confirmation) continue; // Accepted dates are immutable; their traffic has been reserved above.
      l.forecast = rest > 0.001 ? "" : day;
      if (rest > 0.001)
        l.cause =
          "Нет доступного логистического окна до конца месяца; объём не перенесён автоматически";
      if (l.forecast > l.promised)
        l.cause =
          "Ограничение доступной даты выпуска / дневной пропускной способности маршрута";
    }

  for (const o of monthOrders)
    for (const l of o.lines.filter(
      (l) => l.promised.startsWith(month) && !o.confirmation,
    ))
      l.delivery = l.forecast
        ? addDays(l.forecast, transitDays(d, l.path, o.item))
        : "";
}
