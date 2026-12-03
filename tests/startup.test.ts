import { test } from "node:test";
import assert from "node:assert/strict";
import { createCalculator } from "../src/calculator";
import { fetchText } from "../src/model/http";
import { defaults, type Data } from "../src/model/types";

class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  terminated = false;
  postMessage(_data: unknown) {}
  terminate() {
    this.terminated = true;
  }
}
const data = {} as Data;
test("Worker constructor failure rejects inside calculate, not at module evaluation", async () => {
  const calculate = createCalculator(() => {
    throw new Error("Worker blocked");
  });
  await assert.rejects(calculate(data, defaults("BASE"), []), /Worker blocked/);
  await assert.rejects(calculate(data, defaults("BASE"), []), /Worker blocked/);
});
test("Worker load errors reject every pending task and future tasks, with no lost error event", async () => {
  const worker = new FakeWorker();
  const calculate = createCalculator(() => worker as unknown as Worker);
  const first = assert.rejects(
    calculate(data, defaults("BASE"), []),
    /фоновый расчёт/,
  );
  const second = assert.rejects(
    calculate(data, defaults("BASE"), []),
    /фоновый расчёт/,
  );
  worker.onerror!({ preventDefault() {} } as ErrorEvent);
  await Promise.all([first, second]);
  assert.equal(worker.terminated, true);
  await assert.rejects(calculate(data, defaults("BASE"), []), /фоновый расчёт/);
});
test("A silent worker is terminated after a bounded wait", async () => {
  const worker = new FakeWorker();
  const calculate = createCalculator(() => worker as unknown as Worker, 5);
  await assert.rejects(calculate(data, defaults("BASE"), []), /не ответил/);
  assert.equal(worker.terminated, true);
});
test("Successful worker messages settle only their matching task", async () => {
  const worker = new FakeWorker();
  const calculate = createCalculator(() => worker as unknown as Worker);
  const promise = calculate(data, defaults("BASE"), []);
  worker.onmessage!({
    data: { id: 99, plan: { id: "wrong" } },
  } as MessageEvent);
  worker.onmessage!({ data: { id: 1, plan: { id: "ready" } } } as MessageEvent);
  assert.equal((await promise).id, "ready");
});
test("Data loads reject HTML fallback pages instead of parsing them as CSV", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("<html>SPA fallback</html>", {
        headers: { "Content-Type": "text/html" },
      }),
  );
  await assert.rejects(fetchText("/missing.csv"), /сервер вернул HTML/);
});
test("Network timeout includes reading the response body", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, options?: RequestInit) => {
      const stream = new ReadableStream({
        start(controller) {
          options?.signal?.addEventListener("abort", () =>
            controller.error(new Error("aborted")),
          );
        },
      });
      return new Response(stream);
    },
  );
  await assert.rejects(fetchText("/stalled.csv", 5), /Истекло время загрузки/);
});
