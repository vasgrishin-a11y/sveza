import { compressSync, decompressSync, strToU8, strFromU8 } from "fflate";
import type { Workspace, Scenario, Mode } from "./model/types";
const KEY = "sveza-inplan-business-v8";
const LEGACY = "sveza-inplan-business-v7";
const encode = (s: string) => {
  const bytes = compressSync(strToU8(s));
  let binary = "";
  for (let i = 0; i < bytes.length; i++)
    binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
};
const decode = (s: string) =>
  strFromU8(decompressSync(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
export function saveWorkspaces(w: Record<string, Workspace>) {
  localStorage.setItem(KEY, encode(JSON.stringify(w)));
}
/** Preserve identities, snapshots and immutable promises. Old calculated results need the new model. */
export function migrateWorkspaces(
  previous: Record<string, Workspace>,
): Record<string, Workspace> {
  const migrated = structuredClone(previous);
  for (const [id, w] of Object.entries(migrated)) {
    w.meta ||= {
      caseId: id,
      caseName: w.config.name || "Перенесённая версия",
      editionId: "MIGRATED",
      editionName: "Перенесённые версии",
      parent: "v7",
      createdAt: new Date().toISOString(),
      parameters: structuredClone(w.config),
    };
    w.meta.caseId = id;
    delete w.approvedCalculation;
    w.needsRecalculation = true;
    w.journal.push({
      date: new Date().toISOString(),
      action: "Перенос версии",
      detail:
        "Сохранены параметры, история утверждений и исходные обещания. Результаты пересчитываются по новой модели, требуется повторное утверждение.",
    });
  }
  return migrated;
}
export function loadWorkspaces(): Record<string, Workspace> {
  for (const key of [KEY, LEGACY])
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(decode(raw));
        return key === LEGACY ? migrateWorkspaces(saved) : saved;
      }
    } catch {
      /* Keep legacy storage untouched, including when the newer record is damaged. */
    }
  return {};
}
export function resetStorage() {
  for (const key of [KEY, LEGACY]) {
    localStorage.removeItem(key);
    localStorage.removeItem(key + "-ui");
  }
}
export function saveUI(state: unknown) {
  localStorage.setItem(KEY + "-ui", JSON.stringify(state));
}
export function loadUI(): Record<string, string> {
  for (const key of [KEY, LEGACY])
    try {
      const raw = localStorage.getItem(key + "-ui");
      if (raw) {
        const ui = JSON.parse(raw);
        if (ui.screen === "compare") {
          ui.screen = "plan";
          ui.detailTab = "versions";
        }
        return ui;
      }
    } catch {}
  return {};
}
export const workspaceKey = (mode: Mode, scenario: Scenario) =>
  mode + "|" + scenario;

// v9 deliberately starts with one fresh demo baseline; old localStorage versions
// are not imported into the new model. IDB keeps each version in a separate record.
const DB_NAME = "sveza-planning-v9";
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  return (database ||= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("versions");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
    request.onblocked = () =>
      reject(new Error("Закройте другую вкладку для обновления хранилища"));
  }));
}
export async function loadDatabase(): Promise<Record<string, Workspace>> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("versions", "readonly"),
      out: Record<string, Workspace> = {};
    const cursor = tx.objectStore("versions").openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (c) {
        out[String(c.key)] = c.value;
        c.continue();
      }
    };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
  });
}
let saveQueue = Promise.resolve();
const queuedVersions = new Map<string, unknown[]>();
let queuedIds = "";
function signature(w: Workspace) {
  return [
    w,
    w.revision,
    w.calculatedAt,
    w.approvedCalculation,
    w.operations,
    w.orders,
    w.config,
    w.versions,
    w.journal.length,
    w.campaignPrograms,
    w.planningIssues,
    w.productionOrders,
    w.shortageSelection,
    w.shortageScope,
    w.portfolioAATP,
    w.shortageTarget,
    w.shortageActions,
    w.shortageDecision,
  ];
}
/** Only the changed version is cloned/written; deletions are atomic with the write.
 * UI-only actions can omit changedId and never rewrite large planning records. */
export function saveDatabase(
  workspaces: Record<string, Workspace>,
  changedId?: string,
) {
  const ids = Object.keys(workspaces),
    stamp =
      changedId && workspaces[changedId]
        ? signature(workspaces[changedId])
        : undefined,
    previous = changedId ? queuedVersions.get(changedId) : undefined;
  const changed =
    !!stamp && (!previous || stamp.some((v, i) => v !== previous[i]));
  if (!changed && queuedIds === ids.join("|")) return saveQueue;
  const entry =
    changed && changedId ? structuredClone(workspaces[changedId]) : undefined;
  if (changedId && stamp) queuedVersions.set(changedId, stamp);
  queuedIds = ids.join("|");
  const task = saveQueue
    .catch(() => {})
    .then(async () => {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("versions", "readwrite"),
          store = tx.objectStore("versions");
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          try {
            for (const key of keys.result)
              if (!ids.includes(String(key))) store.delete(key);
            if (entry && changedId) store.put(entry, changedId);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("Сохранение прервано"));
      });
    })
    .catch((error) => {
      if (changedId) queuedVersions.delete(changedId);
      queuedIds = "";
      throw error;
    });
  saveQueue = task;
  return task;
}
export async function clearDatabase() {
  await saveQueue.catch(() => {});
  queuedVersions.clear();
  queuedIds = "";
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("versions", "readwrite");
    tx.objectStore("versions").clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
