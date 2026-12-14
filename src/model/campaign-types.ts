export type CampaignStage = "preparation" | "press" | "finish" | "pack";
export interface ReleaseNeed {
  id: string;
  month: string;
  plant: string;
  item: string;
  unit: string;
  kind: "order" | "forecast";
  orderId: string;
  lineId: string;
  qty: number;
  due: string;
}
export interface CampaignAssignment {
  needId: string;
  kind: "order" | "forecast";
  orderId: string;
  lineId: string;
  qty: number;
  due: string;
}
export interface ProductionCampaign {
  id: string;
  month: string;
  plant: string;
  item: string;
  unit: string;
  family: string;
  qty: number;
  assignments: CampaignAssignment[];
  sequence: number;
  lotSize: number;
  source: string;
  earliest: string;
  locked: boolean;
  startFrom: "veneer" | "log";
}
export interface CampaignProgram {
  month: string;
  needs: ReleaseNeed[];
  fingerprint: string;
  revision: number;
  status: "formed" | "scheduled" | "stale";
  campaigns: ProductionCampaign[];
  resourceSummaries?: {
    month: string;
    plant: string;
    resource: string;
    pool: string;
    item: string;
    product: string;
    qty: number;
    hours: number;
    setup: number;
    planningIds: string[];
  }[];
  summaries?: {
    id: string;
    qty: number;
    scheduled: number;
    setup: number;
    setupCost?: number;
    extraCost: number;
    ready: string;
    reason: string;
  }[];
}
export interface SupplyFlow {
  id: string;
  batch: string;
  planningId: string;
  item: string;
  loc: string;
  unit: string;
  qty: number;
  source: "stock" | "purchase" | "production";
  from: string;
  to: string;
  available: string;
  needed: string;
}
export interface StageCampaign {
  id: string;
  stage: CampaignStage;
  plant: string;
  item: string;
  unit: string;
  family: string;
  pool: string;
  resource: string;
  planningIds: string[];
  batches: string[];
  operationIds: string[];
  start: string;
  end: string;
  run: number;
  setup: number;
  extraCost: number;
}
export interface CampaignProposal {
  id: string;
  campaignId: string;
  fromMonth: string;
  toMonth: string;
  fromPlant: string;
  toPlant: string;
  item: string;
  qty: number;
  unit: string;
  status: "review";
  reason: string;
}
export type CampaignCommand =
  | {
      type: "create";
      plant: string;
      item: string;
      qty: number;
      earliest: string;
      source: string;
    }
  | { type: "regenerate"; month: string }
  | { type: "split"; id: string; qty: number }
  | { type: "merge"; ids: string[] }
  | { type: "sequence"; id: string; direction: number }
  | {
      type: "edit";
      id: string;
      lotSize: number;
      earliest: string;
      source: string;
    }
  | { type: "lock"; id: string }
  | { type: "schedule"; month: string }
  | {
      type: "proposal";
      id: string;
      toMonth: string;
      toPlant: string;
      reason: string;
    }
  | { type: "discard-proposal"; id: string };

export interface ProductionOutput {
  id: string;
  batch: string;
  planningId: string;
  operationId: string;
  item: string;
  loc: string;
  unit: string;
  qty: number;
  consumed: number;
  allocated: number;
  residual: number;
}
