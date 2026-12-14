import { isApproved } from "./presentation";
import { hasCampaigns } from "./processes";
import { settingValue } from "./settings";
import {
  num,
  round,
  sum,
  type Data,
  type Workspace,
  type Operation,
} from "./types";
import type {
  CampaignAssignment,
  CampaignProgram,
  ProductionCampaign,
  CampaignStage,
  CampaignCommand,
  ReleaseNeed,
} from "./campaign-types";

export const STAGE_NAMES: Record<CampaignStage, string> = {
  preparation: "Сырьё и шпон",
  press: "Сборка и пресс",
  finish: "Отделка",
  pack: "Упаковка / ГП",
};
export function operationStage(o: Pick<Operation, "pool">): CampaignStage {
  if (/PACK/.test(o.pool)) return "pack";
  if (/LAY|PRESS/.test(o.pool)) return "press";
  if (/FINISH|TRIM|SAND|SORT|LAM|UV/.test(o.pool)) return "finish";
  return "preparation";
}
export function familyKey(
  d: Data,
  plant: string,
  item: string,
  source = "",
): string {
  const a = d.item_attributes?.find((r) => r.item === item) || {};
  const routes = d.production_version
    .filter(
      (r) =>
        r.loc === plant &&
        r.item === item &&
        (!source || r.prodsource === source),
    )
    .map((r) =>
      [
        r.routing,
        r.bom,
        ...d.comp_req_sp
          .filter((c) => c.prodsource === r.prodsource)
          .map((c) =>
            [c.component, c.component_loc, c.qty, c.qty_basis].join(":"),
          ),
      ].join("/"),
    )
    .sort();
  // Exact SKU is a conservative hard compatibility condition: no substitution of
  // grade/dimensions/glue. Stage runs can combine only truly identical inputs.
  return [
    plant,
    item,
    ...Object.keys(a)
      .sort()
      .map((k) => a[k]),
    ...routes,
  ].join("|");
}
export function familyPolicy(d: Data, item: string) {
  const group = d.item.find((r) => r.item === item)?.itemgroup;
  const p =
    d.campaign_families?.find((r) => r.group === group) ||
    d.campaign_families?.find((r) => r.group === "DEFAULT");
  return {
    min: num(p?.min_qty) || 30,
    max: num(p?.max_qty) || 400,
    lot: num(p?.lot_size) || 100,
  };
}
export function programFingerprint(w: Workspace, month: string): string {
  return JSON.stringify([
    w.plan?.rows
      .filter((r) => r.month === month)
      .map((r) => [r.plant, r.item, r.production]),
    w.orders
      .filter((o) => o.status === "CONFIRMED")
      .flatMap((o) =>
        o.lines
          .filter((l) => l.promised.startsWith(month))
          .map((l) => [
            o.id,
            o.item,
            o.startFrom,
            l.id,
            l.plant,
            l.qty,
            l.source,
            l.promised,
          ]),
      ),
    w.config,
    w.downs,
  ]);
}
/** Draws assignments out of IBP, not on top of it. Order volume always consumes
 * forecast first; stock-backed lines do not create production requirements. */
export function formProgram(
  d: Data,
  w: Workspace,
  month: string,
): CampaignProgram {
  const campaigns: ProductionCampaign[] = [];
  const needs: ReleaseNeed[] = [];
  for (const row of w.plan?.rows.filter((r) => r.month === month) || []) {
    let budget = row.production;
    const assignments: CampaignAssignment[] = [];
    for (const o of w.orders
      .filter((o) => o.status === "CONFIRMED" && o.item === row.item)
      .sort((a, b) => {
        const priority = (o: typeof a) => {
          const i =
            w.config.settings?.priorities.findIndex(
              (p) =>
                p.id ===
                (p.kind === "client"
                  ? o.customer
                  : p.kind === "product"
                    ? o.item
                    : o.segment),
            ) ?? -1;
          return i < 0 ? 1000 : i;
        };
        return priority(a) - priority(b) || a.id.localeCompare(b.id);
      }))
      for (const l of o.lines.filter(
        (l) =>
          l.plant === row.plant &&
          l.source !== "STOCK" &&
          l.promised.startsWith(month),
      )) {
        const productionQty = l.productionQty ?? l.qty;
        const needId = "ПВ-" + l.id;
        needs.push({
          id: needId,
          month,
          plant: row.plant,
          item: row.item,
          unit: row.unit,
          kind: "order",
          orderId: o.id,
          lineId: l.id,
          qty: productionQty,
          due: l.promised,
        });
        const qty = round(Math.min(productionQty, budget));
        if (qty > 0)
          assignments.push({
            needId,
            kind: "order",
            orderId: o.id,
            lineId: l.id,
            qty,
            due: l.promised,
          });
        budget = round(budget - qty);
      }
    if (budget > 0.009) {
      const needId = ["ПВ", month, row.plant, row.item, "F"].join("-");
      const need: ReleaseNeed = {
        id: needId,
        month,
        plant: row.plant,
        item: row.item,
        unit: row.unit,
        kind: "forecast",
        orderId: "",
        lineId: "",
        qty: budget,
        due: month + "-28",
      };
      needs.push(need);
      assignments.push({
        needId,
        kind: "forecast",
        orderId: "",
        lineId: "",
        qty: budget,
        due: need.due,
      });
    }
    // Different material starting points must not be hidden in the same group.
    for (const startFrom of ["veneer", "log"] as const) {
      const aa = assignments.filter(
        (a) =>
          (a.kind === "forecast"
            ? "veneer"
            : w.orders.find((o) => o.id === a.orderId)?.startFrom ||
              "veneer") === startFrom,
      );
      let rest = sum(aa, (a) => a.qty),
        offset = 0;
      const policy = familyPolicy(d, row.item);
      const context = { month, plant: row.plant, item: row.item };
      const minimum = settingValue(
        d,
        w.config,
        "campaignMin",
        context,
        w.config.demoRevision ? 10 : 0,
      );
      const maximum = settingValue(
        d,
        w.config,
        "campaignMax",
        context,
        w.config.demoRevision ? 400 : policy.max,
      );
      // A monthly series budget is rounded down to a physical 10-unit launch quantum.
      // Residual demand is retained in needs, never silently deleted.
      if (w.config.demoRevision) {
        rest = Math.floor(rest / 10) * 10;
      }
      while (rest > 0.009 && rest >= minimum) {
        const qty = round(Math.min(rest, maximum));
        const part = takeAssignments(aa, offset, qty);
        offset += qty;
        rest = round(rest - qty);
        const id = `ПК-${month}-${row.plant}-${row.item}-${campaigns.length + 1}`;
        campaigns.push({
          id,
          month,
          plant: row.plant,
          item: row.item,
          unit: row.unit,
          family: familyKey(d, row.plant, row.item),
          qty,
          assignments: part,
          sequence: campaigns.length,
          lotSize: w.config.demoRevision
            ? Math.min(50, policy.lot)
            : policy.lot,
          source: "",
          earliest: month + "-01",
          locked: false,
          startFrom,
        });
      }
    }
  }
  return {
    month,
    needs,
    fingerprint: programFingerprint(w, month),
    revision: 0,
    status: "formed",
    campaigns,
  };
}
/** Slice an allocation ledger without rounding away or duplicating any quantity. */
export function takeAssignments(
  aa: CampaignAssignment[],
  offset: number,
  qty: number,
): CampaignAssignment[] {
  const result: CampaignAssignment[] = [];
  let cursor = 0;
  for (const a of aa) {
    const take = Math.max(
      0,
      Math.min(cursor + a.qty, offset + qty) - Math.max(cursor, offset),
    );
    if (take > 0.000001) result.push({ ...a, qty: take });
    cursor += a.qty;
  }
  return result;
}
export function ensureProgram(
  d: Data,
  w: Workspace,
  month: string,
): CampaignProgram {
  w.campaignPrograms ??= {};
  let p = w.campaignPrograms[month];
  if (!p || p.fingerprint !== programFingerprint(w, month)) {
    if (p?.campaigns.some((c) => c.locked))
      throw new Error(
        "Исходные данные изменились при фиксированных кампаниях; сначала снимите фиксацию в исходной версии",
      );
    p = formProgram(d, w, month);
    w.campaignPrograms[month] = p;
  }
  return p;
}
export function checkProgram(w: Workspace, p: CampaignProgram): string[] {
  const errors: string[] = [];
  const used = new Map<string, number>();
  const ids = new Set<string>();
  for (const c of p.campaigns) {
    if (ids.has(c.id)) errors.push("Повтор кампании");
    ids.add(c.id);
    if (
      !Number.isFinite(c.qty) ||
      c.qty <= 0 ||
      Math.abs(sum(c.assignments, (a) => a.qty) - c.qty) > 0.011
    )
      errors.push("Баланс распределений " + c.id);
    for (const a of c.assignments) {
      if (
        !p.needs.some(
          (n) => n.id === a.needId && n.plant === c.plant && n.item === c.item,
        )
      )
        errors.push("Неизвестная потребность " + a.needId);
      if (a.qty <= 0 || !Number.isFinite(a.qty))
        errors.push("Некорректное распределение");
      if (a.kind === "order")
        used.set(a.lineId, (used.get(a.lineId) || 0) + a.qty);
    }
  }
  for (const r of w.plan?.rows.filter((r) => r.month === p.month) || []) {
    const formed = sum(
      p.campaigns.filter((c) => c.plant === r.plant && c.item === r.item),
      (c) => c.qty,
    );
    if (
      formed > r.production + 0.011 ||
      (!w.config.demoRevision && Math.abs(formed - r.production) > 0.011)
    )
      errors.push("Баланс IBP " + r.plant + "/" + r.item);
  }
  for (const need of p.needs) {
    if (
      sum(
        p.campaigns
          .flatMap((c) => c.assignments)
          .filter((a) => a.needId === need.id),
        (a) => a.qty,
      ) >
      need.qty + 0.011
    )
      errors.push("Повторная потребность " + need.id);
  }
  for (const [id, q] of used) {
    const line = w.orders.flatMap((o) => o.lines).find((l) => l.id === id);
    if (!line || q > line.qty + 0.011) errors.push("Двойное назначение " + id);
  }
  return errors;
}
/** Pure edit; execution is recalculated by the transaction controller. */
export function editProgram(
  d: Data,
  input: Workspace,
  command: CampaignCommand,
  month: string,
): Workspace {
  const w = structuredClone(input);
  const p = ensureProgram(d, w, month);
  if (command.type === "create") {
    if (!w.approvedCampaignCalendar || !isApproved(w))
      throw new Error("Сначала утвердите IBP и календарь кампаний");
    if (
      !Number.isFinite(command.qty) ||
      command.qty < 0.1 ||
      command.qty > familyPolicy(d, command.item).max
    )
      throw new Error("Некорректный объём / превышен максимум кампании");
    if (
      !/^2027-(0[1-9]|1[0-2])-\d{2}$/.test(command.earliest) ||
      !command.earliest.startsWith(month) ||
      new Date(command.earliest + "T00:00:00Z").toISOString().slice(0, 10) !==
        command.earliest
    )
      throw new Error("Дата должна принадлежать выбранному месяцу");
    if (
      !d.production_version.some(
        (v) =>
          v.loc === command.plant &&
          v.item === command.item &&
          (!command.source || v.prodsource === command.source),
      )
    )
      throw new Error("Маршрут не соответствует изделию и площадке");
    const donors = p.campaigns.filter(
      (c) =>
        c.plant === command.plant &&
        c.item === command.item &&
        !c.locked &&
        c.assignments.every((a) => a.kind === "forecast"),
    );
    if (sum(donors, (c) => c.qty) + 0.0001 < command.qty)
      throw new Error(
        "Недостаточно свободного прогноза IBP. Сверхплановый выпуск требует отдельного изменения и утверждения IBP.",
      );
    let left = command.qty;
    const assignments: CampaignAssignment[] = [];
    for (const c of donors) {
      const qty = Math.min(left, c.qty);
      assignments.push(...takeAssignments(c.assignments, 0, qty));
      c.assignments = takeAssignments(c.assignments, qty, Infinity);
      c.qty = round(c.qty - qty);
      left = round(left - qty);
      if (left < 0.0001) break;
    }
    const base = donors[0];
    let id = `ПК-${month}-${command.plant}-MAN-${p.revision + 1}`;
    while (p.campaigns.some((c) => c.id === id)) id += "-N";
    p.campaigns = p.campaigns.filter((c) => c.qty > 0.0001);
    p.campaigns.push({
      ...base,
      id,
      qty: command.qty,
      assignments,
      earliest: command.earliest,
      source: command.source,
      family: familyKey(d, command.plant, command.item, command.source),
      sequence: p.campaigns.length,
      locked: false,
    });
    p.revision++;
    p.status = "formed";
    const errors = checkProgram(w, p);
    if (errors.length) throw new Error(errors.join("; "));
    return w;
  }
  if (
    w.approvedCampaignCalendar &&
    command.type === "regenerate" &&
    p.campaigns.some((c) => c.assignments.some((a) => a.kind === "order"))
  )
    throw new Error("Нельзя пересоздать программу с подтверждёнными заказами");
  if (command.type === "regenerate") {
    if (p.campaigns.some((c) => c.locked))
      throw new Error("Сначала снимите фиксацию кампаний");
    w.campaignPrograms![month] = formProgram(d, w, month);
    return w;
  }
  const id = "id" in command ? command.id : "";
  const c = p.campaigns.find((c) => c.id === id);
  if (command.type === "merge") {
    const cc = p.campaigns.filter((c) => command.ids.includes(c.id));
    if (cc.length < 2 || cc.length !== new Set(command.ids).size)
      throw new Error("Выберите не менее двух кампаний");
    if (
      cc.some(
        (x) =>
          x.locked ||
          (w.approvedCampaignCalendar &&
            x.assignments.some((a) => a.kind === "order")) ||
          x.family !== cc[0].family ||
          x.source !== cc[0].source ||
          x.earliest !== cc[0].earliest ||
          x.startFrom !== cc[0].startFrom,
      )
    )
      throw new Error("Несовместимые или фиксированные кампании");
    const qty = sum(cc, (x) => x.qty);
    if (qty > familyPolicy(d, cc[0].item).max + 0.001)
      throw new Error("Превышен максимум кампании");
    const merged = {
      ...cc[0],
      qty,
      assignments: cc.flatMap((x) => x.assignments),
    };
    p.campaigns = p.campaigns.filter((x) => !command.ids.includes(x.id));
    p.campaigns.push(merged);
  } else if (command.type === "discard-proposal") {
    w.campaignProposals = (w.campaignProposals || []).filter(
      (x) => x.id !== id,
    );
    return w;
  } else if (command.type === "schedule") {
    // Scheduling itself is performed in the worker, on this clone.
  } else {
    if (!c) throw new Error("Кампания не найдена");
    if (
      w.approvedCampaignCalendar &&
      command.type !== "lock" &&
      command.type !== "proposal" &&
      c.assignments.some((a) => a.kind === "order")
    )
      throw new Error(
        "Кампания обеспечивает подтверждённые заказы; сначала освободите обязательства",
      );
    if (c.locked && command.type !== "lock")
      throw new Error("Кампания зафиксирована");
    if (command.type === "split") {
      if (
        !Number.isFinite(command.qty) ||
        command.qty < 0.1 ||
        command.qty > c.qty - 0.1
      )
        throw new Error("Размер части должен быть внутри объёма кампании");
      const qty = round(command.qty),
        other = c.qty - qty;
      const tail = {
        ...c,
        id: c.id + "-S" + (p.revision + 1),
        qty: other,
        assignments: takeAssignments(c.assignments, qty, other),
        sequence: c.sequence + 0.5,
      };
      c.assignments = takeAssignments(c.assignments, 0, qty);
      c.qty = qty;
      p.campaigns.push(tail);
    } else if (command.type === "sequence") {
      const list = p.campaigns
          .filter((x) => x.plant === c.plant)
          .sort((a, b) => a.sequence - b.sequence),
        i = list.indexOf(c),
        target = list[i + Math.sign(command.direction)];
      if (!target) throw new Error("Достигнут край очереди");
      if (target.locked) throw new Error("Соседняя кампания зафиксирована");
      [target.sequence, c.sequence] = [c.sequence, target.sequence];
    } else if (command.type === "edit") {
      if (
        !/^2027-\d{2}-\d{2}$/.test(command.earliest) ||
        !command.earliest.startsWith(month) ||
        !Number.isFinite(Date.parse(command.earliest + "T00:00Z"))
      )
        throw new Error("Дата должна принадлежать выбранному месяцу");
      if (
        !Number.isFinite(command.lotSize) ||
        command.lotSize < 1 ||
        command.lotSize > 100
      )
        throw new Error("Исполняемый лот: 1–100");
      if (
        command.source &&
        !d.production_version.some(
          (v) =>
            v.loc === c.plant &&
            v.item === c.item &&
            v.prodsource === command.source,
        )
      )
        throw new Error("Маршрут не соответствует изделию и площадке");
      c.earliest = command.earliest;
      c.lotSize = command.lotSize;
      c.source = command.source;
      c.family = familyKey(d, c.plant, c.item, c.source);
    } else if (command.type === "lock") c.locked = !c.locked;
    else if (command.type === "proposal") {
      if (
        !/^2027-(0[1-9]|1[0-2])$/.test(command.toMonth) ||
        (command.toMonth === month && command.toPlant === c.plant)
      )
        throw new Error("Укажите другой месяц или площадку 2027 года");
      if (
        !d.prodsource_sp.some(
          (s) => s.loc === command.toPlant && s.item === c.item,
        )
      )
        throw new Error("Изделие не производится на целевой площадке");
      w.campaignProposals ??= [];
      if (w.campaignProposals.some((x) => x.campaignId === id))
        throw new Error("Предложение для этой кампании уже существует");
      w.campaignProposals.push({
        id: "ПР-" + id,
        campaignId: id,
        fromMonth: month,
        toMonth: command.toMonth,
        fromPlant: c.plant,
        toPlant: command.toPlant,
        item: c.item,
        qty: c.qty,
        unit: c.unit,
        status: "review",
        reason: command.reason,
      });
      // Proposal is deliberately NOT an IBP mutation or a hidden physical carry.
      return w;
    }
  }
  p.campaigns
    .sort((a, b) => a.sequence - b.sequence)
    .forEach((x, i) => (x.sequence = i));
  p.revision++;
  p.status = "formed";
  const errors = checkProgram(w, p);
  if (errors.length) throw new Error(errors.join("; "));
  return w;
}
export function deriveStages(w: Workspace, d?: Data) {
  const stages: NonNullable<Workspace["stageCampaigns"]> = [];
  const by = new Map<string, Operation[]>();
  for (const o of w.operations) {
    if (!hasCampaigns(o.pool)) continue;
    const list = by.get(o.res) || [];
    list.push(o);
    by.set(o.res, list);
  }
  for (const rows of by.values()) {
    rows.sort((a, b) => a.start.localeCompare(b.start));
    let current: (typeof stages)[number] | undefined;
    for (const o of rows) {
      const stage = operationStage(o);
      const family = o.family || [o.item, o.pool].join("|");
      if (!current || current.family !== family) {
        current = {
          id: "ЭК-" + (stages.length + 1),
          stage,
          plant: o.plant,
          item: o.item,
          unit: d?.item.find((i) => i.item === o.item)?.baseuom || "",
          family,
          pool: o.pool,
          resource: o.res,
          planningIds: [],
          batches: [],
          operationIds: [],
          start: o.start,
          end: o.end,
          run: 0,
          setup: 0,
          extraCost: 0,
        };
        stages.push(current);
      }
      current.operationIds.push(o.id);
      if (o.planningId && !current.planningIds.includes(o.planningId))
        current.planningIds.push(o.planningId);
      if (!current.batches.includes(o.batch)) current.batches.push(o.batch);
      current.end = o.end;
      current.run += o.qty / o.rate;
      current.setup += o.setup;
      current.extraCost += o.transitionCost || 0;
    }
  }
  w.stageCampaigns = stages;
  return stages;
}
export function campaignTotals(
  w: Workspace,
  month: string,
  plant = "ALL",
  unit = "M3",
  group = "ALL",
  d?: Data,
) {
  const accept = (r: { plant: string; item: string }) =>
    (plant === "ALL" || r.plant === plant) &&
    (!d ||
      group === "ALL" ||
      d.item.find((i) => i.item === r.item)?.itemgroup === group);
  const rows =
    w.plan?.rows.filter(
      (r) => r.month === month && r.unit === unit && accept(r),
    ) || [];
  const pp = w.campaignPrograms?.[month];
  const campaigns =
    pp?.campaigns.filter((c) => c.unit === unit && accept(c)) || [];
  const lotIds = new Set(campaigns.map((c) => c.id));
  const lots = (w.campaigns || []).filter(
    (c) => lotIds.has(c.planningId || "") && c.month === month,
  );
  const planned = sum(rows, (r) => r.production),
    formed = sum(campaigns, (c) => c.qty),
    scheduled = sum(lots, (c) => c.scheduled);
  return {
    planned,
    formed,
    scheduled,
    unformed: Math.max(0, planned - formed),
    unplaced: Math.max(0, formed - scheduled),
    count: campaigns.length,
  };
}

/** Physical WIP is measured only between a production completion and its use.
 * Peaks are per plant × consuming stage × unit (no m³ + tonnes aggregation).
 * These are diagnostics, not a claim of a finite-buffer optimiser. */
export function bufferDiagnostics(d: Data, w: Workspace) {
  const byId = new Map(w.operations.map((o) => [o.id, o]));
  const groups = new Map<
    string,
    {
      plant: string;
      stage: CampaignStage;
      unit: string;
      events: { at: string; delta: number }[];
      maxWait: number;
    }
  >();
  for (const f of w.supplyFlows || []) {
    if (f.source !== "production" || f.available >= f.needed) continue;
    const to = byId.get(f.to);
    if (!to) continue;
    const stage = operationStage(to),
      key = [to.plant, stage, f.unit].join("|");
    const r = groups.get(key) || {
      plant: to.plant,
      stage,
      unit: f.unit,
      events: [],
      maxWait: 0,
    };
    r.events.push(
      { at: f.available, delta: f.qty },
      { at: f.needed, delta: -f.qty },
    );
    r.maxWait = Math.max(
      r.maxWait,
      (Date.parse(f.needed + "Z") - Date.parse(f.available + "Z")) / 3600000,
    );
    groups.set(key, r);
  }
  return [...groups.values()].map((r) => {
    let peak = 0,
      qty = 0;
    r.events.sort((a, b) => a.at.localeCompare(b.at) || a.delta - b.delta);
    for (const e of r.events) {
      qty += e.delta;
      peak = Math.max(peak, qty);
    }
    const p = d.campaign_policy?.find((p) => p.stage === r.stage);
    return {
      plant: r.plant,
      stage: r.stage,
      unit: r.unit,
      peak,
      maxWait: r.maxWait,
      waitLimit: num(p?.max_wait_hours),
      bufferLimit: r.unit === "M3" ? num(p?.buffer_limit_m3) : null,
    };
  });
}

export function formAllPrograms(d: Data, w: Workspace) {
  w.campaignPrograms = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => {
      const month = "2027-" + String(i + 1).padStart(2, "0");
      return [month, formProgram(d, w, month)];
    }),
  );
  return w;
}
