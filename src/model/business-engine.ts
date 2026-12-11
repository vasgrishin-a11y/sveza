import { unconfirmedShortageCaps, type ShortageSlice } from "./shortage-scope";
import { applyDemoRequestProfile } from "./demo-orders";
import { completeExternalDemand } from "./full-demand";
import { TECHNOLOGY_REVISION } from "./processes";
import { demandMargin, defaultMarginTarget } from "./demand-economics";
import {
  applyShortageActions,
  marginalScores,
  recordShortageDecision,
  shortageProposals,
} from "./decisions";
import {
  seedReferenceRequests,
  applyReferenceForecast,
} from "./reference-forecast";
import { forecastPromises } from "./order-service";
import { formAllPrograms } from "./campaign-planning";
import { defaultSettings } from "./settings";
import { type Data, type Workspace, type Config, defaults } from "./types";
import { calculateIBP, checkPlan } from "./ibp";
import { configuredData } from "./business-data";
import { businessEconomics } from "./economics";
import { createWorkspace, publishPlan } from "./orders";
import { seedPortfolio, buildCampaigns } from "./campaigns";
export function calculateBusiness(d: Data, w: Workspace): Workspace {
  const next = structuredClone(w);
  if ((w.config.technologyRevision || 0) < 16) applyDemoRequestProfile(d, next);
  next.config.technologyRevision = TECHNOLOGY_REVISION;
  if (next.config.demoRevision && next.config.inventoryRecovery === undefined)
    next.config.inventoryRecovery = true;
  const configured = configuredData(d, next.config);
  delete next.approvedCalculation;
  delete next.needsRecalculation;
  if (next.meta) next.meta.parameters = structuredClone(next.config);
  next.plan = businessEconomics(
    configured,
    calculateIBP(configured, structuredClone(next.config), next.orders),
    next.config,
  );
  completeExternalDemand(configured, next.plan);
  const errors = checkPlan(next.plan);
  if (errors.length) throw new Error(errors.slice(0, 5).join("; "));
  for (const p of Object.values(next.campaignPrograms || {}))
    p.status = "stale";
  for (const p of next.productionOrders || []) p.status = "STALE";
  // Monthly input migration must not erase executed shipments or fixed calendar history.
  const committed = new Set(
    next.orders
      .filter((o) => o.status === "CONFIRMED" || o.status === "SHIPPED")
      .map((o) => o.id),
  );
  const shippedBatches = new Set(
    next.orders.flatMap((o) =>
      o.status === "SHIPPED"
        ? o.lines.map((l) => l.batch)
        : o.lines.filter((l) => l.shipped > 0).map((l) => l.batch),
    ),
  );
  next.operations = next.operations.filter(
    (o) => o.fixed || committed.has(o.order) || shippedBatches.has(o.batch),
  );
  const retained = new Set(next.operations.map((o) => o.batch));
  next.productionOutputs = next.productionOutputs?.filter((o) =>
    retained.has(o.batch),
  );
  next.supplyFlows = next.supplyFlows?.filter((o) => retained.has(o.batch));
  next.stageCampaigns = [];
  next.campaignEconomics = [];
  next.planningIssues = [];
  delete next.planningImpact;
  next.reservations = next.reservations.filter(
    (r) => committed.has(r.order) || retained.has(r.line),
  );
  next.campaigns = next.campaigns?.filter((c) => retained.has(c.id));
  next.reconciliation = [];
  next.campaignDispatch = [];
  next.calculatedAt = new Date().toISOString();
  if (w.config.demoRevision) {
    formAllPrograms(configured, next);
    forecastPromises(configured, next);
    applyReferenceForecast(configured, next);
  }
  return next;
}
export function initialBusiness(
  d: Data,
  seedLegacyCommitments = false,
): Workspace {
  let w = createWorkspace(d, "BASE");
  w.config = {
    ...defaults("BASE"),
    month: "2027-01",
    horizon: "year",
    name: "Согласованный план",
    priceFactor: 1,
    supplyFactor: 1,
    logisticsFactor: 1,
    productionFactor: 1,
    holdingFactor: 1,
    energyFactor: 1,
  };
  w.config = {
    ...w.config,
    scenario: "TM_RESTART",
    settings: defaultSettings(),
    demoRevision: 9,
    inventoryRecovery: true,
    name: "Базовая",
  };
  w.scenario = "TM_RESTART";
  w.orders = [];
  w = calculateBusiness(d, w);
  w = publishPlan(d, w, w.plan!, false);
  w.versions.at(-1)!.bootstrap = true;
  delete w.approvedCalculation;
  seedPortfolio(d, w);
  for (const o of w.orders) o.startFrom = "veneer";
  forecastPromises(configuredData(d, w.config), w, true);
  for (const o of w.orders)
    for (const l of o.lines)
      if (l.id.endsWith("-MAKE")) {
        const base = o.lines.find((x) => x.id === l.id.slice(0, -5))!;
        l.ready = base.ready;
        l.forecast = base.forecast;
        l.delivery = base.delivery;
        l.promised = base.promised;
        l.baselineShip = base.baselineShip;
        l.sourceLoc = l.path.at(-2) || l.plant + "_FG";
      }
  w.meta = {
    editionId: "ED-2027-01",
    editionName: "Январский цикл 2027",
    caseId: "CASE-BASE",
    caseName: "Базовая",
    parent: "Исходные Демо-данные",
    createdAt: "2026-12-03T09:00:00Z",
    parameters: structuredClone(w.config),
  };
  seedReferenceRequests(d, w);
  if (!seedLegacyCommitments)
    for (const o of w.orders) {
      o.status = "REQUEST";
      o.lines = [];
      delete o.originalPromise;
      delete o.ibpCoverage;
    }
  if (!seedLegacyCommitments) applyDemoRequestProfile(d, w, true);
  formAllPrograms(configuredData(d, w.config), w);
  applyReferenceForecast(configuredData(d, w.config), w);
  return w;
}

/** Greedy feasible marginal-income search plus baseline safeguard. Not an exact MILP optimum. */
export function optimizeShortage(
  d: Data,
  w: Workspace,
  slice?: ShortageSlice,
): Workspace {
  const caps =
    w.shortageScope === "unconfirmed"
      ? unconfirmedShortageCaps(d, w, slice)
      : undefined;
  const selection = new Set(caps ? caps.keys() : w.shortageSelection || []);
  if (!selection.size)
    throw new Error(
      caps
        ? "В выбранном периоде и срезе нет непокрытых неподтверждённых заказов"
        : "Отметьте строки непокрытого спроса для автоподбора",
    );
  const target = w.shortageTarget ?? defaultMarginTarget(d);
  if (!Number.isFinite(target) || target < 0 || target > 100)
    throw new Error("Целевая маржинальность должна быть от 0 до 100%");
  const key = (r: NonNullable<Workspace["plan"]>["demand"][number]) =>
    r.month + "|" + r.id;
  const selected = w.plan!.demand.filter(
    (r) => selection.has(key(r)) && r.requested - r.covered > 0.05,
  );
  if (!selected.length)
    throw new Error("В выбранных строках нет непокрытого спроса");
  const proposals = selected.flatMap((r) =>
    shortageProposals(r, w.shortageActions),
  );
  const retained = (w.shortageActions || []).filter(
    (id) => !selected.some((r) => id.startsWith(key(r) + "|")),
  );
  const scores = Object.fromEntries(
    Object.entries(marginalScores(w)).filter(([id]) => selection.has(id)),
  );
  const initialScore = selected.reduce((n, r) => n + demandMargin(r), 0);
  let best = w,
    bestScore = initialScore;
  for (const kinds of [
    ["priority"],
    ["priority", "logistics"],
    ["priority", "capacity", "production", "material"],
    ["priority", "logistics", "capacity", "production", "material"],
  ]) {
    const candidate = structuredClone(w);
    candidate.shortageActions = [
      ...retained,
      ...proposals.filter((a) => kinds.includes(a.kind)).map((a) => a.id),
    ];
    candidate.config.marginScores = scores;
    candidate.config.demandAcceptanceCaps = Object.fromEntries(
      w
        .plan!.demand.filter((r) => !selection.has(key(r)) || caps?.has(key(r)))
        .map((r) => [key(r), caps?.get(key(r)) ?? r.covered]),
    );
    const input = applyShortageActions(d, candidate),
      configured = configuredData(d, input.config);
    const plan = businessEconomics(
      configured,
      calculateIBP(configured, input.config, input.orders),
      input.config,
    );
    if (checkPlan(plan).length || plan.margin < w.plan!.margin - 0.01) continue;
    // New acceptance must not displace previously covered unrelated demand or lower its MD.
    if (
      plan.demand.some(
        (r) =>
          !selection.has(key(r)) &&
          w.plan!.demand.some(
            (b) =>
              key(b) === key(r) &&
              (r.covered < b.covered - 0.05 ||
                demandMargin(r) < demandMargin(b) - 0.01),
          ),
      )
    )
      continue;
    const evaluated = plan.demand.filter((r) => selection.has(key(r)));
    if (
      evaluated.some((r) => {
        const b = w.plan!.demand.find((b) => key(b) === key(r))!;
        const extra = r.covered - b.covered,
          revenue =
            r.allocations.reduce((n, a) => n + a.cost + a.margin, 0) -
            b.allocations.reduce((n, a) => n + a.cost + a.margin, 0);
        return (
          extra < -0.05 ||
          (caps?.has(key(r)) && r.covered > caps.get(key(r))! + 0.05) ||
          (extra > 0.05 &&
            (revenue <= 0 ||
              (100 * (demandMargin(r) - demandMargin(b))) / revenue <
                target - 1e-6))
        );
      })
    )
      continue;
    const score = evaluated.reduce((n, r) => n + demandMargin(r), 0);
    if (score > bestScore + 0.01) {
      input.plan = plan;
      best = input;
      bestScore = score;
    }
  }
  const next = best === w ? structuredClone(w) : calculateBusiness(d, best);
  // Monthly assumption search must not rewrite existing promises or execution history,
  // including forecast fields refreshed by calculateBusiness's demo/calendar helpers.
  const protectedOrders = new Map(
    w.orders
      .filter(
        (o) =>
          o.status === "CONFIRMED" ||
          o.status === "SHIPPED" ||
          o.lines.some((l) => l.shipped > 0),
      )
      .map((o) => [o.id, o]),
  );
  next.orders = next.orders.map((o) =>
    protectedOrders.has(o.id) ? structuredClone(protectedOrders.get(o.id)!) : o,
  );
  delete next.config.demandAcceptanceCaps;
  if (next.plan) delete next.plan.config.demandAcceptanceCaps;
  recordShortageDecision(next);
  next.shortageDecision = next.shortageDecision!.filter((r) =>
    selection.has(r.month + "|" + r.id),
  );
  next.journal.at(-1)!.detail +=
    ` Автоподбор (${caps ? "все неподтверждённые заказы в выбранном периоде и срезе" : "по выбору пользователя"}) ${selection.size} строк; минимальная маржинальность дополнительного объёма ${target}%. ` +
    (best === w
      ? "Улучшения нет: сохранено исходное распределение."
      : "Выбран лучший допустимый набор из 4; глобальный оптимум не гарантируется.");
  return next;
}

/** Mutates only a cloned current version; caller publishes nothing automatically. */
export function coverAllDemand(d: Data, w: Workspace): Workspace {
  const candidate = structuredClone(w);
  candidate.config.fullDemand = {
    factor: 100,
    origin: "SYNTHETIC_FULL_COVERAGE_V14",
  };
  delete candidate.config.demandAcceptanceCaps;
  candidate.shortageActions = [];
  const next = calculateBusiness(d, candidate);
  if (next.plan!.demand.some((r) => r.requested - r.covered > 0.001))
    throw new Error("Полное покрытие не достигнуто");
  next.journal.push({
    date: new Date().toISOString(),
    action: "Покрыть весь спрос",
    detail: `Текущая версия. Количественные лимиты ×100, технологические ветки не изменены. Внешнее обеспечение ${next.plan!.externalSupply?.length || 0} строк. Δ МД ${(next.plan!.margin - (w.plan?.margin || 0)).toFixed(2)} ₽. Утверждение снято.`,
  });
  return next;
}
