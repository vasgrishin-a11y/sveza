import type { Data, Workspace } from "./types";
import { confirmOffer, offerOrder, replan, checkWorkspace } from "./orders";

/** An opt-in, atomic example. Uses real ATP/quota/scheduling code; no synthetic
 * confirmed lines or utilization percentages are injected. Original D-* stay intact. */
export function loadDemoPortfolio(d: Data, original: Workspace): Workspace {
  if (original.mode !== "network" || original.scenario !== "BASE")
    throw new Error("Живой пример доступен с базовым профилем мощностей.");
  if (original.orders.some((o) => o.id.startsWith("DEMO-")))
    throw new Error(
      "Демо-портфель уже загружен. Повторная загрузка не изменяет резервы.",
    );
  let w = structuredClone(original);
  for (const id of [
    "D-201",
    "D-202",
    "D-203",
    "D-204",
    "D-205",
    "D-206",
    "D-104",
  ]) {
    const template = w.orders.find((o) => o.id === id);
    if (!template) throw new Error(`Не найден шаблон ${id}`);
    const order = {
      ...structuredClone(template),
      id: "DEMO-" + id.slice(2),
      status: "REQUEST" as const,
      lines: [],
      revision: 0,
    };
    delete order.originalPromise;
    w.orders.push(order);
    const offer = offerOrder(d, w, order, "network");
    if (!offer.complete)
      throw new Error(
        `Демо-портфель не загружен: ${order.id} — ${offer.reasons.join("; ")}. Верните исходные квоты или сбросьте демо.`,
      );
    w = confirmOffer(d, w, order, offer);
  }
  w = replan(d, w, "network", {
    id: "DEMO-PRESS-REPAIR",
    plant: "KS",
    res: "KS_PRESS",
    start: "2027-04-13T00:00",
    end: "2027-04-18T00:00",
    reason: "Синтетический пример: ремонт пресса в Костроме 13–17 апреля",
  });
  const errors = checkWorkspace(d, w, "network");
  if (errors.length)
    throw new Error("Демо-портфель не загружен: " + errors.join("; "));
  w.journal.push({
    date: new Date().toISOString(),
    action: "Живой демо-портфель",
    detail:
      "7 заказов DEMO-* подтверждены через реальные квоты и расписание; добавлен учебный ремонт пресса. Исходные заявки Д-* сохранены.",
  });
  return w;
}
