import type { Config, Data, Order, Plan } from "./model/types";

/** Lazy construction keeps synchronous Worker errors inside boot's try/catch.
 * A failed worker stays failed; subsequent requests never wait for a lost event.
 */
export function createCalculator(
  createWorker = () =>
    new Worker(new URL("./model/worker.ts", import.meta.url), {
      type: "module",
    }),
  timeoutMs = 60000,
) {
  let worker: Worker | undefined;
  let failure: Error | undefined;
  let nextId = 0;
  const tasks = new Map<
    number,
    {
      resolve: (plan: Plan) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  function fail(error: Error) {
    failure = error;
    worker?.terminate();
    for (const t of tasks.values()) {
      clearTimeout(t.timer);
      t.reject(error);
    }
    tasks.clear();
  }
  return (data: Data, config: Config, orders: Order[]): Promise<Plan> =>
    new Promise((resolve, reject) => {
      if (failure) {
        reject(failure);
        return;
      }
      try {
        if (!worker) {
          worker = createWorker();
          worker.onmessage = (e) => {
            const { id, plan, error } = e.data;
            const task = tasks.get(id);
            if (!task) return;
            clearTimeout(task.timer);
            tasks.delete(id);
            error ? task.reject(new Error(error)) : task.resolve(plan);
          };
          worker.onerror = (e) => {
            e.preventDefault();
            fail(
              new Error(
                "Не удалось запустить фоновый расчёт. Проверьте загрузку worker-файла и настройки браузера.",
              ),
            );
          };
          worker.onmessageerror = () =>
            fail(
              new Error(
                "Не удалось получить результат фонового расчёта. Повторите загрузку.",
              ),
            );
        }
        const id = ++nextId;
        tasks.set(id, {
          resolve,
          reject,
          timer: setTimeout(
            () =>
              fail(
                new Error(
                  "Фоновый расчёт не ответил за отведённое время. Повторите загрузку.",
                ),
              ),
            timeoutMs,
          ),
        });
        worker.postMessage({ id, data, config, orders });
      } catch (error) {
        const reason =
          error instanceof Error ? error : new Error(String(error));
        fail(reason);
        reject(reason);
      }
    });
}
