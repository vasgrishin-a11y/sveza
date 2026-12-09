import { orderOTIF } from "./order-service";
import type { Data, Order, PromiseLine, Workspace } from "./types";
export const stockLine = (l: PromiseLine) =>
  l.source === "STOCK" || l.source === "Запас точного SKU";
/** Final FG operation end, not input availability or the customer delivery date. */
export function productionDate(w: Workspace, o: Order, l: PromiseLine) {
  if (stockLine(l)) return "";
  const batches = new Set([
    l.batch,
    ...(w.campaigns || [])
      .filter((c) => c.assignments?.some((a) => a.lineId === l.id))
      .map((c) => c.id),
  ]);
  const ends = w.operations
    .filter((op) => batches.has(op.batch) && op.item === o.item)
    .map((op) => op.end.slice(0, 10))
    .sort();
  return ends.at(-1) || l.ready || "";
}
export const forecastOrder = (o: Order): Order =>
  o.status === "REQUEST" && o.aatpProposal
    ? { ...o, lines: o.aatpProposal.lines }
    : o;
export function outsideOTIF(d: Data, o: Order) {
  const forecast = forecastOrder(o);
  return (
    (o.status === "CONFIRMED" ||
      (o.status === "REQUEST" && !!o.aatpProposal)) &&
    !orderOTIF(d, forecast).good
  );
}
export function portfolioOrders(
  d: Data,
  orders: Order[],
  filter: string = "all",
) {
  return orders.filter((o) =>
    filter === "request"
      ? o.status === "REQUEST"
      : filter === "confirmed"
        ? o.status === "CONFIRMED"
        : filter === "outside"
          ? outsideOTIF(d, o)
          : true,
  );
}
