import { num, type Data } from "./types";
/** Move veneer preparation out of FG routing into real manufactured BOM levels.
 * Norms are divided by component usage, preserving hours per unit of FG.
 * No free intermediate opening stock is created. */
export function veneerRoutes(input: Data): Data {
  if (input.item.some((i) => i.item === "FACE_LONG")) return input;
  const d = Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
  ) as Data;
  const specs = [
    {
      suffix: "SPLICE",
      item: "FACE_LONG",
      component: "FACE",
      name: "Шпон лицевой, сращённый по длине",
    },
    {
      suffix: "EDGE",
      item: "CORE_WIDE",
      component: "CORE",
      name: "Шпон сердцевины, ребросклеенный",
    },
    {
      suffix: "REPAIR",
      item: "FACE_REPAIR",
      component: "FACE_LONG",
      name: "Шпон лицевой, починенный",
    },
  ];
  for (const spec of specs)
    d.item.push({
      item: spec.item,
      proddescr: spec.name,
      baseuom: "M3",
      itemtype: "WIP",
      itemgroup: "MATERIAL",
    });
  const sources = [...d.prodsource_sp];
  for (const source of sources) {
    const version = d.production_version.find(
      (r) => r.prodsource === source.prodsource,
    )!;
    const rr = d.routing_operation.filter(
      (r) => r.loc === source.loc && r.routing === version.routing,
    );
    const moved = rr.filter((r) =>
      specs.some((s) => r.res === source.loc + "_" + s.suffix),
    );
    if (!moved.length) continue;
    const comps = d.comp_req_sp.filter(
        (r) => r.prodsource === source.prodsource,
      ),
      face = comps.find((r) => r.component === "FACE"),
      core = comps.find((r) => r.component === "CORE");
    if (!face || !core) continue;
    for (const spec of specs) {
      const op = moved.find((r) => r.res.endsWith("_" + spec.suffix));
      if (!op) continue;
      const usage = num((spec.component === "CORE" ? core : face).qty);
      const id = source.prodsource + "_" + spec.item; // route-specific dimensions/norms retained
      d.prodsource_sp.push({
        ...source,
        prodsource: id,
        prodver: id,
        item: spec.item,
        default_output_loc: source.loc + "_WIP",
      });
      d.production_version.push({
        ...version,
        prodsource: id,
        prodver: id,
        item: spec.item,
        bom: "B_" + id,
        routing: "R_" + id,
        prodverminlotsize: "0.1",
        qty_increment: "0.1",
      });
      d.routing_operation.push({
        ...op,
        routing: "R_" + id,
        opernum: "1",
        predecessor: "",
        duration: String(num(op.duration) / usage),
        setupduration: "0",
      });
      d.prod_cap_req_sp.push({
        prodsource: id,
        loc: source.loc,
        res: op.res,
        qty_hours: String(num(op.duration) / usage),
        output_basis: "1",
        setup_hours: "0",
      });
      d.comp_req_sp.push({
        prodsource: id,
        loc: source.loc,
        item: spec.item,
        component: spec.component,
        component_loc: source.loc + "_WIP",
        qty: "1",
        uom: "M3",
        qty_basis: "1",
      });
      d.availability.push(
        ...d.availability
          .filter((r) => r.prodsource === source.prodsource)
          .map((r) => ({ ...r, prodsource: id })),
      );
      d.production_cost_input.push({
        prodsource: id,
        loc: source.loc,
        item: spec.item,
        conversion_rub_per_output_uom: "0",
        setup_rub_per_lot: "0",
        input_cost_rule: "COMPONENTS_ONLY_MOVED_NORM",
        currency: "RUB",
        origin: "SYNTHETIC_V12_MOVED_NORM",
      });
    }
    face.component = moved.some((r) => r.res.endsWith("_REPAIR"))
      ? "FACE_REPAIR"
      : "FACE_LONG";
    if (moved.some((r) => r.res.endsWith("_EDGE")))
      core.component = "CORE_WIDE";
    d.routing_operation = d.routing_operation.filter((r) => !moved.includes(r));
    d.prod_cap_req_sp = d.prod_cap_req_sp.filter(
      (r) =>
        r.prodsource !== source.prodsource ||
        !moved.some((op) => op.res === r.res),
    );
  }
  return d;
}
