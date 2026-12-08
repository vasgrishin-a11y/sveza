import type { Operation } from "./types";
/** All dependencies, not just the single route predecessor; no sibling-order fan-out. */
export function operationSelection(
  operations: Operation[],
  direct: (o: Operation) => boolean,
) {
  const by = new Map(operations.map((o) => [o.id, o])),
    children = new Map<string, string[]>();
  const deps = (o: Operation) => [
    ...new Set([o.predecessor, ...(o.dependencies || [])].filter(Boolean)),
  ];
  for (const o of operations)
    for (const id of deps(o))
      children.set(id, [...(children.get(id) || []), o.id]);
  const selected = new Set(operations.filter(direct).map((o) => o.id)),
    down = [...selected];
  for (let i = 0; i < down.length; i++)
    for (const id of children.get(down[i]) || [])
      if (!selected.has(id)) {
        selected.add(id);
        down.push(id);
      }
  const up = [...selected];
  for (let i = 0; i < up.length; i++) {
    const o = by.get(up[i]);
    if (o)
      for (const id of deps(o))
        if (by.has(id) && !selected.has(id)) {
          selected.add(id);
          up.push(id);
        }
  }
  return selected;
}
