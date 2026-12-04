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
  const next = structuredClone(w),
    configured = configuredData(d, w.config);
  delete next.approvedCalculation;
  delete next.needsRecalculation;
  if (next.meta) next.meta.parameters = structuredClone(next.config);
  next.plan = businessEconomics(
    configured,
    calculateIBP(configured, w.config, w.orders),
    w.config,
  );
  const errors = checkPlan(next.plan);
  if (errors.length) throw new Error(errors.slice(0, 5).join("; "));
  for (const p of Object.values(next.campaignPrograms || {}))
    p.status = "stale";
  for (const p of next.productionOrders || []) p.status = "STALE";
  next.productionOutputs = [];
  next.supplyFlows = [];
  next.stageCampaigns = [];
  next.campaignEconomics = [];
  next.planningIssues = [];
  delete next.planningImpact;
  next.operations = [];
  next.reservations = [];
  next.campaigns = [];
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
export function initialBusiness(d: Data): Workspace {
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
    parent: "Исходные учебные данные",
    createdAt: "2026-12-03T09:00:00Z",
    parameters: structuredClone(w.config),
  };
  seedReferenceRequests(d, w);
  formAllPrograms(configuredData(d, w.config), w);
  applyReferenceForecast(configuredData(d, w.config), w);
  return w;
}
