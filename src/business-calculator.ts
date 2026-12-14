import type { ShortageSlice } from "./model/shortage-scope";
import type { CampaignCommand } from "./model/campaign-types";
import type { Data, Workspace } from "./model/types";
export function businessCalculator() {
  let worker: Worker | undefined,
    id = 0;
  const pending = new Map<
    number,
    {
      resolve: (w: Workspace) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  function fail(error: Error) {
    worker?.terminate();
    worker = undefined;
    for (const t of pending.values()) {
      clearTimeout(t.timer);
      t.reject(error);
    }
    pending.clear();
  }
  return (
    data: Data,
    kind:
      | "approve-campaign-plan"
      | "initial"
      | "business"
      | "campaigns"
      | "campaign-command"
      | "shortage-auto"
      | "portfolio-aatp"
      | "shortage-all",
    month: string,
    workspace?: Workspace,
    command?: CampaignCommand,
    shortageSlice?: ShortageSlice,
  ) =>
    new Promise<Workspace>((resolve, reject) => {
      try {
        if (!worker) {
          worker = new Worker(new URL("./model/worker.ts", import.meta.url), {
            type: "module",
          });
          worker.onmessage = (e) => {
            const t = pending.get(e.data.id);
            if (!t) return;
            clearTimeout(t.timer);
            pending.delete(e.data.id);
            e.data.error
              ? t.reject(new Error(e.data.error))
              : t.resolve(e.data.workspace);
          };
          worker.onerror = (e) => {
            e.preventDefault();
            fail(
              new Error(
                "Не удалось запустить фоновый расчёт. Проверьте загрузку worker-файла.",
              ),
            );
          };
        }
        const task = ++id;
        pending.set(task, {
          resolve,
          reject,
          timer: setTimeout(
            () => fail(new Error("Превышено время фонового расчёта")),
            kind === "portfolio-aatp" || kind === "approve-campaign-plan"
              ? 600000
              : 180000,
          ),
        });
        worker.postMessage({
          id: task,
          data,
          kind,
          month,
          workspace,
          command,
          shortageSlice,
        });
      } catch (e) {
        reject(e as Error);
        fail(e as Error);
      }
    });
}
