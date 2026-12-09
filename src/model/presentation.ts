import type { Data, Plan, Workspace } from "./types";
/** Explicit dry bulk / finished-product density. Native model quantities never change. */
export function density(d: Data, item: string) {
  return (
    Number(d.product_hierarchy?.find((r) => r.item === item)?.tonnes_per_m3) ||
    0.68
  );
}
export function quantityFactor(d: Data, item: string, target: string) {
  const native = d.item.find((i) => i.item === item)?.baseuom;
  if (native === target) return 1;
  if (native === "M3" && target === "T") return density(d, item);
  if (native === "T" && target === "M3") return 1 / density(d, item);
  return 1;
}
export function subgroup(d: Data, item: string) {
  return (
    d.product_hierarchy?.find((r) => r.item === item)?.subgroup ||
    "Прочая продукция"
  );
}
export function projectPlan(d: Data, p: Plan, target: "M3" | "T"): Plan {
  const q = (item: string, n: number) => n * quantityFactor(d, item, target);
  const allocation = (a: Plan["allocations"][number]) => ({
    ...a,
    qty: q(a.item, a.qty),
  });
  return {
    ...p,
    externalSupply: p.externalSupply?.map((r) => ({
      ...r,
      qty: q(r.item, r.qty),
    })),
    stockActions: p.stockActions?.map((r) => ({
      ...r,
      qty: q(r.item, r.qty),
      sold: q(r.item, r.sold),
      writtenOff: q(r.item, r.writtenOff),
      receipt: q(r.item, r.receipt),
    })),
    replenishments: p.replenishments?.map((r) => ({
      ...r,
      qty: q(r.item, r.qty),
    })),
    rows: p.rows.map((r) => ({
      ...r,
      unit: target,
      opening: q(r.item, r.opening),
      production: q(r.item, r.production),
      shipments: q(r.item, r.shipments),
      closing: q(r.item, r.closing),
      reference: q(r.item, r.reference),
      externalReceipts: q(r.item, r.externalReceipts || 0),
      clearance: q(r.item, r.clearance || 0),
    })),
    allocations: p.allocations.map(allocation),
    demand: p.demand.map((r) => ({
      ...r,
      unit: target,
      requested: q(r.item, r.requested),
      covered: q(r.item, r.covered),
      allocations: r.allocations.map(allocation),
    })),
    materials: p.materials.map((r) => {
      const convert = ["M3", "T"].includes(r.unit);
      return {
        ...r,
        unit: convert ? target : r.unit,
        ...Object.fromEntries(
          [
            "opening",
            "receipts",
            "produced",
            "consumed",
            "closing",
            "clearance",
          ].map((k) => [
            k,
            convert ? q(r.item, (r as any)[k] || 0) : (r as any)[k],
          ]),
        ),
      };
    }),
    loadDetails: p.loadDetails?.map((r) => ({ ...r, unit: target })),
  };
}
export function presentation(
  d: Data,
  w: Workspace,
  target: "M3" | "T",
): { d: Data; w: Workspace } {
  const q = (item: string, n: number) => n * quantityFactor(d, item, target);
  const unit = (item: string) =>
    ["M3", "T"].includes(d.item.find((i) => i.item === item)?.baseuom || "")
      ? target
      : d.item.find((i) => i.item === item)?.baseuom || "";
  const operation = (o: Workspace["operations"][number]) => ({
    ...o,
    qty: q(o.item, o.qty),
    rate: q(o.item, o.rate),
  });
  const convertTable = (rows: Data[string], keys: string[]) =>
    rows?.map((r) => ({
      ...r,
      unit: ["M3", "T"].includes(r.unit) ? target : r.unit,
      ...Object.fromEntries(
        keys
          .filter((k) => r[k] !== undefined)
          .map((k) => [
            k,
            String(Number(r[k]) * quantityFactor(d, r.item, target)),
          ]),
      ),
    }));
  return {
    d: {
      ...d,
      production_cost_input: d.production_cost_input.map((r) => ({
        ...r,
        conversion_rub_per_output_uom: String(
          Number(r.conversion_rub_per_output_uom) /
            quantityFactor(
              d,
              d.prodsource_sp.find((s) => s.prodsource === r.prodsource)
                ?.item || "",
              target,
            ),
        ),
      })),
      purchase_price_input: d.purchase_price_input.map((r) => ({
        ...r,
        cost_rub_uom: String(
          Number(r.cost_rub_uom) /
            quantityFactor(
              d,
              d.purchsource_sp.find((p) => p.purchsource === r.purchsource)
                ?.item || "",
              target,
            ),
        ),
      })),
      comp_req_sp: d.comp_req_sp.map((r) => ({
        ...r,
        qty: String(Number(r.qty) * quantityFactor(d, r.component, target)),
        qty_basis: String(
          Number(r.qty_basis) *
            quantityFactor(
              d,
              d.prodsource_sp.find((s) => s.prodsource === r.prodsource)
                ?.item || "",
              target,
            ),
        ),
      })),
      sales_price_input: d.sales_price_input.map((r) => ({
        ...r,
        price_rub_uom: String(
          Number(r.price_rub_uom) / quantityFactor(d, r.item, target),
        ),
      })),
      item: d.item.map((i) => ({
        ...i,
        baseuom: ["M3", "T"].includes(i.baseuom) ? target : i.baseuom,
      })),
      inventory_policy: convertTable(d.inventory_policy, [
        "safety_qty",
        "target_qty",
        "norm_safety_qty",
        "norm_target_qty",
      ]),
      historical_inventory_budget: convertTable(d.historical_inventory_budget, [
        "opening",
        "receipts",
        "produced",
        "consumed",
        "closing",
        "clearance",
      ]),
      historical_inventory_actual: convertTable(d.historical_inventory_actual, [
        "opening",
        "receipts",
        "produced",
        "consumed",
        "closing",
        "clearance",
      ]),
      historical_budget: convertTable(d.historical_budget, [
        "opening",
        "production",
        "shipments",
        "closing",
        "reference",
        "demand",
      ]),
      transport_cost_input: d.transport_cost_input.map((r) => ({
        ...r,
        cost_rub_uom: String(
          Number(r.cost_rub_uom) /
            quantityFactor(
              d,
              d.tlane_prod.find((l) => l.lane === r.lane)?.item || "",
              target,
            ),
        ),
      })),
      historical_actual: convertTable(d.historical_actual, [
        "opening",
        "production",
        "shipments",
        "closing",
      ]),
      business_plan: convertTable(d.business_plan, [
        "opening",
        "production",
        "shipments",
        "closing",
        "reference",
        "demand",
      ]),
      business_material: convertTable(d.business_material, [
        "clearance",
        "opening",
        "receipts",
        "produced",
        "consumed",
        "closing",
      ]),
    },
    w: {
      ...w,
      plan: w.plan ? projectPlan(d, w.plan, target) : undefined,
      operations: w.operations.map(operation),
      reservations: w.reservations.map((r) => ({
        ...r,
        qty: q(r.item, r.qty),
      })),
      campaigns: w.campaigns?.map((c) => ({
        ...c,
        qty: q(c.item, c.qty),
        scheduled: q(c.item, c.scheduled),
        assignments: c.assignments?.map((a) => ({
          ...a,
          qty: q(c.item, a.qty),
        })),
      })),
      productionOutputs: w.productionOutputs?.map((r) => ({
        ...r,
        unit: unit(r.item),
        qty: q(r.item, r.qty),
        consumed: q(r.item, r.consumed),
        allocated: q(r.item, r.allocated),
        residual: q(r.item, r.residual),
      })),
      supplyFlows: w.supplyFlows?.map((r) => ({
        ...r,
        unit: unit(r.item),
        qty: q(r.item, r.qty),
      })),
      stageCampaigns: w.stageCampaigns?.map((r) => ({
        ...r,
        unit: unit(r.item),
      })),
      campaignProposals: w.campaignProposals?.map((r) => ({
        ...r,
        unit: unit(r.item),
        qty: q(r.item, r.qty),
      })),
      campaignPrograms: Object.fromEntries(
        Object.entries(w.campaignPrograms || {}).map(([month, p]) => [
          month,
          {
            ...p,
            needs: p.needs.map((n) => ({
              ...n,
              unit: unit(n.item),
              qty: q(n.item, n.qty),
            })),
            campaigns: p.campaigns.map((c) => ({
              ...c,
              unit: unit(c.item),
              qty: q(c.item, c.qty),
              lotSize: q(c.item, c.lotSize),
              assignments: c.assignments.map((a) => ({
                ...a,
                qty: q(c.item, a.qty),
              })),
            })),
            summaries: p.summaries?.map((s) => {
              const item = p.campaigns.find((c) => c.id === s.id)?.item || "";
              return {
                ...s,
                qty: q(item, s.qty),
                scheduled: q(item, s.scheduled),
              };
            }),
            resourceSummaries: p.resourceSummaries?.map((r) => ({
              ...r,
              qty: q(r.item, r.qty),
            })),
          },
        ]),
      ),
      orders: w.orders.map((o) => ({
        ...o,
        qty: o.qty * quantityFactor(d, o.item, target),
        aatpProposal: o.aatpProposal
          ? {
              ...o.aatpProposal,
              lines: o.aatpProposal.lines.map((l) => ({
                ...l,
                qty: q(o.item, l.qty),
                shipped: q(o.item, l.shipped),
                productionQty:
                  l.productionQty === undefined
                    ? undefined
                    : q(o.item, l.productionQty),
              })),
              operations: o.aatpProposal.operations.map(operation),
              reservations: o.aatpProposal.reservations.map((r) => ({
                ...r,
                qty: q(r.item, r.qty),
              })),
              supplyFlows: o.aatpProposal.supplyFlows?.map((r) => ({
                ...r,
                unit: unit(r.item),
                qty: q(r.item, r.qty),
              })),
              productionOutputs: o.aatpProposal.productionOutputs?.map((r) => ({
                ...r,
                unit: unit(r.item),
                qty: q(r.item, r.qty),
                consumed: q(r.item, r.consumed),
                allocated: q(r.item, r.allocated),
                residual: q(r.item, r.residual),
              })),
            }
          : undefined,
        ibpCoverage: o.ibpCoverage?.map((l) => ({
          ...l,
          qty: q(o.item, l.qty),
        })),
        lines: o.lines.map((l) => ({
          ...l,
          qty: l.qty * quantityFactor(d, o.item, target),
          shipped: q(o.item, l.shipped),
          productionQty:
            l.productionQty === undefined
              ? undefined
              : q(o.item, l.productionQty),
        })),
      })),
      reconciliation: w.reconciliation?.map((r) => ({
        ...r,
        planned: r.planned * quantityFactor(d, r.item, target),
        scheduled: r.scheduled * quantityFactor(d, r.item, target),
        unplaced: r.unplaced * quantityFactor(d, r.item, target),
      })),
    },
  };
}
export function isApproved(w: Workspace) {
  return (
    !w.needsRecalculation &&
    !!w.approvedCalculation &&
    w.approvedCalculation === w.calculatedAt &&
    !!w.plan &&
    Object.keys({ ...w.config, ...w.plan.config }).every(
      (k) =>
        JSON.stringify((w.config as any)[k]) ===
        JSON.stringify((w.plan!.config as any)[k]),
    )
  );
}
