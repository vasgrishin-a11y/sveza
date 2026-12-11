import { isApproved } from "../model/presentation";
import type { Workspace } from "../model/types";
import { badge, esc, date } from "./helpers";

export function approvalStatus(w: Workspace, detail = true) {
  const approved = isApproved(w);
  const stale =
    !!w.needsRecalculation || (!!w.approvedCalculation && !approved);
  const label = approved
    ? "Утверждена"
    : !w.plan
      ? "Не рассчитана"
      : stale
        ? "Требуется пересчёт"
        : "Рассчитана";
  const at = approved
    ? w.versions.filter((v) => !v.bootstrap).at(-1)?.approvedAt
    : undefined;
  return `<span class="version-approval" data-approval="${approved ? "approved" : stale ? "stale" : "calculated"}">${badge(label, approved ? "green" : stale ? "amber" : "")}${detail ? `<small>${approved ? (at ? `${date(at)} · ${esc(at.slice(11, 16))} UTC` : "Утверждён текущий расчёт") : !w.plan ? "Требуется расчёт" : stale ? "Предыдущее утверждение недействительно" : "Не утверждена"}</small>` : ""}</span>`;
}
