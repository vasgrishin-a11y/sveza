import { initialBusiness } from "../../src/model/business-engine";
import type { Data } from "../../src/model/types";
/** Explicit pre-V14 committed portfolio fixture. New demo startup is tested separately as all requests. */
export function committedBusiness(d: Data) {
  const w = initialBusiness(d, true);
  for (const o of w.orders) if (o.lines.length) o.status = "CONFIRMED";
  return w;
}
