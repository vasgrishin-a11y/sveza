import { num, sum, type Data, type Row } from "./types";
/** Canonical process catalogue. Campaign capability belongs to the resource,
 * not to the fact that an operation happens to be attached to a FG order. */
export const PROCESS_CATALOG = [
  [
    "PREP",
    "Подготовка сырья к лущению",
    false,
    /^(RECV|STORE|HYD|THERM|MEAS|GRADELOG|PREP)$/,
  ],
  ["DEBARK", "Окорка сырья", false, /^DEBARK$/],
  ["BUCK", "Раскряжовка сырья", false, /^BUCK$/],
  ["PEEL", "Лущение шпона", true, /^PEEL$/],
  ["DRY", "Сушка и сортировка шпона", true, /^(DRY|SORTV)$/],
  ["SPLICE", "Сращивание шпона по длине", true, /^SPLICE$/],
  ["EDGE", "Ребросклеивание шпона", true, /^EDGE$/],
  ["REPAIR", "Починка шпона", false, /^REPAIR$/],
  ["LAY", "Сборка пакетов фанеры", true, /^LAY$/],
  ["PRESS", "Склеивание фанеры (прессование)", true, /^(PRESS|ALT_PRESS)$/],
  ["TRIM", "Обрезка фанеры", true, /^(TRIM|FINISH)$/],
  ["SAND", "Шлифование фанеры", true, /^SAND$/],
  ["SORT", "Сортировка фанеры", false, /^SORT$/],
  ["LAM", "Ламинирование фанеры", true, /^LAM$/],
  ["UV", "Нанесение покрытия", true, /^UV$/],
  ["PACK", "Упаковка и маркировка фанеры", false, /^PACK$/],
  ["CHIP", "Подготовка стружки", false, /^CHIP$/],
  ["BOARDDRY", "Сушка стружки", true, /^(CDRY|BOARDDRY)$/],
  [
    "BOARDPRESS",
    "Формирование и прессование плит",
    true,
    /^(MIX|CPRESS|BOARDPRESS)$/,
  ],
  ["BOARDSAND", "Шлифование плит", true, /^(CSAND|BOARDSAND)$/],
  ["BOARDLAM", "Облицовка плит", true, /^(CLAM|BOARDLAM)$/],
  ["BIO", "Переработка древесины и биотопливо", false, /^(BRI|PYRO|SAW|BIO)$/],
] as const;
const groups: [string, string, RegExp][] = PROCESS_CATALOG.map(
  ([key, name, , rx]) => [key, name, rx],
);
export function hasCampaigns(pool: string) {
  return (
    PROCESS_CATALOG.find(([key]) => key === processGroup(pool)[0])?.[2] ?? false
  );
}
export const TECHNOLOGY_REVISION = 16;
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
/** Preserve independent production pools; only truly shared micro-operations
 * (preparation, drying+sorting, alternate presses) share additive norms. */
export function simplifyProduction(d: Data): Data {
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
  const routing: Row[] = [];
  for (const rows of grouped(
    d.routing_operation,
    (r) => r.loc + "|" + r.routing,
  )) {
    const rr: Row[] = [];
    for (const raw of rows.sort((a, b) => num(a.opernum) - num(b.opernum))) {
      const pool = processPool(raw.res),
        prev = rr.at(-1);
      if (prev?.res === pool) {
        prev.duration = String(num(prev.duration) + num(raw.duration));
        prev.setupduration = String(
          num(prev.setupduration) + num(raw.setupduration),
        );
        prev.source_rows += "," + raw.source_rows;
      } else
        rr.push({
          ...raw,
          res: pool,
          operdescrc: processGroup(pool)[1],
          setupduration: hasCampaigns(pool) ? raw.setupduration : "0",
        });
    }
    // Inspection/preparation micro-steps use one upstream pool, not an
    // invented second preparation visit after debarking.
    const preparations = rr.filter((r) => processGroup(r.res)[0] === "PREP");
    if (preparations.length > 1) {
      const first = preparations[0];
      for (const extra of preparations.slice(1)) {
        first.duration = String(num(first.duration) + num(extra.duration));
        first.source_rows += "," + extra.source_rows;
        rr.splice(rr.indexOf(extra), 1);
      }
    }
    // One shared sorting pool is visited twice; split its original work, never duplicate capacity.
    const sorting = rr.find((r) => processGroup(r.res)[0] === "SORT");
    const press = rr.findIndex((r) => processGroup(r.res)[0] === "PRESS");
    if (sorting && press >= 0) {
      sorting.duration = String(num(sorting.duration) / 2);
      sorting.operdescrc = "Сортировка фанеры · окончательная";
      const intermediate = {
        ...sorting,
        operdescrc: "Сортировка фанеры · промежуточная",
      };
      rr.splice(rr.indexOf(sorting), 1); // final quality check follows coating, before packing
      const pack = rr.findIndex((r) => processGroup(r.res)[0] === "PACK");
      rr.splice(pack < 0 ? rr.length : pack, 0, sorting);
      rr.splice(press + 1, 0, intermediate);
    }
    rr.forEach((r, i) =>
      routing.push({
        ...r,
        opernum: String(i + 1),
        predecessor: i ? String(i) : "",
      }),
    );
  }
  const req = grouped(
    d.prod_cap_req_sp,
    (r) => r.prodsource + "|" + processPool(r.res),
  ).map((rr) => ({
    ...rr[0],
    res: processPool(rr[0].res),
    qty_hours: String(sum(rr, (r) => num(r.qty_hours) / num(r.output_basis))),
    output_basis: "1",
    setup_hours: hasCampaigns(rr[0].res)
      ? String(sum(rr, (r) => num(r.setup_hours)))
      : "0",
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
        Math.max(1, Math.ceil(peak / (24 * 28))),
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
    return {
      ...r,
      res: pool,
      available_hours: String(num(monthly?.netavailbucketcapacity) / days),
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
      return [r.res, Math.max(1, Math.ceil(peak / (28 * 24)))] as const;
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
      return {
        ...r,
        available_hours: String(
          capacity(r.date.slice(0, 7), r.res, r.scenario) /
            new Date(
              Number(r.date.slice(0, 4)),
              Number(r.date.slice(5, 7)),
              0,
            ).getDate(),
        ),
      };
    }),
    capacity_model_notes: d.capacity_model_notes.map((r) => ({
      ...r,
      equivalent_parallel_units: String(units.get(r.res) || 1),
    })),
  };
}
