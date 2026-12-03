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
