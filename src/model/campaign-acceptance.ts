import {
  getQuota,
  quotaRemaining,
  deliveryPath,
  earliestDispatch,
} from "./orders";
import { transitDays } from "./order-service";
import { programFingerprint, takeAssignments } from "./campaign-planning";
import { isApproved } from "./presentation";
import {
  addDays,
  EPS,
  round,
  sum,
  type Data,
  type Workspace,
  type Order,
  type Offer,
  type PromiseLine,
} from "./types";

/** Allocate existing finite-capacity output. Never schedule or reserve production twice. */
export function offerCampaignOutput(
  d: Data,
  w: Workspace,
  o: Order,
  template: Offer,
): Offer {
  if (!isApproved(w))
    return {
      ...template,
      reasons: ["Сначала утвердите действующий IBP и календарь кампаний"],
    };
  if (!o.split) {
    // No split means one dispatch/date/site, not one technological transfer lot.
    // Several production lot lines can feed that same indivisible delivery.
    const proposal = offerCampaignOutput(
      d,
      w,
      { ...o, split: true, multiplant: false },
      template,
    );
    if (!proposal.complete || !proposal.lines.length) return proposal;
    const first = proposal.lines[0];
    const lastMile = transitDays(d, first.path.slice(-2), o.item);
    const earliest = proposal.lines
      .map((l) => l.promised)
      .sort()
      .at(-1)!;
    for (let day = earliest; day <= "2027-12-31"; day = addDays(day, 1)) {
      const q = getQuota(d, w, day.slice(0, 7), first.plant, o.item, o.segment);
      if (!q || quotaRemaining(w, q) + EPS < o.qty) continue;
      if (earliestDispatch(d, w, o, { ...first, qty: o.qty }, day) !== day)
        continue;
      return {
        ...proposal,
        lines: proposal.lines.map((l) => ({
          ...l,
          promised: day,
          forecast: day,
          delivery: addDays(day, lastMile),
          quotaKey: q.key,
        })),
      };
    }
    return {
      ...proposal,
      complete: false,
      reasons: ["Нет единого окна полной отгрузки: дробление заказа запрещено"],
    };
  }
  const lots = (w.campaigns || [])
    .filter(
      (c) =>
        c.item === o.item &&
        c.scheduled > EPS &&
        c.ready &&
        w.campaignPrograms?.[c.month]?.campaigns.some(
          (g) =>
            g.id === c.planningId && g.startFrom === (o.startFrom || "veneer"),
        ) &&
        d.production_version.some(
          (v) =>
            v.item === o.item &&
            v.loc === c.plant &&
            d.availability.some(
              (a) =>
                a.scenario === w.scenario &&
                a.prodsource === v.prodsource &&
                a.enabled === "1",
            ),
        ),
    )
    .sort((a, b) => a.ready.localeCompare(b.ready) || a.id.localeCompare(b.id));
  function allocate(plant?: string): Offer {
    const out: Offer = {
      ...template,
      lines: [],
      operations: [],
      reservations: [],
      reasons: [],
    };
    const temp = { ...w, orders: w.orders.filter((x) => x.id !== o.id) };
    let left = o.qty;
    for (const c of lots.filter((c) => !plant || c.plant === plant)) {
      const free = Math.min(
        c.scheduled,
        sum(
          (c.assignments || []).filter((a) => a.kind === "forecast"),
          (a) => a.qty,
        ),
      );
      const path = deliveryPath(d, c.plant, o.customer, o.item);
      if (!path.length || free < EPS) continue;
      const lastMile = transitDays(d, path.slice(-2), o.item),
        upstream = transitDays(d, path.slice(0, -1), o.item);
      const earliest = [
        addDays(o.requested, -lastMile),
        addDays(c.ready, 1 + upstream),
        addDays(o.releaseDate || c.month + "-01", upstream),
      ]
        .sort()
        .at(-1)!;
      const laneLimit = Math.min(
        ...path.slice(0, -1).map((loc, i) => {
          const lane = d.tlane_prod.find(
            (l) =>
              l.from_loc === loc &&
              l.to_loc === path[i + 1] &&
              l.item === o.item,
          );
          return (
            Number(
              d.shipqty_constraints.find((r) => r.lane === lane?.lane)
                ?.max_per_day,
            ) || 0
          );
        }),
      );
      let remaining = free;
      while (remaining > EPS && left > EPS) {
        const maxQty = o.split ? Math.min(left, remaining, laneLimit) : left;
        if (
          maxQty > remaining + EPS ||
          maxQty > laneLimit + EPS ||
          maxQty < EPS
        )
          break;
        let chosen: PromiseLine | undefined;
        for (let day = earliest; day <= "2027-12-31"; day = addDays(day, 1)) {
          const q = getQuota(
            d,
            temp,
            day.slice(0, 7),
            c.plant,
            o.item,
            o.segment,
          );
          if (!q) continue;
          const qty = o.split
            ? Math.min(maxQty, quotaRemaining(temp, q))
            : maxQty;
          if (qty < EPS || qty > quotaRemaining(temp, q) + EPS) continue;
          const line: PromiseLine = {
            id: `${o.id}-CAM-${out.lines.length + 1}`,
            plant: c.plant,
            qty: round(qty),
            productionQty: round(qty),
            ready: c.ready,
            promised: day,
            forecast: day,
            source: "PRODUCTION",
            batch: c.id,
            quotaKey: q.key,
            path,
            shipped: 0,
            cause: "",
            sourceLoc: c.plant + "_FG",
            dispatchLoc: path.at(-2),
            delivery: addDays(day, lastMile),
          };
          const ship = earliestDispatch(d, temp, o, line, day);
          if (ship !== day) continue;
          chosen = line;
          break;
        }
        if (!chosen) break;
        out.lines.push(chosen);
        left = round(left - chosen.qty);
        remaining = round(remaining - chosen.qty);
        temp.orders = temp.orders
          .filter((x) => x.id !== o.id)
          .concat({ ...o, status: "CONFIRMED", lines: out.lines });
        if (!o.split) break;
      }
      if (left <= EPS || (!o.split && out.lines.length)) break;
    }
    out.complete = left <= EPS;
    if (!out.complete)
      out.reasons = [
        `Нет свободного размещённого объёма подходящих кампаний: не обеспечено ${round(left)}. Создайте / разместите кампанию или согласуйте изменение IBP.`,
      ];
    return out;
  }
  if (o.multiplant) return allocate();
  return (
    [...new Set(lots.map((c) => c.plant))]
      .map((p) => allocate(p))
      .sort(
        (a, b) =>
          Number(b.complete) - Number(a.complete) ||
          (a.lines.at(-1)?.promised || "9999").localeCompare(
            b.lines.at(-1)?.promised || "9999",
          ),
      )[0] || allocate()
  );
}

export function assignCampaignOutput(
  w: Workspace,
  o: Order,
  lines: PromiseLine[],
) {
  for (const l of lines) {
    const lot = w.campaigns?.find((c) => c.id === l.batch);
    const p = lot && w.campaignPrograms?.[lot.month];
    const g = p?.campaigns.find((c) => c.id === lot?.planningId);
    if (!lot || !p || !g) throw new Error("Кампания больше не доступна");
    const free = (lot.assignments || []).filter((a) => a.kind === "forecast");
    if (sum(free, (a) => a.qty) + EPS < l.qty)
      throw new Error("Свободный объём кампании изменился");
    const consumed = takeAssignments(free, 0, l.qty);
    const needId = "ПВ-" + l.id;
    const a = {
      needId,
      kind: "order" as const,
      orderId: o.id,
      lineId: l.id,
      qty: l.qty,
      due: l.promised,
    };
    lot.assignments = [
      ...(lot.assignments || []).filter((a) => a.kind === "order"),
      ...takeAssignments(free, l.qty, Infinity),
      a,
    ];
    lot.kind = "order";
    for (const used of consumed) {
      let left = used.qty;
      for (const old of g.assignments.filter(
        (a) => a.kind === "forecast" && a.needId === used.needId,
      )) {
        const q = Math.min(left, old.qty);
        old.qty = round(old.qty - q);
        left = round(left - q);
      }
    }
    g.assignments = g.assignments.filter((a) => a.qty > EPS).concat(a);
    p.needs.push({
      ...a,
      id: needId,
      month: p.month,
      plant: g.plant,
      item: g.item,
      unit: g.unit,
    });
    p.fingerprint = programFingerprint(w, p.month);
  }
}

/** Return only unexecuted allocations to forecast; calendar and physical ledgers stay intact. */
export function releaseCampaignAssignments(w: Workspace) {
  for (const p of Object.values(w.campaignPrograms || {})) {
    for (const g of p.campaigns) {
      for (const c of (w.campaigns || []).filter(
        (c) => c.planningId === g.id,
      )) {
        c.assignments = (c.assignments || []).flatMap((a) => {
          if (a.kind !== "order") return [a];
          const o = w.orders.find((o) => o.id === a.orderId),
            l = o?.lines.find((l) => l.id === a.lineId);
          const retained =
            o && (o.status === "CONFIRMED" || o.status === "SHIPPED")
              ? Math.min(a.qty, l?.qty || 0)
              : 0;
          const free = a.qty - retained;
          if (free < EPS) return [a];
          const needId = `ПВ-${g.id}-FREE`;
          if (!p.needs.some((n) => n.id === needId))
            p.needs.push({
              id: needId,
              month: p.month,
              plant: g.plant,
              item: g.item,
              unit: g.unit,
              kind: "forecast",
              orderId: "",
              lineId: "",
              qty: g.qty,
              due: p.month + "-28",
            });
          return [
            ...(retained > EPS ? [{ ...a, qty: retained }] : []),
            {
              ...a,
              needId,
              kind: "forecast" as const,
              orderId: "",
              lineId: "",
              qty: free,
            },
          ];
        });
        c.kind = c.assignments.some((a) => a.kind === "order")
          ? "order"
          : "forecast";
      }
      const lots = (w.campaigns || []).filter((c) => c.planningId === g.id);
      if (lots.length) g.assignments = lots.flatMap((c) => c.assignments || []);
    }
    p.fingerprint = programFingerprint(w, p.month);
  }
}
