import type {
  Data,
  Workspace,
  Mode,
  Scenario,
  Offer,
  Order,
  Plan,
} from "../model/types";
export interface UIState {
  agingItems?: string[];
  campaignColor?: string;
  items?: string[];
  turnoverYear?: string;
  ganttShowContinuous?: boolean;
  months?: string[];
  otifDimension?: string;
  quotaDimension?: string;
  orderConfirmed?: boolean;
  orderRequests?: boolean;
  ganttCollapsed?: string[];
  plants?: string[];
  volumeYear?: string;
  financeYear?: string;
  clientReview?: boolean;
  hiddenSegments?: string[];
  stockLevel?: string;
  stockEchelon?: string;
  stockLocation?: string;
  campaignPlant?: string;
  planningStage?: import("../model/campaign-types").CampaignStage;
  planningSelected?: string[];
  editionId?: string;
  caseId?: string;
  navCollapsed?: boolean;
  navTop?: boolean;
  granularity?: string;
  portfolioFilter?: "all" | "request" | "confirmed" | "outside";
  orderQuick?: string;
  orderSource?: string;
  ganttDays?: number;
  ganttHour?: number;
  ganttPools?: string[];
  ganttLinks?: boolean;
  ganttCascade?: boolean;
  ganttSelected?: string[];
  mapZoom?: number;
  mapX?: number;
  mapY?: number;
  compareA?: string;
  compareB?: string;
  analyticsUnit?: "M3" | "T";
  screen: string;
  mode: Mode;
  scenario: Scenario;
  month: string;
  plant: string;
  group: string;
  orderId: string;
  role: string;
  redistributed: boolean;
  ganttStart: string;
  ganttOnly: boolean;
  routeItem: string;
  compare: string;
  detailTab: string;
  search: string;
  mapRoutes: boolean;
}
export interface Context {
  networkOrders?: Order[];
  workspaces?: Workspace[];
  d: Data;
  w: Workspace;
  ui: UIState;
  offer?: Offer;
  draft?: Order;
  world: any;
  busy: boolean;
  comparison?: Plan;
  dataErrors: string[];
}
