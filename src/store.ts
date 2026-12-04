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
