/// <reference lib="webworker" />
import { calculateIBP } from "./ibp";
self.onmessage = (e) => {
  const { id, data, config, orders } = e.data;
  try {
    self.postMessage({ id, plan: calculateIBP(data, config, orders) });
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message });
  }
};
