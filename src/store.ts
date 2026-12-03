import { compressSync, decompressSync, strToU8, strFromU8 } from "fflate";
import type { Workspace, Scenario, Mode } from "./model/types";
const KEY = "sveza-inplan-business-v5";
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
export function loadWorkspaces(): Record<string, Workspace> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(decode(raw)) : {};
  } catch {
    return {};
  }
}
export function resetStorage() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(KEY + "-ui");
}
export function saveUI(state: unknown) {
  localStorage.setItem(KEY + "-ui", JSON.stringify(state));
}
export function loadUI(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY + "-ui") || "{}");
  } catch {
    return {};
  }
}
export const workspaceKey = (mode: Mode, scenario: Scenario) =>
  mode + "|" + scenario;
