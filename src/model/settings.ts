import { num, type Config, type Data, type Row } from "./types";
export interface Scope {
  plants: string[];
  items: string[];
  groups: string[];
  resources: string[];
  clients: string[];
  segments: string[];
  locations: string[];
  lanes: string[];
  from: string;
  to: string;
}
export interface ParameterRule extends Scope {
  id: string;
  section: "sales" | "production" | "logistics" | "inventory" | "raw";
  values: Record<string, number>;
}
export interface VersionSettings {
  disabledPlants: string[];
  disabledResources: string[];
  rules: ParameterRule[];
  priorities: { kind: "segment" | "client" | "product"; id: string }[];
}
export const emptyScope = (): Scope => ({
  plants: [],
  items: [],
  groups: [],
  resources: [],
  clients: [],
  segments: [],
  locations: [],
  lanes: [],
  from: "2027-01",
  to: "2027-12",
});
export const defaultSettings = (): VersionSettings => ({
  disabledPlants: ["TM"],
  disabledResources: [],
  rules: [],
  priorities: [],
});
export function matchesRule(
  rule: ParameterRule,
  r: Partial<Record<keyof Scope | string, string>>,
  d: Data,
) {
  const month = (r.month || r.date || "2027-01").slice(0, 7),
    plant =
      r.plant ||
      r.loc?.split("_")[0] ||
      r.res?.split("_")[0] ||
      r.from_loc?.split("_")[0] ||
      "";
  return (
    month >= rule.from &&
    month <= rule.to &&
    (!rule.plants.length ||
      rule.plants.includes(plant) ||
      (!d.loc.some((l) => l.loc === plant && l.loc_type === "PLANT") &&
        !!r.item &&
        d.prodsource_sp.some(
          (s) => s.item === r.item && rule.plants.includes(s.loc),
        ))) &&
    (!rule.items.length || rule.items.includes(r.item || "")) &&
    (!rule.groups.length ||
      rule.groups.includes(
        r.group || d.item.find((i) => i.item === r.item)?.itemgroup || "",
      )) &&
    (!rule.resources.length || rule.resources.includes(r.res || "")) &&
    (!rule.clients.length ||
      rule.clients.includes(r.customer || r.loc || "")) &&
    (!rule.segments.length ||
      rule.segments.includes(r.segment || r.dmdstream || "")) &&
    (!rule.locations.length || rule.locations.includes(r.loc || "")) &&
    (!rule.lanes.length || rule.lanes.includes(r.lane || ""))
  );
}
export function settingValue(
  d: Data,
  c: Config,
  key: string,
  r: Partial<Record<string, string>>,
  fallback = 1,
) {
  let result = fallback;
  for (const rule of c.settings?.rules || [])
    if (rule.values[key] !== undefined && matchesRule(rule, r, d))
      result = rule.values[key];
  return result;
}
/** Settings alter source inputs once. Legacy scalar factors remain for old control tests. */
export function applySettings(d: Data, c: Config): Data {
  const settings = c.settings;
  if (!settings) return d;
  const factor = (key: string, r: Row) => settingValue(d, c, key, r);
  const isOff = (plant: string, res = "") =>
    settings.disabledPlants.includes(plant) ||
    settings.disabledResources.includes(res);
  const maps = (name: string, fn: (r: Row) => Row) => d[name]?.map(fn) || [];
  const demand = maps("independent_demand", (r) => {
    const scale = factor("demand", r),
      season = factor("seasonality", r),
      m = Number(r.date.slice(5, 7));
    return {
      ...r,
      demandqty: String(
        num(r.demandqty) *
          scale *
          (1 + (season - 1) * 0.13 * Math.sin(((m - 2) * Math.PI) / 6)),
      ),
    };
  });
  return {
    ...d,
    independent_demand: demand,
    production_limits: maps("production_limits", (r) => ({
      ...r,
      max_qty: String(num(r.max_qty) * factor("production", r)),
    })),
    availability: maps("availability", (r) => {
      const source = d.prodsource_sp.find((p) => p.prodsource === r.prodsource);
      return {
        ...r,
        enabled: isOff(source?.loc || "")
          ? "0"
          : r.scenario === c.scenario
            ? "1"
            : r.enabled,
      };
    }),
    rescapacity: maps("rescapacity", (r) => ({
      ...r,
      netavailbucketcapacity: String(
        isOff(r.res.split("_")[0], r.res)
          ? 0
          : Math.max(
              0,
              num(r.netavailbucketcapacity) * factor("hours", r) -
                settingValue(d, c, "downtime", r, 0),
            ),
      ),
    })),
    daily_calendar: maps("daily_calendar", (r) => ({
      ...r,
      available_hours: String(
        isOff(r.res.split("_")[0], r.res)
          ? 0
          : Math.max(
              0,
              num(r.available_hours) * factor("hours", r) -
                (num(r.available_hours) > 0
                  ? settingValue(d, c, "downtime", r, 0) /
                    new Date(
                      Number(r.date.slice(0, 4)),
                      Number(r.date.slice(5, 7)),
                      0,
                    ).getDate()
                  : 0),
            ),
      ),
    })),
    inventory_policy: maps("inventory_policy", (r) => ({
      ...r,
      norm_safety_qty: r.norm_safety_qty ?? r.safety_qty,
      norm_target_qty: r.norm_target_qty ?? r.target_qty,
      safety_qty: String(num(r.safety_qty) * factor("safety", r)),
      target_qty: String(num(r.target_qty) * factor("target", r)),
    })),
    purchqty_constraints: maps("purchqty_constraints", (r) => ({
      ...r,
      max_qty: String(
        num(r.max_qty) *
          factor("supply", {
            ...r,
            item:
              d.purchsource_sp.find((p) => p.purchsource === r.purchsource)
                ?.item || "",
          }),
      ),
    })),
  };
}
