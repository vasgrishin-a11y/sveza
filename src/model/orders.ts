import {
  offerCampaignOutput,
  assignCampaignOutput,
  releaseCampaignAssignments,
} from "./campaign-acceptance";
import { familyPolicy } from "./campaign-planning";
import { transitDays } from "./order-service";
import { seedBaselineReview } from "./ibp-review";
import { monthlyOrderCoverage } from "./ibp-confirmation";
import {
  type Data,
  type Workspace,
  type Scenario,
  type Mode,
  type Order,
  type Quota,
  type Offer,
  type PromiseLine,
  type Operation,
  type Reservation,
  type Plan,
  type Version,
  type Down,
  defaults,
  num,
  round,
  sum,
  addDays,
  monthOf,
  EPS,
  diffDays,
} from "./types";
import { scheduleBatch, checkSchedule } from "./scheduler";
export function seedOrders(d: Data): Order[] {
  return d.salesord_h.map((h) => {
    const p = d.salesord_p.find((p) => p.order_id === h.order_id)!;
    return {
      id: h.order_id,
      customer: h.sold_to,
      segment: h.dmdstream,
      item: p.item,
      qty: num(p.qty),
      requested: p.requested_ship_date,
      split: h.split_allowed === "1",
      multiplant: h.multiplant_allowed === "1",
      status: "REQUEST",
      lines: [],
      revision: 0,
      forecastConsumption: p.forecast_consumption === "CONSUME_FORECAST",
      startFrom: h.order_id === "D-201" ? "log" : "veneer",
    };
  });
}
export function createWorkspace(
  d: Data,
  scenario: Scenario,
  mode: Mode = "network",
): Workspace {
  return {
    mode,
    scenario,
    config: defaults(scenario),
    versions: [],
    orders: seedOrders(d),
    operations: [],
    reservations: [],
    downs: [],
    journal: [],
    revision: 0,
  };
}
export const quotaKey = (
  version: string,
  month: string,
  plant: string,
  group: string,
  segment: string,
) => [version, month, plant, group, segment].join("|");
export function quotas(d: Data, w: Workspace): Quota[] {
  if (w.confirmationsRevoked) return [];
  if (w.versions.length) return w.versions.at(-1)!.quotas;
  const version = "CSV-" + w.scenario;
  return d.published_quotas
    .filter((r) => r.scenario === w.scenario)
    .map((r) => ({
      key: quotaKey(version, monthOf(r.date), r.loc, r.itemgroup, r.dmdstream),
      version,
      month: monthOf(r.date),
      plant: r.loc,
      group: r.itemgroup,
      segment: r.dmdstream,
      limit: num(r.quota_m3),
      before: num(r.reserved_before_demo_m3),
    }));
}
export function quotaGroup(d: Data, item: string) {
  return d.item_quota_group.find((r) => r.item === item)?.quota_group || "";
}
export function getQuota(
  d: Data,
  w: Workspace,
  month: string,
  plant: string,
  item: string,
  segment: string,
) {
  const q = quotas(d, w);
  const exact = q.find(
    (q) =>
      q.month === month &&
      q.plant === plant &&
      q.group === quotaGroup(d, item) &&
      q.segment === segment,
  );
  return (
    exact ||
    q.find(
      (q) =>
        q.month === month &&
        q.plant === plant &&
        q.group === quotaGroup(d, item) &&
        q.segment ===
          d.quota_segment_groups.find((r) => r.dmdstream === segment)
            ?.quota_bucket,
    )
  );
}
export function quotaUsage(w: Workspace, q: Quota, excludeOrder = "") {
  return (
    q.before +
    sum(
      w.orders.filter(
        (o) =>
          o.id !== excludeOrder &&
          (o.status === "CONFIRMED" || o.status === "SHIPPED"),
      ),
      (o) =>
        sum(
          o.lines.filter(
            (l) =>
              l.plant === q.plant &&
              l.promised.startsWith(q.month) &&
              l.quotaKey.split("|")[3] === q.group &&
              (o.segment === q.segment ||
                (q.segment === "OTHER" && o.segment !== "DIST")),
          ),
          (l) => l.qty,
        ),
    )
  );
}
export const quotaRemaining = (w: Workspace, q: Quota, excludeOrder = "") =>
  Math.max(0, round(q.limit - quotaUsage(w, q, excludeOrder)));
export function fingerprint(o: Order) {
  return JSON.stringify([
    o.id,
    o.customer,
    o.segment,
    o.item,
    o.qty,
    o.requested,
    o.releaseDate,
    o.split,
    o.multiplant,
    o.startFrom,
    o.revision,
  ]);
}
export function offerOrder(d: Data, w: Workspace, o: Order, mode: Mode): Offer {
  const out: Offer = {
    orderId: o.id,
    revision: o.revision,
    fingerprint: fingerprint(o),
    lines: [],
    operations: [],
    reservations: [],
    reasons: [],
    complete: false,
    stateToken: String(w.revision),
  };
  if (o.status === "CONFIRMED" || o.status === "SHIPPED") {
    out.reasons.push(
      "Заказ уже подтверждён. Сначала отмените неотгружённый объём для изменения.",
    );
    return out;
  }
  if (
    !o.customer ||
    !o.segment ||
    !o.item ||
    o.qty <= 0 ||
    !/^2027-\d\d-\d\d$/.test(o.requested) ||
    !Number.isFinite(Date.parse(o.requested))
  ) {
    out.reasons.push(
      "Заполните клиента, SKU, положительный объём и дату 2027 года",
    );
    return out;
  }
  if (w.approvedCampaignCalendar) return offerCampaignOutput(d, w, o, out);
  if (mode === "network") return offerNetwork(d, w, o, out);
  const allowed = d.production_version
    .filter(
      (v) =>
        v.item === o.item &&
        d.availability.some(
          (a) =>
            a.scenario === w.scenario &&
            a.prodsource === v.prodsource &&
            a.enabled === "1",
        ),
    )
    .map((v) => v.loc);
  const plants =
    mode === "control" && o.id === "D-104"
      ? ["KS", "MN"]
      : [...new Set(allowed)].sort();
  const baseOps = w.operations.filter((x) => x.order !== o.id),
    baseRes = w.reservations.filter((x) => x.order !== o.id);
  const candidates: {
    line: PromiseLine;
    ops: Operation[];
    res: Reservation[];
  }[] = [];
  for (const plant of plants) {
    const q = getQuota(d, w, monthOf(o.requested), plant, o.item, o.segment);
    const remaining = q ? quotaRemaining(w, q) : 0;
    if (remaining < EPS) {
      out.reasons.push(`${plant}: недостаточно квоты ${monthOf(o.requested)}`);
      continue;
    }
    let volume = o.split ? Math.min(o.qty, remaining) : o.qty;
    if (volume > remaining + EPS) {
      out.reasons.push(`${plant}: недостаточно квоты для одной поставки`);
      continue;
    }
    try {
      const batch = plant + "_" + o.id.replace("D-", "");
      const schedule = (qty: number) =>
        scheduleBatch({
          d,
          scenario: w.scenario,
          mode,
          order: o,
          plant,
          qty,
          batch,
          existing: baseOps,
          reservations: baseRes,
          downs: w.downs,
          config: w.config,
        });
      let scheduled: ReturnType<typeof schedule>;
      try {
        scheduled = schedule(volume);
      } catch (error) {
        if (!o.split) throw error;
        let lo = 0,
          hi = volume;
        for (let i = 0; i < 14; i++) {
          const mid = (lo + hi) / 2;
          try {
            schedule(mid);
            lo = mid;
          } catch {
            hi = mid;
          }
        }
        volume = Math.round(lo * 10) / 10;
        if (volume < 0.1) throw error;
        try {
          scheduled = schedule(volume);
        } catch {
          volume = Math.floor(lo * 10) / 10;
          scheduled = schedule(volume);
        }
      }

      const ship = [o.requested, addDays(scheduled.ready, 1)].sort().at(-1)!;
      const actual = getQuota(d, w, monthOf(ship), plant, o.item, o.segment);
      if (!actual || quotaRemaining(w, actual) + EPS < volume) {
        out.reasons.push(
          `${plant}: недостаточно квоты месяца предложенной отгрузки ${monthOf(ship)}`,
        );
        continue;
      }
      const path = deliveryPath(d, plant, o.customer, o.item);
      if (!path.length && o.id !== "D-104") {
        out.reasons.push(`${plant}: нет допустимого маршрута к покупателю`);
        continue;
      }
      candidates.push({
        line: {
          id: batch,
          plant,
          qty: volume,
          ready: scheduled.ready,
          promised: ship,
          forecast: ship,
          source: scheduled.operations.length
            ? scheduled.reservations.some((r) => r.loc === plant + "_FG")
              ? "Запас + новый выпуск"
              : "Новый выпуск"
            : "Запас точного SKU",
          batch,
          quotaKey: actual.key,
          path,
          shipped: 0,
          cause:
            ship > o.requested
              ? "Нет свободного выпуска к запрошенной дате"
              : "",
        },
        ops: scheduled.operations,
        res: scheduled.reservations,
      });
    } catch (e) {
      out.reasons.push(`${plant}: ${(e as Error).message}`);
    }
  }
  candidates.sort(
    (a, b) =>
      a.line.promised.localeCompare(b.line.promised) ||
      sum(a.ops, (o) => o.transitionCost || 0) -
        sum(b.ops, (o) => o.transitionCost || 0) ||
      a.line.plant.localeCompare(b.line.plant),
  );
  let left = o.qty;
  for (const c of candidates) {
    if (left < EPS) break;
    if (!o.multiplant && c.line.qty + EPS < o.qty) continue;
    const q = Math.min(left, c.line.qty);
    if (!o.split && q + EPS < o.qty) continue;
    if (q < c.line.qty - EPS) {
      try {
        const s = scheduleBatch({
          d,
          scenario: w.scenario,
          mode,
          order: o,
          plant: c.line.plant,
          qty: q,
          batch: c.line.batch,
          existing: baseOps,
          reservations: baseRes,
          downs: w.downs,
          config: w.config,
        });
        c.line.qty = q;
        c.line.ready = s.ready;
        c.line.promised = [o.requested, addDays(s.ready, 1)].sort().at(-1)!;
        c.line.forecast = c.line.promised;
        c.ops = s.operations;
        c.res = s.reservations;
      } catch (e) {
        out.reasons.push((e as Error).message);
        continue;
      }
    }
    out.lines.push(c.line);
    out.operations.push(...c.ops);
    out.reservations.push(...c.res);
    left -= q;
    if (!o.multiplant) break;
  }
  out.complete = left < EPS;
  if (!out.complete)
    out.reasons.unshift(
      !o.split
        ? "Клиент запретил дробление: нужна полная партия на одной площадке"
        : `Не покрыто ${Math.max(0, left).toFixed(1)} из ${o.qty} ${d.item.find((i) => i.item === o.item)?.baseuom}`,
    );
  if (out.complete)
    out.reasons = out.reasons.filter((r) => !r.startsWith("Не покрыто"));
  return out;
}
export function confirmOffer(
  d: Data,
  w: Workspace,
  o: Order,
  offer: Offer,
  method: "AUTO" | "MANUAL" = "MANUAL",
): Workspace {
  const existing = w.orders.find((x) => x.id === o.id);
  if (existing?.status === "CONFIRMED" && existing.revision === offer.revision)
    return w;
  if (
    !offer.complete ||
    offer.fingerprint !== fingerprint(o) ||
    offer.stateToken !== String(w.revision)
  )
    throw new Error(
      "Предложение устарело или неполное. Выполните проверку заново.",
    );
  // Re-run the promise against current state before committing all ledgers at once.
  const check = offerOrder(d, w, o, w.mode);
  if (
    !check.complete ||
    JSON.stringify(check.lines) !== JSON.stringify(offer.lines)
  )
    throw new Error("Доступность изменилась. Выполните проверку заново.");
  const next = structuredClone(w);
  const accepted = {
    ...structuredClone(o),
    status: "CONFIRMED" as const,
    confirmation: { method, at: new Date().toISOString() },
    lines: structuredClone(offer.lines),
    originalPromise:
      o.originalPromise ||
      offer.lines.map((l) => l.plant + ":" + l.promised).join("; "),
  };
  delete accepted.reviewReasons;
  delete accepted.aatpProposal;
  accepted.lines.forEach((l) => (l.baselineShip = l.promised));
  next.orders = next.orders.filter((x) => x.id !== o.id).concat(accepted);
  next.operations.push(...structuredClone(offer.operations));
  next.supplyFlows = [
    ...(next.supplyFlows || []),
    ...structuredClone(offer.supplyFlows || []),
  ];
  next.productionOutputs = [
    ...(next.productionOutputs || []),
    ...structuredClone(offer.productionOutputs || []),
  ];
  next.reservations.push(...structuredClone(offer.reservations));
  if (w.approvedCampaignCalendar)
    assignCampaignOutput(next, accepted, accepted.lines);
  const validation = checkWorkspace(d, next, w.mode);
  if (validation.length)
    throw new Error("Подтверждение отклонено: " + validation.join("; "));
  for (const l of w.approvedCampaignCalendar ? [] : accepted.lines) {
    const p = next.campaignPrograms?.[l.promised.slice(0, 7)];
    if (p) p.status = "stale";
  }
  if (next.campaignPrograms && !w.approvedCampaignCalendar)
    next.reconciliation = [];
  next.revision++;
  next.journal.push({
    date: new Date().toISOString(),
    action: "Подтверждение",
    detail: w.approvedCampaignCalendar
      ? `${o.id}: ${o.qty}, квота + назначение на ${new Set(offer.lines.map((l) => l.batch)).size} существующих лотов кампаний, без повторного выпуска и резервов`
      : `${o.id}: ${o.qty}, квота + обеспечение + ${offer.operations.length} операций`,
  });
  return next;
}
export function cancelOrder(w: Workspace, id: string): Workspace {
  const next = structuredClone(w),
    o = next.orders.find((o) => o.id === id);
  if (!o || o.status === "CANCELLED") return w;
  const affected = Object.values(
    w.approvedCampaignCalendar ? {} : next.campaignPrograms || {},
  ).filter((p) =>
    p.campaigns.some((c) => c.assignments.some((a) => a.orderId === id)),
  );
  if (
    affected.some((p) =>
      p.campaigns.some(
        (c) => c.locked && c.assignments.some((a) => a.orderId === id),
      ),
    )
  )
    throw new Error(
      "Заказ связан с фиксированной кампанией; сначала снимите фиксацию",
    );
  for (const p of affected) {
    p.status = "stale";
    for (const other of next.orders.filter(
      (other) => other.id !== id && other.status === "CONFIRMED",
    ))
      for (const l of other.lines.filter((l) =>
        l.promised.startsWith(p.month),
      )) {
        l.forecast = "";
        l.cause =
          "Отмена обязательства: требуется пересчёт кампаний и логистики";
      }
  }
  if (affected.length) {
    next.reconciliation = [];
    next.campaignDispatch = [];
  }

  if (o.lines.some((l) => l.shipped > 0)) {
    o.lines = o.lines
      .filter((l) => l.shipped > 0)
      .map((l) => ({ ...l, qty: l.shipped }));
    o.status = "SHIPPED";
  } else {
    o.status = "CANCELLED";
    o.lines = [];
  }
  if (next.approvedCampaignCalendar) releaseCampaignAssignments(next);
  const fixed = next.operations.filter((x) => x.order === id && x.fixed);
  next.operations = next.operations.filter((x) => x.order !== id || x.fixed);
  next.reservations = next.reservations.filter(
    (r) => r.order !== id || fixed.some((o) => o.batch === r.line),
  );
  next.revision++;
  next.journal.push({
    date: new Date().toISOString(),
    action: "Отмена",
    detail: `${id}: освобождён неотгружённый объём`,
  });
  return next;
}
export function replan(
  d: Data,
  w: Workspace,
  mode: Mode,
  down: Down,
): Workspace {
  const next = structuredClone(w);
  if (!next.downs.some((x) => x.id === down.id)) next.downs.push(down);
  const orders = next.orders
    .filter((o) => o.status === "CONFIRMED")
    .sort(
      (a, b) =>
        num(d.demand_stream.find((s) => s.dmdstream === a.segment)?.priority) -
          num(
            d.demand_stream.find((s) => s.dmdstream === b.segment)?.priority,
          ) ||
        a.requested.localeCompare(b.requested) ||
        a.id.localeCompare(b.id),
    );
  const originalOps = next.operations.slice(),
    originalReservations = next.reservations.slice();
  const pending = new Set(
    orders.flatMap((o) =>
      o.lines.filter((l) => l.shipped < l.qty).map((l) => l.batch),
    ),
  );
  const locked = new Set(
    originalOps.filter((o) => o.fixed).map((o) => o.batch),
  );
  // Remove provisional old placements before priority scheduling. Otherwise a
  // later batch's stale slot would block an earlier batch during the rebuild.
  next.operations = originalOps.filter(
    (o) => !pending.has(o.batch) || locked.has(o.batch),
  );
  next.reservations = originalReservations.filter(
    (r) => !pending.has(r.line) || locked.has(r.line),
  );
  for (const order of orders)
    for (const l of order.lines)
      if (pending.has(l.batch) && !locked.has(l.batch)) l.forecast = "";
  for (const o of orders)
    for (const line of o.lines) {
      if (line.shipped >= line.qty) continue;
      const old = originalOps.filter((x) => x.batch === line.batch);
      const fixed = old.filter((x) => x.fixed);
      if (fixed.length) {
        line.cause =
          "Есть начатые/зафиксированные операции: требуется ручное решение, слоты сохранены";
        if (
          next.downs.some((d) =>
            old.some(
              (o) =>
                (d.res === o.pool || d.res === o.res) &&
                o.start < d.end &&
                o.end > d.start,
            ),
          )
        )
          line.forecast = "";
        continue;
      }
      try {
        const result = scheduleBatch({
          d,
          scenario: next.scenario,
          mode,
          order: o,
          plant: line.plant,
          qty: line.qty - line.shipped,
          batch: line.batch,
          existing: next.operations.filter((x) => x.batch !== line.batch),
          reservations: next.reservations.filter((x) => x.line !== line.batch),
          downs: next.downs,
          config: next.config,
        });
        next.operations = next.operations
          .filter((x) => x.batch !== line.batch)
          .concat(result.operations);
        next.reservations = next.reservations
          .filter((x) => x.line !== line.batch)
          .concat(result.reservations);
        line.ready = result.ready;
        line.forecast = earliestDispatch(
          d,
          next,
          o,
          line,
          [line.promised, addDays(result.ready, 1)].sort().at(-1)!,
        );
        line.cause = !line.forecast
          ? "Нет свободного окна отгрузки в горизонте 2027"
          : line.forecast > line.promised
            ? result.cause ||
              "Недостаточно свободных часов / отгрузочной мощности"
            : "";
      } catch (e) {
        next.reservations.push(
          ...originalReservations.filter((r) => r.line === line.batch),
        );
        line.cause = (e as Error).message;
        line.forecast = "";
      }
    }
  next.revision++;
  next.journal.push({
    date: new Date().toISOString(),
    action: "Простой / пересчёт",
    detail: `${down.res}: ${down.start} — ${down.end}. Обещания сохранены.`,
  });
  return next;
}
export function earliestDispatch(
  d: Data,
  w: Workspace,
  order: Order,
  line: PromiseLine,
  earliest: string,
): string {
  const unit = d.item.find((i) => i.item === order.item)?.baseuom;
  const lanes = line.path
    .slice(0, -1)
    .map((p, i) =>
      d.tlane_prod.find(
        (l) =>
          l.from_loc === p &&
          l.to_loc === line.path[i + 1] &&
          l.item === order.item,
      ),
    )
    .filter((r): r is NonNullable<typeof r> => Boolean(r));
  const warehouses = line.path.filter((l) => l.startsWith("W_"));
  for (let date = earliest; date <= "2027-12-31"; date = addDays(date, 1)) {
    const traffic = w.orders
      .filter((o) => o.status === "CONFIRMED" || o.status === "SHIPPED")
      .flatMap((o) =>
        o.lines
          .filter(
            (l) =>
              l.id !== line.id &&
              (l.forecast || (l.shipped && l.promised)) === date,
          )
          .map((l) => ({ line: l, item: o.item })),
      );
    const laneRoom = lanes.every(
      (lane) =>
        sum(
          traffic.filter(
            (t) =>
              t.item === order.item &&
              t.line.path.some(
                (p, i) =>
                  p === lane.from_loc && t.line.path[i + 1] === lane.to_loc,
              ),
          ),
          (t) => t.line.qty,
        ) +
          line.qty <=
        num(
          d.shipqty_constraints.find((c) => c.lane === lane.lane)?.max_per_day,
        ) +
          EPS,
    );
    const warehouseRoom = warehouses.every((loc) => {
      const wh = d.warehouse_limits.find(
        (r) => r.loc === loc && r.uom === unit,
      );
      return (
        !wh ||
        sum(
          traffic.filter(
            (t) =>
              t.line.path.includes(loc) &&
              d.item.find((i) => i.item === t.item)?.baseuom === unit,
          ),
          (t) => t.line.qty,
        ) +
          line.qty <=
          num(wh.max_throughput_day) + EPS
      );
    });
    if (laneRoom && warehouseRoom) return date;
  }
  return "";
}
export function changePromise(
  d: Data,
  w: Workspace,
  orderId: string,
  lineId: string,
): Workspace {
  const next = structuredClone(w),
    o = next.orders.find((o) => o.id === orderId)!,
    l = o.lines.find((l) => l.id === lineId)!;
  if (!l.forecast) throw new Error("Нет выполнимого прогноза");
  const q = getQuota(d, w, monthOf(l.forecast), l.plant, o.item, o.segment);
  const otherInOrder = q
    ? sum(
        o.lines.filter(
          (x) =>
            x.id !== l.id &&
            x.plant === q.plant &&
            x.promised.startsWith(q.month),
        ),
        (x) => x.qty,
      )
    : 0;
  if (!q || quotaRemaining(w, q, o.id) - otherInOrder < l.qty)
    throw new Error(
      "Недостаточно квоты " +
        monthOf(l.forecast) +
        ". Новое обещание не принято.",
    );
  next.journal.push({
    date: new Date().toISOString(),
    action: "Новое обещание",
    detail: `${o.id}/${l.plant}: ${l.promised} → ${l.forecast}, проверена квота ${q.key}. Исходное: ${o.originalPromise}`,
  });
  l.promised = l.forecast;
  l.quotaKey = q.key;
  l.cause = "";
  next.revision++;
  return next;
}
export function forecastDeviations(w: Workspace) {
  const m = new Map<string, number>();
  for (const o of w.orders.filter((o) => o.status === "CONFIRMED"))
    for (const l of o.lines) {
      if (
        !l.forecast ||
        monthOf(l.forecast) === monthOf(l.baselineShip || l.promised)
      )
        continue;
      for (const [month, v] of [
        [monthOf(l.baselineShip || l.promised), -l.qty],
        [monthOf(l.forecast), l.qty],
      ] as [string, number][])
        m.set(month + "|" + l.plant, (m.get(month + "|" + l.plant) || 0) + v);
    }
  return [...m].map(([key, delta]) => ({
    month: key.split("|")[0],
    plant: key.split("|")[1],
    delta,
  }));
}
export function publishPlan(
  d: Data,
  w: Workspace,
  p: Plan,
  allowOver = false,
): Workspace {
  const next = structuredClone(w),
    version = `${w.scenario}-V${w.versions.length + 1}`;
  const quotaMap = new Map<string, Quota>();
  if (w.mode === "control") {
    for (const q of quotas(d, w))
      quotaMap.set(quotaKey(version, q.month, q.plant, q.group, q.segment), {
        ...q,
        key: quotaKey(version, q.month, q.plant, q.group, q.segment),
        version,
      });
    for (const plant of ["KS", "MN"])
      for (const segment of ["DIST", "OTHER"])
        quotaMap.delete(quotaKey(version, "2027-04", plant, "FILM", segment));
  }
  for (const a of p.allocations) {
    if (!d.loc.some((l) => l.loc === a.plant && l.loc_type === "PLANT"))
      continue;
    const group = quotaGroup(d, a.item),
      key = quotaKey(version, a.month, a.plant, group, a.segment);
    if (!quotaMap.has(key))
      quotaMap.set(key, {
        key,
        version,
        month: a.month,
        plant: a.plant,
        group,
        segment: a.segment,
        limit: 0,
        before: 0,
      });
    quotaMap.get(key)!.limit += a.qty;
  }
  // Existing historical commitments are conservatively carried forward into the new segment buckets.
  for (const q of quotas(d, w)) {
    if (q.before <= 0) continue;
    const key = quotaKey(version, q.month, q.plant, q.group, q.segment);
    if (!quotaMap.has(key))
      quotaMap.set(key, { ...q, key, version, limit: 0, before: 0 });
    if (
      w.mode !== "control" ||
      (q.month === "2027-04" &&
        ["KS", "MN"].includes(q.plant) &&
        q.group === "FILM")
    )
      quotaMap.get(key)!.before += q.before;
  }
  const qs = [...quotaMap.values()].map((q) => ({
    ...q,
    limit: round(q.limit),
  }));
  const overrides = qs
    .filter((q) => quotaUsage(w, q) > q.limit + EPS)
    .map(
      (q) =>
        `${q.month}/${q.plant}/${q.group}/${q.segment}: обязательства ${quotaUsage(w, q).toFixed(1)} > лимита ${q.limit.toFixed(1)}`,
    );
  // Include buckets with live orders even when the new plan allocates no volume to them.
  for (const o of w.orders.filter(
    (o) => o.status === "CONFIRMED" || o.status === "SHIPPED",
  ))
    for (const l of o.lines) {
      const key = quotaKey(
        version,
        monthOf(l.promised),
        l.plant,
        quotaGroup(d, o.item),
        o.segment,
      );
      if (!qs.some((q) => q.key === key)) {
        const q = {
          key,
          version,
          month: monthOf(l.promised),
          plant: l.plant,
          group: quotaGroup(d, o.item),
          segment: o.segment,
          limit: 0,
          before: 0,
        };
        qs.push(q);
        overrides.push(
          `${q.month}/${q.plant}/${q.segment}: обязательства ${l.qty} при нулевом лимите`,
        );
      }
    }
  if (overrides.length && !allowOver)
    throw new Error(
      "Требуется согласие на превышения:\n" + overrides.join("\n"),
    );
  const v: Version = {
    id: version,
    name: p.config.name,
    plan: structuredClone(p),
    quotas: qs,
    approvedAt: new Date().toISOString(),
    overrides,
  };
  next.versions.push(v);
  next.approvedCalculation = next.calculatedAt;
  delete next.confirmationsRevoked;
  const coverage = monthlyOrderCoverage(p, next.orders);
  for (const o of next.orders)
    o.ibpCoverage = (coverage.get(o.id) || []).map((l) => ({
      ...l,
      planVersion: version,
    }));
  seedBaselineReview(d, next);
  next.revision++;
  next.journal.push({
    date: v.approvedAt,
    action: "Утверждение IBP",
    detail:
      version +
      (overrides.length
        ? ` · превышений: ${overrides.length}`
        : " · без превышений"),
  });
  return next;
}
export function deliveryPath(
  d: Data,
  plant: string,
  customer: string,
  item: string,
): string[] {
  const start = plant + "_FG";
  const paths: { path: string[]; cost: number }[] = [];
  const walk = (at: string, path: string[], cost: number) => {
    if (at === customer) {
      paths.push({ path, cost });
      return;
    }
    if (path.length > 3) return;
    for (const lane of d.tlane_prod.filter(
      (r) => r.from_loc === at && r.item === item && !path.includes(r.to_loc),
    )) {
      const c = d.transport_cost_input.find((r) => r.lane === lane.lane);
      walk(lane.to_loc, [...path, lane.to_loc], cost + num(c?.cost_rub_uom));
    }
  };
  walk(start, [start], 0);
  paths.sort(
    (a, b) => a.cost - b.cost || a.path.join().localeCompare(b.path.join()),
  );
  return paths[0]?.path || [];
}
export function checkWorkspace(d: Data, w: Workspace, mode: Mode) {
  const errors = checkSchedule(w.operations, w.downs);
  for (const r of w.reservations) {
    if (r.qty < -EPS) errors.push("Отрицательный резерв");
  }
  const grouped = new Map<string, number>();
  for (const r of w.reservations.filter(
    (r) =>
      r.source === "STOCK" &&
      (!d.business_month?.[0]?.month ||
        r.date.startsWith(d.business_month[0].month)),
  )) {
    const k = r.loc + "|" + r.item;
    grouped.set(k, (grouped.get(k) || 0) + r.qty);
  }
  for (const [k, q] of grouped) {
    const [loc, item] = k.split("|");
    if (
      (mode === "control" && loc.startsWith("KS_")) ||
      (mode === "control" && loc.startsWith("MN_"))
    )
      continue;
    const limit =
      sum(
        d.inventory_sp.filter((r) => r.loc === loc && r.item === item),
        (r) => num(r.qty),
      ) *
        (mode === "network" && ["FACE", "CORE", "CORES"].includes(item)
          ? w.config.veneerFactor
          : 1) +
      sum(
        d.firmed_material_receipts.filter(
          (r) =>
            r.loc === loc &&
            r.item === item &&
            r.scenario === w.scenario &&
            r.date <= "2027-04-10",
        ),
        (r) => num(r.qty),
      );
    if (q > limit + EPS) errors.push("Перерезерв " + k);
  }
  return errors;
}
export function risk(w: Workspace) {
  return w.orders.flatMap((o) =>
    o.lines
      .filter((l) => l.forecast > l.promised || !l.forecast)
      .map((l) => ({
        order: o.id,
        plant: l.plant,
        qty: l.qty,
        days: l.forecast ? diffDays(l.forecast, l.promised) : null,
        cause: l.cause,
      })),
  );
}
export function transferQuota(
  d: Data,
  w: Workspace,
  fromKey: string,
  toKey: string,
  qty: number,
  owner: string,
  reason: string,
): Workspace {
  const original = quotas(d, w),
    from = original.find((q) => q.key === fromKey),
    to = original.find((q) => q.key === toKey);
  if (
    !from ||
    !to ||
    from.key === to.key ||
    qty <= 0 ||
    !owner.trim() ||
    !reason.trim()
  )
    throw new Error(
      "Укажите разные квоты, положительный объём, владельца решения и причину",
    );
  if (
    from.month !== to.month ||
    from.plant !== to.plant ||
    from.group !== to.group
  )
    throw new Error(
      "Перенос между площадками, месяцами или группами требует перепланирования IBP",
    );
  if (quotaRemaining(w, from) + EPS < qty)
    throw new Error("У источника недостаточно свободной квоты");
  const next = structuredClone(w),
    id = `${w.scenario}-V${w.versions.length + 1}`,
    qs = original.map((q) => ({
      ...q,
      key: quotaKey(id, q.month, q.plant, q.group, q.segment),
      version: id,
      limit: round(
        q.limit + (q.key === fromKey ? -qty : q.key === toKey ? qty : 0),
      ),
    }));
  if (!w.plan) throw new Error("Сначала рассчитайте план");
  next.versions.push({
    id,
    name: "Корректировка квоты",
    plan: structuredClone(w.plan),
    quotas: qs,
    approvedAt: new Date().toISOString(),
    overrides: [],
  });
  next.journal.push({
    date: new Date().toISOString(),
    action: "Корректировка квоты",
    detail: `${owner}: ${qty} ${from.group === "BIO" ? "т" : "м³"}, ${from.key} → ${to.key}. Причина: ${reason}. Лимит отгрузок площадки не изменён.`,
  });
  next.revision++;
  return next;
}
export function shipLine(
  w: Workspace,
  orderId: string,
  lineId: string,
): Workspace {
  const next = structuredClone(w),
    o = next.orders.find((o) => o.id === orderId);
  if (!o || o.status !== "CONFIRMED") throw new Error("Заказ не подтверждён");
  const l = o.lines.find((l) => l.id === lineId)!;
  if (!l.forecast || l.forecast > l.promised)
    throw new Error("Сначала согласуйте выполнимую дату отгрузки");
  if (l.shipped >= l.qty) return w;
  l.shipped = l.qty;
  next.operations
    .filter((op) => op.batch === l.batch)
    .forEach((op) => (op.fixed = true));
  if (o.lines.every((l) => l.shipped >= l.qty)) o.status = "SHIPPED";
  next.revision++;
  next.journal.push({
    date: new Date().toISOString(),
    action: "Отгрузка (демо-факт)",
    detail: `${o.id}/${l.plant}: ${l.qty}, ${l.forecast}. Объём остаётся в потреблении квоты.`,
  });
  return next;
}

/** Forward aATP on the real CSV calendar. Unlike the two-line control lab,
 * this allocator may use several shipping days at a plant and re-checks the
 * quota at each actual shipping month. All provisional ledgers stay local. */
function offerNetwork(d: Data, w: Workspace, o: Order, template: Offer): Offer {
  const allowed = [
    ...new Set(
      d.production_version
        .filter(
          (v) =>
            v.item === o.item &&
            d.availability.some(
              (a) =>
                a.scenario === w.scenario &&
                a.prodsource === v.prodsource &&
                a.enabled === "1",
            ),
        )
        .map((v) => v.loc),
    ),
  ].sort();
  const reasons = new Set<string>();
  type Candidate = {
    line: PromiseLine;
    ops: Operation[];
    reservations: Reservation[];
    flows: NonNullable<Offer["supplyFlows"]>;
    outputs: NonNullable<Offer["productionOutputs"]>;
  };
  function candidate(
    temp: Workspace,
    plant: string,
    left: number,
    sequence: number,
  ): Candidate | undefined {
    const path = deliveryPath(d, plant, o.customer, o.item);
    if (!path.length) {
      reasons.add(`${plant}: нет допустимого маршрута к покупателю`);
      return;
    }
    const laneIds = path
      .slice(0, -1)
      .map(
        (from, i) =>
          d.tlane_prod.find(
            (l) =>
              l.from_loc === from &&
              l.to_loc === path[i + 1] &&
              l.item === o.item,
          )!.lane,
      );
    const lastMile = transitDays(d, path.slice(-2), o.item);
    const upstream = transitDays(d, path.slice(0, -1), o.item);
    let perDay = Math.min(
      ...laneIds.map((l) =>
        num(d.shipqty_constraints.find((c) => c.lane === l)?.max_per_day),
      ),
    );
    for (const loc of path.filter((x) => x.startsWith("W_"))) {
      const wh = d.warehouse_limits.find(
        (r) =>
          r.loc === loc &&
          r.uom === d.item.find((i) => i.item === o.item)?.baseuom,
      );
      if (wh) perDay = Math.min(perDay, num(wh.max_throughput_day));
    }
    if (!perDay) {
      reasons.add(`${plant}: нулевая пропускная способность отгрузки`);
      return;
    }
    const months = [
      ...new Set(
        quotas(d, temp)
          .filter(
            (q) =>
              q.plant === plant &&
              q.group === quotaGroup(d, o.item) &&
              q.month >= monthOf(o.requested),
          )
          .map((q) => q.month),
      ),
    ].sort();
    for (const month of months) {
      const q = getQuota(d, temp, month, plant, o.item, o.segment),
        free = q ? quotaRemaining(temp, q) : 0;
      if (!q || free < EPS) continue;
      // Use the same transfer lot as campaign scheduling; it is not a resource run maximum.
      const lot = w.config.demoRevision
        ? Math.min(50, familyPolicy(d, o.item).lot)
        : familyPolicy(d, o.item).lot;
      let volume = o.split ? Math.min(left, free, perDay, lot) : left;
      if (volume > free + EPS || volume > perDay + EPS) continue;
      const batch = `${plant}_${o.id.replace("D-", "")}_${sequence}`;
      const schedule = (qty: number) =>
        scheduleBatch({
          d,
          scenario: w.scenario,
          mode: "network",
          order: o,
          plant,
          qty,
          batch,
          existing: temp.operations,
          reservations: temp.reservations,
          downs: temp.downs,
          earliest: o.releaseDate,
          config: temp.config,
          planning: { id: "AATP-" + o.id, family: o.item, source: "" },
        });
      let s: ReturnType<typeof schedule>;
      try {
        s = schedule(volume);
      } catch (error) {
        if (!o.split) {
          reasons.add(`${plant}: ${(error as Error).message}`);
          continue;
        }
        let lo = 0,
          hi = volume;
        for (let i = 0; i < 14; i++) {
          const mid = (lo + hi) / 2;
          try {
            schedule(mid);
            lo = mid;
          } catch {
            hi = mid;
          }
        }
        volume = Math.floor(lo * 10) / 10;
        if (volume < 0.1) {
          reasons.add(`${plant}: ${(error as Error).message}`);
          continue;
        }
        try {
          s = schedule(volume);
        } catch {
          continue;
        }
      }
      let ship = [
        addDays(o.requested, -lastMile),
        addDays(month + "-01", upstream),
        addDays(o.releaseDate || month + "-01", upstream),
        addDays(s.ready, 1 + upstream),
      ]
        .sort()
        .at(-1)!;
      // Finite daily dispatch ledger on every edge of the selected path.
      for (
        let day = 0;
        day < 366 && ship <= "2027-12-31";
        day++, ship = addDays(ship, 1)
      ) {
        const actual = getQuota(
          d,
          temp,
          monthOf(ship),
          plant,
          o.item,
          o.segment,
        );
        if (!actual || quotaRemaining(temp, actual) + EPS < volume) break;
        const traffic = temp.orders
          .filter((x) => x.status === "CONFIRMED" || x.status === "SHIPPED")
          .flatMap((x) =>
            x.item === o.item
              ? x.lines.filter((l) => (l.forecast || l.promised) === ship)
              : [],
          );
        const hasRoom = laneIds.every((id) => {
          const lane = d.tlane_prod.find((l) => l.lane === id)!;
          return (
            sum(
              traffic.filter((l) =>
                l.path.some(
                  (p, i) =>
                    p === lane.from_loc && l.path[i + 1] === lane.to_loc,
                ),
              ),
              (l) => l.qty,
            ) +
              volume <=
            num(d.shipqty_constraints.find((c) => c.lane === id)?.max_per_day) +
              EPS
          );
        });
        const warehouseRoom = path
          .filter((loc) => loc.startsWith("W_"))
          .every((loc) => {
            const unit = d.item.find((i) => i.item === o.item)?.baseuom;
            const wh = d.warehouse_limits.find(
              (r) => r.loc === loc && r.uom === unit,
            );
            const other = sum(
              temp.orders.filter(
                (x) => x.status === "CONFIRMED" || x.status === "SHIPPED",
              ),
              (x) =>
                d.item.find((i) => i.item === x.item)?.baseuom === unit
                  ? sum(
                      x.lines.filter(
                        (l) =>
                          (l.forecast || l.promised) === ship &&
                          l.path.includes(loc),
                      ),
                      (l) => l.qty,
                    )
                  : 0,
            );
            return !wh || other + volume <= num(wh.max_throughput_day) + EPS;
          });
        if (!hasRoom || !warehouseRoom) continue;
        return {
          line: {
            id: batch,
            plant,
            qty: round(volume),
            ready: s.ready,
            promised: ship,
            forecast: ship,
            source: s.operations.length
              ? s.reservations.some((r) => r.loc === plant + "_FG")
                ? "MIXED"
                : "PRODUCTION"
              : "STOCK",
            productionQty: Math.min(
              volume,
              sum(
                s.outputs.filter((output) => output.item === o.item),
                (output) => output.allocated,
              ),
            ),
            sourceLoc: plant + "_FG",
            delivery: addDays(ship, lastMile),
            dispatchLoc: path.at(-2),
            batch,
            quotaKey: actual.key,
            path,
            shipped: 0,
            cause:
              ship > o.requested
                ? "Нет свободного выпуска / отгрузки к запрошенной дате"
                : "",
          },
          ops: s.operations,
          reservations: s.reservations,
          flows: s.flows,
          outputs: s.outputs,
        };
      }
    }
    reasons.add(
      `${plant}: недостаточно квоты или нет свободного выпуска / отгрузки в горизонте 2027`,
    );
  }
  function allocate(plants: string[]): Offer {
    const out = {
      ...template,
      lines: [] as PromiseLine[],
      operations: [] as Operation[],
      reservations: [] as Reservation[],
      reasons: [] as string[],
      supplyFlows: [] as NonNullable<Offer["supplyFlows"]>,
      productionOutputs: [] as NonNullable<Offer["productionOutputs"]>,
    };
    const temp: Workspace = {
      ...w,
      orders: w.orders.filter((x) => x.id !== o.id),
      operations: [...w.operations.filter((x) => x.order !== o.id)],
      reservations: [...w.reservations.filter((x) => x.order !== o.id)],
    };
    let left = o.qty;
    for (let i = 0; i < 80 && left > 0.05; i++) {
      const candidates = plants
        .map((p) => candidate(temp, p, left, i + 1))
        .filter((x): x is Candidate => Boolean(x));
      candidates.sort(
        (a, b) =>
          a.line.promised.localeCompare(b.line.promised) ||
          sum(a.ops, (o) => o.transitionCost || 0) -
            sum(b.ops, (o) => o.transitionCost || 0) ||
          a.line.plant.localeCompare(b.line.plant),
      );
      const chosen = candidates[0];
      if (!chosen) break;
      out.lines.push(chosen.line);
      out.operations.push(...chosen.ops);
      out.reservations.push(...chosen.reservations);
      out.supplyFlows.push(...chosen.flows);
      out.productionOutputs.push(...chosen.outputs);
      temp.operations.push(...chosen.ops);
      temp.reservations.push(...chosen.reservations);
      temp.orders = temp.orders
        .filter((x) => x.id !== o.id)
        .concat({ ...o, status: "CONFIRMED", lines: out.lines });
      left = round(left - chosen.line.qty);
      if (!o.split) break;
    }
    out.complete = left < 0.05;
    if (!out.complete)
      out.reasons = [
        !o.split
          ? "Клиент запретил дробление: нет полной поставки на одной площадке"
          : `Не покрыто ${fmtQty(left)} из ${fmtQty(o.qty)}`,
        ...reasons,
      ];
    return out;
  }
  if (o.multiplant) return allocate(allowed);
  const singlePlantOffers = allowed.map((p) => allocate([p]));
  singlePlantOffers.sort(
    (a, b) =>
      Number(b.complete) - Number(a.complete) ||
      (a.lines.at(-1)?.promised || "9999").localeCompare(
        b.lines.at(-1)?.promised || "9999",
      ),
  );
  return (
    singlePlantOffers[0] || {
      ...template,
      reasons: ["Нет допущенных площадок"],
    }
  );
}
function fmtQty(q: number) {
  return q.toFixed(1);
}
