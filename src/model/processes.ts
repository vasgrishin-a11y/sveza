import { num, sum, type Data, type Row } from "./types";
const groups: [string, string, RegExp][] = [
  [
    "PREP",
    "Подготовка древесины",
    /RECV|STORE|HYD|THERM|MEAS|DEBARK|GRADELOG|BUCK/,
  ],
  ["PEEL", "Лущение и подготовка шпона", /PEEL|SPLICE|EDGE|REPAIR/],
  ["CHIP", "Подготовка стружки", /^CHIP$/],
  ["BOARDDRY", "Сушка стружки", /CDRY|BOARDDRY/],
  ["DRY", "Сушка шпона", /DRY|SORTV/],
  ["BOARDPRESS", "Прессование плит", /CPRESS|BOARDPRESS/],
  ["PRESS", "Прессование", /LAY|PRESS|MIX/],
  ["FINISH", "Обрезка и шлифование", /TRIM|SAND|SORT/],
  ["BOARDLAM", "Облицовка плит", /CLAM|BOARDLAM/],
  ["LAM", "Ламинирование", /LAM/],
  ["UV", "Нанесение покрытия", /UV/],
  ["BIO", "Переработка древесины и биотопливо", /BRI|PYRO|SAW/],
  ["PACK", "Упаковка готовой продукции", /PACK/],
];
export function processGroup(pool: string) {
  const code = pool.split("_").slice(1).join("_").replace(/#.*$/, "");
  return (
    groups.find(([key]) => key === code) ||
    groups.find(([, , rx]) => rx.test(code)) || ["OTHER", "Производство", /.*/]
  );
}
export function processOrder(pool: string) {
  const index = groups.findIndex(([key]) => key === processGroup(pool)[0]);
  return index < 0 ? groups.length : index;
}
export function processPool(pool: string) {
  return pool.split("_")[0] + "_" + processGroup(pool)[0];
}
/** Replace serial micro-operations by additive norms on key production pools.
 * BOM, material source/output and route sequencing remain explicit. */
export function simplifyProduction(d: Data): Data {
  const auxiliary = (res: string) =>
    /_(RECV|STORE|MEAS|GRADELOG|SORTV|SORT|MIX|THERM)$/.test(res);
  d = {
    ...d,
    res: d.res.filter((r) => !auxiliary(r.res)),
    routing_operation: d.routing_operation.filter((r) => !auxiliary(r.res)),
    prod_cap_req_sp: d.prod_cap_req_sp.filter((r) => !auxiliary(r.res)),
    rescapacity: d.rescapacity.filter((r) => !auxiliary(r.res)),
    daily_calendar: d.daily_calendar.filter((r) => !auxiliary(r.res)),
    business_load: d.business_load.filter((r) => !auxiliary(r.res)),
  };
  const grouped = (rows: Row[], key: (r: Row) => string) => {
    const out = new Map<string, Row[]>();
    for (const r of rows) {
      const k = key(r);
      out.set(k, [...(out.get(k) || []), r]);
    }
    return [...out.values()];
  };
  const res = grouped(d.res, (r) => processPool(r.res)).map((rr) => ({
    ...rr[0],
    res: processPool(rr[0].res),
    resdescr: processGroup(rr[0].res)[1],
  }));
  const routing = grouped(d.routing_operation, (r) =>
    [r.loc, r.routing, processPool(r.res)].join("|"),
  ).map((rr) => ({
    ...rr[0],
    res: processPool(rr[0].res),
    operdescrc: processGroup(rr[0].res)[1],
    duration: String(sum(rr, (r) => num(r.duration))),
    setupduration: String(sum(rr, (r) => num(r.setupduration))),
    source_rows: rr.map((r) => r.source_rows).join(","),
  }));
  for (const rr of grouped(routing, (r) => r.loc + "|" + r.routing)) {
    rr.sort((a, b) => num(a.opernum) - num(b.opernum));
    rr.forEach((r, i) => {
      r.opernum = String(i + 1);
      r.predecessor = i ? String(i) : "";
    });
  }
  const req = grouped(
    d.prod_cap_req_sp,
    (r) => r.prodsource + "|" + processPool(r.res),
  ).map((rr) => ({
    ...rr[0],
    res: processPool(rr[0].res),
    qty_hours: String(sum(rr, (r) => num(r.qty_hours) / num(r.output_basis))),
    output_basis: "1",
    setup_hours: String(sum(rr, (r) => num(r.setup_hours))),
  }));
  const cap: Row[] = grouped(d.rescapacity, (r) =>
    [r.scenario, r.date, processPool(r.res)].join("|"),
  ).map((rr) => {
    const pool = processPool(rr[0].res),
      month = rr[0].date.slice(0, 7),
      standard = sum(
        d.business_load.filter(
          (r) => r.month === month && processPool(r.res) === pool,
        ),
        (r) => num(r.used),
      );
    return {
      ...rr[0],
      res: pool,
      netavailbucketcapacity: String(
        standard > 0
          ? (standard / 0.93) *
              (sum(rr, (r) => num(r.netavailbucketcapacity)) /
                (sum(
                  d.rescapacity.filter(
                    (r) =>
                      r.scenario === "TM_RESTART" &&
                      r.date.startsWith(month) &&
                      processPool(r.res) === pool,
                  ),
                  (r) => num(r.netavailbucketcapacity),
                ) || 1))
          : sum(rr, (r) => num(r.netavailbucketcapacity)),
      ),
    };
  });
  const notes = res.map((r) => {
    const peak = Math.max(
      0,
      ...cap
        .filter((x) => x.res === r.res)
        .map((x) => num(x.netavailbucketcapacity)),
    );
    return {
      res: r.res,
      equivalent_parallel_units: String(
        Math.max(1, Math.ceil(peak / (24 * 22))),
      ),
    };
  });
  const calendar = grouped(d.daily_calendar, (r) =>
    [r.scenario, r.date, processPool(r.res)].join("|"),
  ).map((rr) => {
    const r = rr[0],
      pool = processPool(r.res),
      days = new Date(2027, Number(r.date.slice(5, 7)), 0).getDate();
    const monthly = cap.find(
      (c) =>
        c.scenario === r.scenario &&
        c.res === pool &&
        c.date.startsWith(r.date.slice(0, 7)),
    );
    const day = Number(r.date.slice(8));
    const active = day <= 24 && day !== 11 && day !== 19;
    return {
      ...r,
      res: pool,
      available_hours: String(
        active ? num(monthly?.netavailbucketcapacity) / Math.min(days, 22) : 0,
      ),
    };
  });
  return {
    ...d,
    production_version: d.production_version.map((v) => ({
      ...v,
      prodverminlotsize: "1",
      qty_increment: "0.1",
    })),
    res,
    routing_operation: routing,
    prod_cap_req_sp: req,
    rescapacity: cap,
    daily_calendar: calendar,
    capacity_model_notes: notes,
    business_load: grouped(d.business_load, (r) =>
      [r.month, processPool(r.res)].join("|"),
    ).map((rr) => ({
      ...rr[0],
      res: processPool(rr[0].res),
      used: String(sum(rr, (r) => num(r.used))),
      available: String(sum(rr, (r) => num(r.used)) / 0.93),
    })),
  };
}

/** Calibrate explicit demo calendars to the baseline required work, once before
 * user settings. This is an input calendar, never a post-calculation percentage. */
export function calibrateCalendars(
  d: Data,
  reference: import("./types").Plan,
): Data {
  const used = new Map(
    reference.loads.map((l) => [l.month + "|" + l.res, l.used]),
  );
  const capacity = (month: string, res: string, scenario = "TM_RESTART") => {
    const hours = used.get(month + "|" + res) || 0,
      base = num(
        d.rescapacity.find(
          (r) =>
            r.res === res &&
            r.date.startsWith(month) &&
            r.scenario === "TM_RESTART",
        )?.netavailbucketcapacity,
      ),
      current = num(
        d.rescapacity.find(
          (r) =>
            r.res === res &&
            r.date.startsWith(month) &&
            r.scenario === scenario,
        )?.netavailbucketcapacity,
      );
    return hours > 0
      ? (hours / 0.93) * (base ? current / base : 1)
      : res.startsWith("TM_")
        ? current
        : 0;
  };
  const units = new Map(
    d.res.map((r) => {
      const peak = Math.max(
        0,
        ...reference.loads
          .filter((l) => l.res === r.res)
          .map((l) => l.used / 0.93),
        ...(r.res.startsWith("TM_")
          ? d.rescapacity
              .filter((c) => c.res === r.res)
              .map((c) => num(c.netavailbucketcapacity))
          : []),
      );
      return [r.res, Math.max(1, Math.ceil(peak / (22 * 20)))] as const;
    }),
  );
  return {
    ...d,
    rescapacity: d.rescapacity.map((r) => ({
      ...r,
      netavailbucketcapacity: String(
        capacity(r.date.slice(0, 7), r.res, r.scenario),
      ),
    })),
    daily_calendar: d.daily_calendar.map((r) => {
      const day = Number(r.date.slice(8));
      return {
        ...r,
        available_hours: String(
          day <= 24 && day !== 11 && day !== 19
            ? capacity(r.date.slice(0, 7), r.res, r.scenario) / 22
            : 0,
        ),
      };
    }),
    capacity_model_notes: d.capacity_model_notes.map((r) => ({
      ...r,
      equivalent_parallel_units: String(units.get(r.res) || 1),
    })),
  };
}
