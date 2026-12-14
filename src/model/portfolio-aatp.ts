import { releaseCampaignAssignments } from "./campaign-acceptance";
import { isApproved } from "./presentation";
import { confirmOffer, offerOrder } from "./orders";
import { monthlySchedulingData, configuredData } from "./business-data";
import { defaultMarginTarget } from "./demand-economics";
import { orderOTIF } from "./order-service";
import { sum, type Data, type Workspace, type Order } from "./types";
import { monthlyCovered } from "./ibp-confirmation";
/** Release only provisional forecast ledgers, never accepted orders or fixed history. */
export function releaseProvisionalForecast(original: Workspace): Workspace {
  const w = structuredClone(original);
  if (w.approvedCampaignCalendar) return w;
  const committed = new Set(
    w.orders
      .filter((o) => o.status === "CONFIRMED" || o.status === "SHIPPED")
      .map((o) => o.id),
  );
  // Monthly forecast campaigns are provisional: do not reserve them a second time as customer orders.
  w.operations = w.operations.filter((o) => o.fixed || committed.has(o.order));
  const fixedBatches = new Set(w.operations.map((o) => o.batch));
  w.reservations = w.reservations.filter(
    (r) => committed.has(r.order) || fixedBatches.has(r.line),
  );
  w.campaigns = w.campaigns?.filter((c) => fixedBatches.has(c.id));
  w.productionOutputs = w.productionOutputs?.filter((o) =>
    fixedBatches.has(o.batch),
  );
  w.supplyFlows = w.supplyFlows?.filter((o) => fixedBatches.has(o.batch));
  w.reconciliation = [];
  w.campaignDispatch = [];
  for (const p of Object.values(w.campaignPrograms || {}))
    if (p.status === "scheduled") p.status = "stale";
  return w;
}
/** Atomic worker transaction. Review proposals never reserve stock, quota or hours. */
export function runPortfolioAATP(d: Data, original: Workspace): Workspace {
  if (!isApproved(original))
    throw new Error("Сначала утвердите действующий месячный план IBP");
  const options = portfolioAATPOptions(d, original);
  let w = releaseProvisionalForecast(original);
  const input = configuredData(d, w.config),
    target = options.minimumMargin,
    windowDays = options.expandWindow ? options.toleranceDays : 7;
  const ranked = w.orders
    .filter((o) => o.status === "REQUEST")
    .sort(
      (a, b) =>
        a.requested.localeCompare(b.requested) || a.id.localeCompare(b.id),
    );
  let accepted = 0,
    review = 0;
  for (const initial of ranked) {
    let o = w.orders.find((o) => o.id === initial.id)!;
    delete o.aatpProposal;
    delete o.reviewReasons;
    const reasons: string[] = [];
    if (monthlyCovered(o) + 0.05 < o.qty)
      reasons.push("Не полностью обеспечен утверждённым IBP");
    if (reasons.length) {
      o.reviewReasons = reasons;
      review++;
      continue;
    }
    const dated = monthlySchedulingData(input, w, o.requested.slice(0, 7));
    const offer = offerOrder(dated, w, o, w.mode);
    if (!offer.complete) reasons.push(...offer.reasons);
    const forecast = { ...o, lines: offer.lines };
    if (offer.complete && !orderOTIF(input, forecast, windowDays).good)
      reasons.push(
        windowDays === 7
          ? "Поставка вне окна OTIF ±7 дней"
          : `Поставка вне допуска автоподтверждения ±${windowDays} дней`,
      );
    // Value the proposed plants and quantities, not a profitable unrelated network average.
    let revenue = 0,
      margin = 0,
      economicCoverage = 0;
    for (const line of offer.lines) {
      const aa = w.plan!.allocations.filter(
        (a) =>
          a.item === o.item &&
          a.customer === o.customer &&
          a.segment === o.segment &&
          a.plant === line.plant &&
          a.month === o.requested.slice(0, 7),
      );
      const qty = sum(aa, (a) => a.qty);
      if (qty <= 0) continue;
      revenue += (sum(aa, (a) => a.cost + a.margin) / qty) * line.qty;
      margin += (sum(aa, (a) => a.margin) / qty) * line.qty;
      economicCoverage += line.qty;
    }
    const rate =
      revenue > 0 && economicCoverage + 0.05 >= o.qty
        ? (100 * margin) / revenue
        : null;
    if (rate === null || rate + 1e-6 < target)
      reasons.push(
        `Маржинальность ${rate === null ? "не рассчитана" : rate.toFixed(1) + "%"} ниже цели ${target.toFixed(1)}%`,
      );
    if (!reasons.length) {
      try {
        w = confirmOffer(dated, w, o, offer, "AUTO");
        o = w.orders.find((x) => x.id === initial.id)!;
        o.confirmation!.acceptanceWindowDays = windowDays;
        o.confirmation!.minimumMargin = target;
        delete o.reviewReasons;
        delete o.aatpProposal;
        accepted++;
      } catch (e) {
        reasons.push((e as Error).message);
      }
    }
    if (reasons.length) {
      o.reviewReasons = [...new Set(reasons)];
      o.aatpProposal = offer;
      review++;
    }
  }
  w.journal.push({
    date: new Date().toISOString(),
    action: "AATP всего портфеля",
    detail: `Подтверждено ${accepted}; требуется решение ${review}. Цель МД ${target.toFixed(1)}%. Допуск автоподтверждения ±${windowDays} дней; стандартный OTIF ±7 дней не изменён. Неисполненные предложения не резервируют обеспечение.`,
  });
  w.revision++;
  return w;
}
/** Only remaining obligations are released; shipped quantities and fixed history survive. */
export function resetConfirmations(
  original: Workspace,
  all = false,
): Workspace {
  const w = structuredClone(original),
    released = new Set<string>(),
    shippedBatches = new Set(
      w.orders.flatMap((o) =>
        o.lines.filter((l) => l.shipped > 0).map((l) => l.batch),
      ),
    );
  for (const o of w.orders) {
    delete o.reviewReasons;
    delete o.aatpProposal;
    if (all) delete o.ibpCoverage;
    if (o.status === "REQUEST") delete o.confirmation;
    if (o.status !== "CONFIRMED") continue;
    const shipped = sum(o.lines, (l) => l.shipped);
    released.add(o.id);
    if (shipped > 0) {
      const originalQty = o.qty,
        coverage = structuredClone(o.ibpCoverage || []);
      const remainder = o.qty - shipped;
      o.lines = o.lines
        .filter((l) => l.shipped > 0)
        .map((l) => ({ ...l, qty: l.shipped }));
      o.qty = shipped;
      o.status = "SHIPPED";
      if (!all)
        o.ibpCoverage = coverage.map((l) => ({
          ...l,
          qty: (l.qty * shipped) / originalQty,
        }));
      if (remainder > 0.001) {
        const id = o.id + "-ОСТ-" + w.revision;
        if (!w.orders.some((x) => x.id === id))
          w.orders.push({
            ...structuredClone(o),
            id,
            qty: remainder,
            status: "REQUEST",
            confirmation: undefined,
            lines: [],
            ibpCoverage: all
              ? undefined
              : coverage.map((l) => ({
                  ...l,
                  qty: (l.qty * remainder) / originalQty,
                })),
            originalPromise: o.originalPromise,
          });
      }
    } else {
      o.status = "REQUEST";
      delete o.confirmation;
      o.lines = [];
      o.revision++;
    }
  }
  const removedBatches = new Set(
    w.operations
      .filter(
        (o) =>
          released.has(o.order) && !o.fixed && !shippedBatches.has(o.batch),
      )
      .map((o) => o.batch),
  );
  w.operations = w.operations.filter(
    (o) => !released.has(o.order) || o.fixed || shippedBatches.has(o.batch),
  );
  const retained = new Set(w.operations.map((o) => o.batch));
  w.reservations = w.reservations.filter(
    (r) =>
      !released.has(r.order) ||
      retained.has(r.line) ||
      shippedBatches.has(r.line),
  );
  w.campaigns = w.campaigns?.filter(
    (c) => !released.has(c.orderId) || retained.has(c.id),
  );
  if (w.approvedCampaignCalendar) releaseCampaignAssignments(w);
  else
    for (const p of Object.values(w.campaignPrograms || {})) p.status = "stale";
  w.productionOutputs = w.productionOutputs?.filter(
    (o) => !removedBatches.has(o.batch) || retained.has(o.batch),
  );
  w.supplyFlows = w.supplyFlows?.filter(
    (o) => !removedBatches.has(o.batch) || retained.has(o.batch),
  );
  if (!w.approvedCampaignCalendar) w.reconciliation = [];
  w.campaignDispatch = [];
  if (all) {
    delete w.approvedCalculation;
    w.confirmationsRevoked = true;
  }
  w.revision++;
  w.journal.push({
    date: new Date().toISOString(),
    action: all ? "Снять все подтверждения" : "Снять календарные подтверждения",
    detail: `Освобождены неисполненные обязательства ${released.size} заказов. История публикаций и исполненные отгрузки сохранены.`,
  });
  return w;
}

/** Run criteria are version-local, not IBP parameters and not a new OTIF definition. */
export function portfolioAATPOptions(d: Data, w: Workspace) {
  const options = w.portfolioAATP || {
    minimumMargin: defaultMarginTarget(d),
    expandWindow: false,
    toleranceDays: 10,
  };
  if (
    !Number.isFinite(options.minimumMargin) ||
    options.minimumMargin < 0 ||
    options.minimumMargin > 100
  )
    throw new Error("Минимальная маржинальность AATP должна быть от 0 до 100%");
  if (
    options.expandWindow &&
    (!Number.isInteger(options.toleranceDays) ||
      options.toleranceDays < 7 ||
      options.toleranceDays > 31)
  )
    throw new Error("Допуск AATP должен быть целым числом от 7 до 31 дня");
  return { ...options };
}
