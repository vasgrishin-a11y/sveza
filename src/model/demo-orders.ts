import { num, type Data, type Workspace } from "./types";
/** Fixed source fixtures apply only to untouched baseline requests, never accepted promises. */
export function applyDemoRequestProfile(d: Data, w: Workspace, fresh = false) {
  if (w.meta?.caseId !== "CASE-BASE") return;
  for (const o of w.orders) {
    if (o.status !== "REQUEST" || o.revision !== 0 || o.originalPromise)
      continue;
    const row = d.demo_order_profile?.find(
      (r) =>
        r.order === o.id &&
        r.item === o.item &&
        Math.abs(num(r.original_qty) - o.qty) < 1e-6 &&
        (fresh || r.original_requested === o.requested),
    );
    if (row) {
      o.requested = row.requested;
      o.releaseDate = row.release_date;
    }
  }
}
