/// <reference types="vite/client" />
import { parseCSV } from "./model/data";
import type { Data } from "./model/types";
const files = import.meta.glob("../data/*.csv", {
  query: "?url",
  import: "default",
  eager: true,
});
export async function loadData(): Promise<Data> {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(files).map(async ([p, url]) => [
        p.split("/").pop()!.replace(".csv", ""),
        parseCSV(
          await fetch(url as string).then((r) => {
            if (!r.ok) throw new Error("Нет CSV: " + p);
            return r.text();
          }),
        ),
      ]),
    ),
  );
}
