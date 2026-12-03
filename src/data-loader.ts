/// <reference types="vite/client" />
import { parseCSV } from "./model/data";
import { fetchText } from "./model/http";
import type { Data } from "./model/types";
const files = import.meta.glob("../data/*.csv", {
  query: "?url",
  import: "default",
  eager: true,
});
export async function loadData(
  onProgress?: (completed: number, total: number) => void,
): Promise<Data> {
  let completed = 0;
  const entries = Object.entries(files);
  return Object.fromEntries(
    await Promise.all(
      entries.map(async ([p, url]) => {
        const rows = parseCSV(await fetchText(url as string));
        onProgress?.(++completed, entries.length);
        return [p.split("/").pop()!.replace(".csv", ""), rows];
      }),
    ),
  );
}
