import type {
  CampaignProgram,
  SupplyFlow,
  StageCampaign,
  CampaignProposal,
  CampaignAssignment,
  ProductionOutput,
} from "./campaign-types";
export type Row = Record<string, string>;
export type Data = Record<string, Row[]>;
export type Scenario = "BASE" | "TM_RESTART" | "LAM_OUTAGE";
export type Mode = "network" | "control";
export interface Config {
  inventoryRecovery?: boolean;
  fullDemand?: { factor: number; origin: string };
  technologyRevision?: number;
  demandAcceptanceCaps?: Record<string, number>;
  demandPriority?: string[];
  marginScores?: Record<string, number>;

  settings?: import("./settings").VersionSettings;
  demoRevision?: number;
  horizon?: "month" | "year";
  priceFactor?: number;
  supplyFactor?: number;
  logisticsFactor?: number;
  productionFactor?: number;
  holdingFactor?: number;
  energyFactor?: number;
  prioritySegment?: string;
  scenario: Scenario;
  demandFactor: number;
  capacityFactor: number;
  costFactor: number;
  month: string;
  plant: string;
  group: string;
  veneerFactor: number;
  name: string;
}
export interface PlanRow {
  externalReceipts?: number;
  clearance?: number;
  month: string;
  plant: string;
  item: string;
  group: string;
  unit: string;
  opening: number;
  production: number;
  shipments: number;
  closing: number;
  reference: number;
}
export interface DemandResult {
  id: string;
  month: string;
  item: string;
  customer: string;
  segment: string;
  unit: string;
  requested: number;
  covered: number;
  reason: string;
  allocations: Allocation[];
  constraints?: Constraint[];
}
export interface Constraint {
  kind:
    | "material"
    | "capacity"
    | "production"
    | "logistics"
    | "route"
    | "margin";
  object: string;
  plant: string;
  required: number;
  available: number;
  unit: string;
}
export interface CostBreakdown {
  raw: number;
  finished: number;
  semi: number;
  electricity: number;
  road: number;
  rail: number;
  sea: number;
  holding: number;
  transitions?: number;
}
export interface Allocation {
  costs?: CostBreakdown;
  plant: string;
  qty: number;
  source: string;
  path: string[];
  cost: number;
  margin: number;
  segment: string;
  item: string;
  month: string;
  customer: string;
}
export interface Load {
  month: string;
  plant: string;
  res: string;
  used: number;
  available: number;
}
export interface Material {
  clearance?: number;
  month: string;
  loc: string;
  item: string;
  opening: number;
  receipts: number;
  produced: number;
  consumed: number;
  closing: number;
  unit: string;
}
export interface Plan {
  stockActions?: import("./stock-program").StockAction[];
  externalSupply?: {
    month: string;
    plant: string;
    item: string;
    customer: string;
    qty: number;
    cost: number;
    leadDays: number;
  }[];
  selectedPlants?: string[];
  replenishments?: {
    month: string;
    from: string;
    to: string;
    plant: string;
    item: string;
    qty: number;
  }[];

  loadDetails?: {
    month: string;
    plant: string;
    res: string;
    group: string;
    unit: string;
    used: number;
  }[];
  id: string;
  config: Config;
  rows: PlanRow[];
  demand: DemandResult[];
  loads: Load[];
  materials: Material[];
  allocations: Allocation[];
  margin: number;
  revenue: number;
  warnings: string[];
}
export interface Quota {
  key: string;
  version: string;
  month: string;
  plant: string;
  group: string;
  segment: string;
  limit: number;
  before: number;
}
export interface Order {
  /** Earliest client approval/specification release; not a requested-date rewrite. */
  releaseDate?: string;
  confirmation?: {
    method: "AUTO" | "MANUAL";
    at: string;
    acceptanceWindowDays?: number;
    minimumMargin?: number;
  };
  ibpCoverage?: {
    plant: string;
    qty: number;
    month: string;
    planVersion?: string;
  }[];
  reviewReasons?: string[];
  aatpProposal?: Offer;
  id: string;
  customer: string;
  segment: string;
  item: string;
  qty: number;
  requested: string;
  split: boolean;
  multiplant: boolean;
  status: "REQUEST" | "CONFIRMED" | "CANCELLED" | "SHIPPED";
  lines: PromiseLine[];
  revision: number;
  originalPromise?: string;
  forecastConsumption: boolean;
  startFrom: "veneer" | "log";
}
export interface PromiseLine {
  productionQty?: number;
  dispatchLoc?: string;
  id: string;
  plant: string;
  qty: number;
  baselineShip?: string;
  ready: string;
  promised: string;
  forecast: string;
  source: string;
  batch: string;
  quotaKey: string;
  path: string[];
  shipped: number;
  cause: string;
  sourceLoc?: string;
  delivery?: string;
  feasible?: boolean;
}
export interface Campaign {
  planningId?: string;
  assignments?: CampaignAssignment[];
  id: string;
  month: string;
  plant: string;
  item: string;
  qty: number;
  scheduled: number;
  orderId: string;
  kind: "order" | "forecast";
  ready: string;
  reason: string;
}
export interface Operation {
  campaignLabel?: string;
  baseSetupHours?: number;
  /** Explicit run boundary even when a configured service duration is zero. */
  resourceRunStart?: boolean;
  planningId?: string;
  family?: string;
  transitionHours?: number;
  transitionCost?: number;
  dependencies?: string[];
  id: string;
  batch: string;
  order: string;
  plant: string;
  item: string;
  res: string;
  pool: string;
  name: string;
  start: string;
  end: string;
  qty: number;
  predecessor: string;
  input: string;
  sourceRows: string;
  setup: number;
  rate: number;
  fixed: boolean;
  materialDate: string;
}
export interface Reservation {
  id: string;
  order: string;
  line: string;
  loc: string;
  item: string;
  qty: number;
  source: string;
  date: string;
}
export interface Down {
  id: string;
  plant: string;
  res: string;
  start: string;
  end: string;
  reason: string;
}
export interface Offer {
  supplyFlows?: SupplyFlow[];
  productionOutputs?: ProductionOutput[];
  orderId: string;
  revision: number;
  fingerprint: string;
  lines: PromiseLine[];
  operations: Operation[];
  reservations: Reservation[];
  reasons: string[];
  complete: boolean;
  stateToken: string;
}
export interface Version {
  bootstrap?: boolean;
  id: string;
  name: string;
  plan: Plan;
  quotas: Quota[];
  approvedAt: string;
  overrides: string[];
}
export interface Workspace {
  portfolioAATP?: {
    minimumMargin: number;
    expandWindow: boolean;
    toleranceDays: number;
  };
  confirmationsRevoked?: boolean;
  shortageSelection?: string[];
  shortageScope?: "selection" | "unconfirmed";
  shortageTarget?: number;
  shortageActions?: string[];
  shortageDecision?: {
    month: string;
    id: string;
    accepted: number;
    margin?: number;
    rejected: number;
    unit: string;
  }[];

  planningImpact?: {
    month: string;
    hours: number;
    operations: number;
    beforeGood: number;
    afterGood: number;
    total: number;
    conflicts: number;
  };
  productionOrders?: import("./production-orders").ProductionOrder[];
  planningIssues?: string[];
  needsRecalculation?: boolean;
  approvedCalculation?: string;
  /** Shared monthly program calendar: customer promises allocate its existing output. */
  approvedCampaignCalendar?: boolean;
  campaignPrograms?: Record<string, CampaignProgram>;
  productionOutputs?: ProductionOutput[];
  supplyFlows?: SupplyFlow[];
  stageCampaigns?: StageCampaign[];
  campaignProposals?: CampaignProposal[];
  campaignEconomics?: {
    month: string;
    plant: string;
    item: string;
    cost: number;
    setup: number;
  }[];
  campaignDispatch?: { month: string; key: string; qty: number }[];
  meta?: {
    editionId: string;
    editionName: string;
    caseId: string;
    caseName: string;
    parent: string;
    createdAt: string;
    parameters: Config;
  };
  campaigns?: Campaign[];
  reconciliation?: {
    month: string;
    plant: string;
    item: string;
    planned: number;
    scheduled: number;
    unplaced: number;
    reason: string;
  }[];
  campaignOriginal?: Operation[];
  calculatedAt?: string;
  mode: Mode;
  scenario: Scenario;
  config: Config;
  plan?: Plan;
  versions: Version[];
  orders: Order[];
  operations: Operation[];
  reservations: Reservation[];
  downs: Down[];
  journal: { date: string; action: string; detail: string }[];
  revision: number;
}
export const num = (v: unknown) => Number(v) || 0;
export const sum = <T>(a: T[], f: (r: T) => number) =>
  a.reduce((s, r) => s + f(r), 0);
export const round = (n: number) =>
  Math.round((n + Number.EPSILON) * 10000) / 10000;
export const monthOf = (d: string) => d.slice(0, 7);
export const addDays = (d: string, n: number) =>
  new Date(Date.parse(d.slice(0, 10) + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
export const diffDays = (a: string, b: string) =>
  Math.round(
    (Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86400000,
  );
export const defaults = (scenario: Scenario): Config => ({
  scenario,
  demandFactor: 1,
  capacityFactor: 1,
  costFactor: 1,
  month: "2027-04",
  plant: "ALL",
  group: "ALL",
  veneerFactor: 1,
  name: scenario,
});
export const EPS = 0.0001;
