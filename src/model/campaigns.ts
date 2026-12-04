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
  return buildMonth(monthlySchedulingData(d, input, month), input, month);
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
  // A fresh monthly opening snapshot replaces previous detailed ledgers. Annual
  // balances stay in IBP. Missing daily output is explicit, not rolled forward.
  w.operations = [];
  w.reservations = [];
  w.campaigns = [];
  w.reconciliation = [];
  const monthOrders = w.orders.filter(
    (o) =>
      o.status === "CONFIRMED" &&
      o.lines.some((l) => l.promised.startsWith(month)),
  );
  for (const o of w.orders.filter((o) => o.status === "CONFIRMED"))
    for (const l of o.lines) {
      const prior = w.campaignPrograms?.[l.promised.slice(0, 7)];
      if (
        !l.promised.startsWith(month) &&
        prior?.status === "scheduled" &&
        prior.fingerprint === programFingerprint(w, prior.month)
      )
        continue;
      l.forecast = "";
      l.ready = "";
      l.cause = l.promised.startsWith(month)
        ? ""
        : "Детальное расписание месяца ещё не рассчитано";
    }
  // Stock-backed commitments reserve physical FG as well; recalculation cannot
  // erase their ATP ledger just because they do not need a production campaign.
  for (const order of monthOrders)
    for (const line of order.lines.filter(
      (l) => l.source === "STOCK" && l.promised.startsWith(month),
    )) {
      const loc = line.plant + "_FG";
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
      line.forecast = line.promised;
      line.cause = "";
    }
  const program = ensureProgram(d, w, month);
  const validation = checkProgram(w, program);
  if (validation.length) throw new Error(validation.join("; "));
  const monthOperations: Operation[] = [];
  w.supplyFlows = [];
  w.productionOutputs = [];
  let sequence = 0;
  for (const group of [...program.campaigns].sort(
    (a, b) => a.sequence - b.sequence,
  )) {
    let remaining = group.qty,
      offset = 0;
    while (remaining > 0.009) {
      const qty = round(Math.min(remaining, group.lotSize));
      const id = `КМ-${month}-${group.plant}-${++sequence}`;
      const assignments = takeAssignments(group.assignments, offset, qty);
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
        lot.qty = remaining;
        lot.assignments = takeAssignments(group.assignments, offset, remaining);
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
      (l) => l.source !== "STOCK" && l.promised.startsWith(month),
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
          "Месячный выпуск меньше обязательства";
      } else {
        line.forecast = [line.promised, addDays(line.ready || month + "-01", 1)]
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
  // Dispatch limits are checked on every edge/day; order promises are NOT moved.
  w.campaignDispatch = [];
  const traffic = new Map<string, number>();
  for (const o of monthOrders.sort((a, b) =>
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
      l.forecast = rest > 0.001 ? "" : day;
      if (rest > 0.001)
        l.cause =
          "Нет доступного логистического окна до конца месяца; объём не перенесён автоматически";
      if (l.forecast > l.promised)
        l.cause =
          "Ограничение доступной даты выпуска / дневной пропускной способности маршрута";
    }
  const errors = checkSchedule(w.operations, w.downs);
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
  campaignEconomics(w, month);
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
  if (cascade) {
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
  if (!d)
    throw new Error("Для сдвига необходим календарь и параметры версии");
  const moved = next.operations.filter((o) => selected.has(o.id));
  for (const o of moved) {
    const c = next.campaigns?.find((c) => c.id === o.batch);
    if (!c || !o.start.startsWith(c.month) || !o.end.startsWith(c.month))
      throw new Error("Сдвиг за границы месяца требует пересчёта IBP");
    const row = d.daily_calendar.find(
      (r) =>
        r.scenario === next.scenario &&
        r.res === o.pool &&
        r.date === o.start.slice(0, 10),
    );
    const units = Math.max(
      1,
      num(
        d.capacity_model_notes.find((r) => r.res === o.pool)
          ?.equivalent_parallel_units,
      ),
    );
    const applies =
      (next.config.plant === "ALL" || o.plant === next.config.plant) &&
      (next.config.horizon === "year" || o.start.startsWith(next.config.month));
    const factor = applies ? next.config.capacityFactor : 1,
      n = Math.ceil(units * Math.max(1, factor));
    const open = Date.parse(o.start.slice(0, 10) + "T00:00Z"),
      close = open + Math.min(24, (num(row?.available_hours) * factor) / n) * H;
    if (Date.parse(o.end + "Z") > close || Date.parse(o.start + "Z") < open)
      throw new Error("Сдвиг выходит за доступное рабочее окно");
  }
  const issues = checkSchedule(next.operations, next.downs);
  if (issues.length)
    throw new Error("Сдвиг отклонён: " + issues.slice(0, 3).join("; "));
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
      if (cc?.length) {
        const ready =
          cc
            .map((c) => c.ready)
            .sort()
            .at(-1) || "";
        l.ready = ready;
        l.forecast = "";
        l.cause =
          "Сдвиг кампании: требуется пересчёт логистики перед подтверждением прогноза";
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
    if (before !== after)
      throw new Error(
        "Изменение последовательности требует предпросмотра переходов в планировании кампаний",
      );
  }
  for (const f of next.supplyFlows || []) {
    const from = next.operations.find((o) => o.id === f.from),
      to = next.operations.find((o) => o.id === f.to);
    if (from) f.available = from.end;
    if (to) f.needed = to.start;
    if (f.available > f.needed)
      throw new Error("Нарушена количественная зависимость материала");
  }
  deriveStages(next, d);
  const month = moved[0]?.start.slice(0, 7);
  if (month && next.campaignPrograms?.[month])
    next.campaignPrograms[month].status = "stale";
  next.campaignDispatch = [];
  next.revision++;
  return next;
}
