import { type Data, type Row, num } from "./types";
export function parseCSV(text: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ";" && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw new Error("Незакрытая кавычка CSV");
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const headers = rows.shift() || [];
  if (new Set(headers).size !== headers.length)
    throw new Error("Повтор заголовка CSV");
  return rows.map((r, i) => {
    if (r.length !== headers.length)
      throw new Error(
        `CSV, строка ${i + 2}: ${r.length} полей вместо ${headers.length}`,
      );
    return Object.fromEntries(headers.map((h, j) => [h, r[j]]));
  });
}
export function validateData(d: Data): string[] {
  const errors: string[] = [];
  const refs = (table: string, field: string, target: string, key: string) => {
    const ids = new Set(d[target].map((r) => r[key]));
    for (const [i, r] of d[table].entries())
      if (r[field] && !ids.has(r[field]))
        errors.push(
          `${table}:${i + 2} ${field}=${r[field]} отсутствует в ${target}`,
        );
  };
  for (const [a, b, c, e] of [
    ["routing_operation", "res", "res", "res"],
    ["comp_req_sp", "component", "item", "item"],
    ["comp_req_sp", "component_loc", "loc", "loc"],
    ["availability", "prodsource", "prodsource_sp", "prodsource"],
    ["tlane_prod", "from_loc", "loc", "loc"],
    ["tlane_prod", "to_loc", "loc", "loc"],
    ["salesord_p", "item", "item", "item"],
    ["prod_cap_req_sp", "prodsource", "prodsource_sp", "prodsource"],
    ["production_version", "prodsource", "prodsource_sp", "prodsource"],
  ])
    refs(a, b, c, e);
  const ops = new Set(
    d.routing_operation.map((r) => `${r.loc}|${r.routing}|${r.opernum}`),
  );
  for (const r of d.routing_operation)
    if (r.predecessor && !ops.has(`${r.loc}|${r.routing}|${r.predecessor}`))
      errors.push(`Нет предшественника ${r.routing}/${r.predecessor}`);
  if (d.loc.filter((r) => r.loc_type === "PLANT").length !== 7)
    errors.push("Должно быть семь заводов");
  const excel = new Set(
    d.routing_operation.flatMap((r) => r.source_rows.split(",")),
  );
  for (let i = 2; i <= 17; i++)
    if (!excel.has(String(i))) errors.push(`Не отражена строка Excel ${i}`);
  for (const t of [
    "rescapacity",
    "production_limits",
    "comp_req_sp",
    "inventory_sp",
    "independent_demand",
  ])
    for (const r of d[t])
      for (const k of ["qty", "max_qty", "netavailbucketcapacity", "demandqty"])
        if (
          r[k] !== undefined &&
          (!Number.isFinite(Number(r[k])) || num(r[k]) < 0)
        )
          errors.push(`${t}: неверное ${k}`);
  const visiting = new Set<string>(),
    done = new Set<string>();
  const visit = (s: string) => {
    if (visiting.has(s)) {
      errors.push(`Цикл BOM: ${s}`);
      return;
    }
    if (done.has(s)) return;
    visiting.add(s);
    const src = d.prodsource_sp.find((r) => r.prodsource === s)!;
    for (const c of d.comp_req_sp.filter((r) => r.prodsource === s))
      for (const next of d.prodsource_sp.filter(
        (r) => r.loc === src.loc && r.item === c.component,
      ))
        visit(next.prodsource);
    visiting.delete(s);
    done.add(s);
  };
  for (const s of d.prodsource_sp) visit(s.prodsource);
  return [...new Set(errors)];
}
export function indexBy(rows: Row[], key: string) {
  return new Map(rows.map((r) => [r[key], r]));
}
export function grouped<T>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(r);
  }
  return m;
}
