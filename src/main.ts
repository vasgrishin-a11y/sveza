import { campaignCreateForm } from "./ui/campaign-create";
import { defaultMarginTarget } from "./model/demand-economics";
import {
  orderOperationSelection,
  orderOperationScopes,
} from "./model/order-gantt";
import { portfolioAATPOptions } from "./model/portfolio-aatp";
import {
  baselineWorkspace,
  inheritBaselinePortfolio,
} from "./model/version-portfolio";
import { productionDate } from "./model/order-timeline";
import {
  resetConfirmations,
  releaseProvisionalForecast,
} from "./model/portfolio-aatp";
import { resourceRunCard } from "./ui/campaign-sequences";
import { hasCampaigns } from "./model/processes";
import { processRecipe } from "./model/technology";
import { TECHNOLOGY_REVISION } from "./model/processes";
import { settingValue } from "./model/settings";
import { itemSlice, itemData } from "./model/item-selection";
import {
  refreshPortfolio,
  rollbackApproval,
  applyShortageActions,
  recordShortageDecision,
} from "./model/decisions";
import { createProductionOrder } from "./model/production-orders";
import { productionOrderCard } from "./ui/production-orders";
import {
  versionEditor,
  bindVersionEditor,
  readVersionSettings,
} from "./ui/version-editor";
import { plantSlice, plantData } from "./model/plant-selection";
import { enhanceTables } from "./ui/table-tools";
import { mountChain } from "./ui/chain";
import { quantityFactor, presentation, isApproved } from "./model/presentation";
import {
  MONTHS,
  selectedMonths,
  inPeriod,
  lastPeriod,
} from "./model/selection";
import { periodFilter, periodLabel } from "./ui/periods";
import {
  planningScreen,
  planningCard,
  planningImpact,
} from "./ui/campaign-planning";
import { campaignStateKey } from "./model/campaign-transaction";
import type { CampaignCommand } from "./model/campaign-types";
import "./style.css";
import { loadData } from "./data-loader";
import { fetchText } from "./model/http";
import { validateData } from "./model/data";
import {
  businessData,
  configuredData,
  monthlySchedulingData,
} from "./model/business-data";
import { businessCalculator } from "./business-calculator";
import {
  type Data,
  type Workspace,
  type Order,
  type Offer,
  type Config,
  type Down,
  sum,
  num,
  addDays,
} from "./model/types";
import {
  loadWorkspaces,
  loadDatabase,
  saveDatabase,
  clearDatabase,
  saveWorkspaces,
  loadUI,
  saveUI,
  resetStorage,
} from "./store";
import {
  createWorkspace,
  offerOrder,
  confirmOffer,
  cancelOrder,
  quotas,
  quotaUsage,
  changePromise,
  shipLine,
} from "./model/orders";
import { controlIBP } from "./model/ibp";
import { moveCampaign } from "./model/campaigns";
import { checkSchedule } from "./model/scheduler";
import { esc, fmt, month, date, icon, btn, groupNames } from "./ui/helpers";
import type { UIState, Context } from "./ui/context";
import { overview } from "./ui/overview";
import { planScreen, compareScreen } from "./ui/plan";
import { ordersScreen } from "./ui/orders";
import { ganttScreen } from "./ui/gantt";
import { routesScreen, sourcesScreen } from "./ui/routes";
import { mapNodeDetails } from "./ui/map";
import { COST_LABELS } from "./model/economics";
import { approvalReview } from "./ui/workspace";
import { exportWorkspace } from "./export";
const root = document.querySelector<HTMLDivElement>("#app")!;
const ui: UIState = {
  screen: "overview",
  mode: "network",
  scenario: "BASE",
  month: "2027-01",
  plant: "ALL",
  group: "ALL",
  orderId: "",
  role: "Руководитель",
  redistributed: false,
  ganttStart: "2027-01-01",
  ganttOnly: false,
  routeItem: "FILM",
  compare: "",
  detailTab: "plan",
  search: "",
  mapRoutes: true,
  editionId: "ED-2027-01",
  caseId: "CASE-BASE",
  analyticsUnit: "M3",
  granularity: "group",
  ganttDays: 31,
  ganttLinks: true,
  ganttCascade: true,
  ganttSelected: [],
  ...loadUI(),
};
let originalData: Data;
let data: Data,
  world: any,
  workspaces: Record<string, Workspace> = {},
  busy = false,
  modal = "",
  offer: Offer | undefined,
  draft: Order | undefined;
let periodOpen = false;
let campaignPreview:
  | { workspace: Workspace; state: string; caseId: string; month: string }
  | undefined;
const engine = businessCalculator();
const key = () => ui.caseId || "CASE-BASE";
const ws = () => workspaces[key()];
const nav = [
  ["overview", "grid", "Обзор дивизиона"],
  ["plan", "chart", "Месячный план IBP"],
  ["planning", "route", "Планирование кампаний"],
  ["orders", "orders", "Управление заказами"],
  ["gantt", "gantt", "Графикование кампаний"],
  ["routes", "route", "Технологии"],
];
const titles: Record<string, [string, string]> = {
  planning: [
    "Планирование кампаний",
    "Месячный объём → совместимые кампании → лоты → ресурсное расписание",
  ],
  overview: [
    "Обзор дивизиона",
    "Бизнес-план, экономика, клиентский сервис и ограничения",
  ],
  plan: [
    "Месячный план IBP",
    "Спрос → выпуск → материалы → ресурсы → обязательства",
  ],
  service: [
    "Клиентский сервис и риски",
    "Прогноз отгрузок относительно исходных обещаний",
  ],
  orders: [
    "Управление заказами",
    "Портфель, квоты, обеспечение и обещания клиентам",
  ],
  gantt: [
    "Графикование кампаний",
    "Заказы и прогноз в едином ресурсном расписании",
  ],
  compare: ["Сравнение решений", "Версии: экономика, сервис и параметры"],
  routes: ["Технологии", "Продукты, материалы и производственные переделы"],
  sources: ["Данные и методика", "Демо-модель, источники и допущения"],
};
function context(): Context {
  const selection = ui.plants?.length
    ? ui.plants
    : ui.plant === "ALL"
      ? []
      : [ui.plant];
  const viewData = itemData(
    plantData(
      {
        ...data,
        inventory_policy: data.inventory_policy.map((r) => ({
          ...r,
          norm_safety_qty: r.norm_safety_qty ?? r.safety_qty,
          norm_target_qty: r.norm_target_qty ?? r.target_qty,
          safety_qty: String(
            Number(r.safety_qty) * settingValue(data, ws().config, "safety", r),
          ),
          target_qty: String(
            Number(r.target_qty) * settingValue(data, ws().config, "target", r),
          ),
        })),
      },
      ws().plan!,
      selection,
    ),
    ui.items || [],
  );
  const selectedWorkspace = (w: Workspace) =>
    itemSlice(plantSlice(w, selection, data), ui.items || [], data);
  const projected = ["overview", "plan", "compare", "service"].includes(
    ui.screen,
  )
    ? presentation(viewData, selectedWorkspace(ws()), ui.analyticsUnit || "M3")
    : ui.screen === "gantt"
      ? { d: data, w: ws() }
      : { d: viewData, w: selectedWorkspace(ws()) };
  return {
    networkOrders: ws().orders.map((o) => ({
      ...o,
      qty: o.qty * quantityFactor(data, o.item, ui.analyticsUnit || "M3"),
      ibpCoverage: o.ibpCoverage?.map((l) => ({
        ...l,
        qty: l.qty * quantityFactor(data, o.item, ui.analyticsUnit || "M3"),
      })),
    })),
    d: projected.d,
    w: projected.w,
    ui,
    world,
    busy,
    offer,
    draft,
    dataErrors: [],
    workspaces: Object.values(workspaces).map((w) =>
      ["overview", "plan", "compare", "service"].includes(ui.screen)
        ? presentation(viewData, selectedWorkspace(w), ui.analyticsUnit || "M3")
            .w
        : selectedWorkspace(w),
    ),
  };
}
let storageWarning = "";
let pendingSaves = 0;
window.addEventListener("beforeunload", (e) => {
  if (pendingSaves || storageWarning) {
    e.preventDefault();
    e.returnValue = "";
  }
});
function storageIndicator() {
  const indicator = document.getElementById("storage-warning");
  if (indicator) {
    indicator.hidden = !storageWarning;
    indicator.title = storageWarning;
    indicator.setAttribute(
      "aria-label",
      storageWarning || "Предупреждение о сохранении",
    );
  }
}
function persist() {
  pendingSaves++;
  document.documentElement.dataset.saving = "true";
  try {
    saveUI(ui);
  } catch {}
  void saveDatabase(workspaces, key())
    .then(() => {
      storageWarning = "";
      storageIndicator();
    })
    .catch((error) => {
      storageWarning =
        "Данные рассчитаны, но не сохранены. " +
        error.message +
        ". Повторите сохранение перед закрытием вкладки.";
      storageIndicator();
    })
    .finally(() => {
      pendingSaves--;
      document.documentElement.dataset.saving = String(pendingSaves > 0);
    });
}
function toast(text: string, kind = "success") {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 6500);
}
function normalizeExecutionSelection() {
  if (ui.screen === "gantt") {
    ui.months = [ui.month];
    ui.plants = undefined;
    if (ui.screen === "gantt" && ui.plant === "ALL") ui.plant = "KS";
    if (!ui.ganttStart.startsWith(ui.month)) ui.ganttStart = ui.month + "-01";
  }
}
function navigate(id: string) {
  if (id === "service") id = "orders";
  if (id === "compare") {
    id = "versions";
  }
  const finance = id === "economics";
  if (finance) id = "overview";
  if (["stocks", "loads", "shortage", "versions"].includes(id)) {
    ui.detailTab = id;
    ui.screen = "plan";
  } else {
    ui.screen = id;
    if (id === "plan") ui.detailTab = "plan";
  }
  modal = "";
  offer = undefined;
  draft = undefined;
  persist();
  render();
  if (finance)
    document.getElementById("cost-panel")?.scrollIntoView({ block: "start" });
  else window.scrollTo(0, 0);
}
function modalOpen(title: string, body: string, wide = false) {
  modal = `<div class="modal-backdrop"><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-action="close-modal" aria-label="Закрыть">×</button></div><div class="modal-body">${body}</div></section></div>`;
  render();
  setTimeout(
    () =>
      document
        .querySelector<HTMLElement>(".modal input,.modal select,.modal button")
        ?.focus(),
    0,
  );
}
function render() {
  normalizeExecutionSelection();
  if (!data || !ws()) {
    root.innerHTML =
      '<div class="boot"><h1>In.Plan</h1><p>Формируем Бизнес-план, портфель и январские кампании…</p></div>';
    return;
  }
  const w = ws(),
    c = context(),
    [title, sub] = titles[ui.screen] || titles.overview;
  document.body.dataset.nav = ui.navTop
    ? "top"
    : ui.navCollapsed
      ? "collapsed"
      : "left";
  const content =
    ui.screen === "overview"
      ? overview(c)
      : ui.screen === "plan"
        ? planScreen(c)
        : ui.screen === "orders"
          ? ordersScreen(c)
          : ui.screen === "planning"
            ? planningScreen(c)
            : ui.screen === "gantt"
              ? ganttScreen(c)
              : ui.screen === "service"
                ? ordersScreen(c)
                : ui.screen === "compare"
                  ? compareScreen(c)
                  : ui.screen === "routes"
                    ? routesScreen(c)
                    : sourcesScreen(c);
  const editions = Object.values(workspaces).map((w) => w.meta!);
  const hadProductTree = !!root.querySelector(".product-tree"),
    openProductBranches = new Set(
      [
        ...root.querySelectorAll<HTMLDetailsElement>(
          "[data-product-branch][open]",
        ),
      ].map((el) => el.dataset.productBranch),
    );
  root.innerHTML = `<a class="skip-link" href="#main-content">Перейти к содержимому</a><aside class="sidebar" aria-label="Основная навигация"><a class="brand" href="#overview" data-action="navigate" data-id="overview"><img class="inplan-logo" src="${import.meta.env.BASE_URL}brand/inplan-logo.png" alt="In.Plan" width="158" height="42"/></a><div class="workspace-brand"><div class="sveza-logo">свеза<span>↗</span></div><div>Плитный дивизион<span>Интегрированное планирование</span></div></div><nav>${nav.map(([id, ic, label]) => `<button class="nav-item ${ui.screen === id ? "active" : ""}" data-action="navigate" data-id="${id}" title="${label}">${icon(ic, 19)}<span>${label}</span></button>`).join("")}</nav><div class="sidebar-bottom"><button class="nav-item" data-action="navigate" data-id="sources">${icon("help", 18)}<span>Данные и методика</span></button><button class="nav-item" data-action="reset">${icon("refresh", 18)}<span>Сбросить демо</span></button><div class="offline">Демо-данные · автономно</div></div></aside><div class="main-shell"><header class="topbar"><div class="navigation-tools"><button class="icon-btn" data-action="nav-collapse" aria-label="${ui.navCollapsed ? "Развернуть" : "Свернуть"} меню" aria-expanded="${!ui.navCollapsed}">☰</button><button class="icon-btn" data-action="nav-position" aria-label="${ui.navTop ? "Перенести меню влево" : "Перенести меню наверх"}">▤</button><span>Свеза / Планирование 2027</span></div><button id="storage-warning" class="storage-warning" data-action="storage-details" aria-label="${esc(storageWarning || "Предупреждение о сохранении")}" title="${esc(storageWarning)}" ${storageWarning ? "" : "hidden"}>⚠</button><span class="environment">ДЕМО-МОДЕЛЬ · на 01.01.2027</span></header><main id="main-content" tabindex="-1"><div class="page-heading"><div><div class="eyebrow">IN.PLAN / ПЛИТНЫЙ ДИВИЗИОН</div><h1>${title}</h1><p>${sub}</p></div><div class="heading-actions">${btn("↓ Экспорт Excel", "export", "outline")}${btn("Создать версию", "config", "primary")}</div></div><div class="filterbar"><label>Версия<select id="edition" aria-label="Версия">${editions.map((e) => `<option value="${esc(e.caseId)}" ${e.caseId === w.meta?.caseId ? "selected" : ""}>${esc(e.caseName)}</option>`).join("")}</select></label>${periodFilter(ui, periodOpen)}<label>Комбинат<select id="plant">${ui.screen === "gantt" ? "" : '<option value="ALL">Все комбинаты</option>'}${data.loc
    .filter((l) => l.loc_type === "PLANT")
    .map(
      (l) =>
        `<option value="${l.loc}" ${ui.plant === l.loc ? "selected" : ""}>${esc(l.locdescr.replace("Свеза ", ""))}</option>`,
    )
    .join("")}</select>${
    ui.screen === "gantt"
      ? ""
      : `<details class="plant-multi"><summary>${ui.plants?.length ? ui.plants.length + " выбрано" : "Мультивыбор"}</summary><div><button type="button" class="btn subtle" data-action="clear-plant">Сбросить · Все комбинаты</button>${data.loc
          .filter((l) => l.loc_type === "PLANT")
          .map(
            (l) =>
              `<label><input type="checkbox" data-plant="${l.loc}" ${(!ui.plants?.length && ui.plant === "ALL") || (ui.plants || [ui.plant]).includes(l.loc) ? "checked" : ""}/> ${esc(l.locdescr.replace("Свеза ", ""))}</label>`,
          )
          .join("")}</div></details>`
  }</label><label>Продукция<select id="group">${Object.entries(groupNames)
    .filter(([g]) => g !== "FILM")
    .map(
      ([g, name]) =>
        `<option value="${g}" ${ui.group === g ? "selected" : ""}>${name}</option>`,
    )
    .join(
      "",
    )}</select><details class="sku-multi"><summary>${ui.items?.length ? ui.items.length + " SKU" : "Все SKU"}</summary><div><button type="button" class="btn subtle" data-action="clear-items">Выбрать все / сбросить</button>${data.item
    .filter((i) => i.itemtype === "FG")
    .map(
      (i) =>
        `<label><input type="checkbox" data-sku="${esc(i.item)}" ${!ui.items?.length || ui.items.includes(i.item) ? "checked" : ""}/> ${esc(i.proddescr)}</label>`,
    )
    .join(
      "",
    )}</div></details></label><label>Единица объёмов<select id="analytics-unit"><option value="M3" ${ui.analyticsUnit === "M3" ? "selected" : ""}>м³</option><option value="T" ${ui.analyticsUnit === "T" ? "selected" : ""}>т</option></select></label></div><div class="versionbar"><span>Версия: <b>${esc(w.meta?.caseName)}</b> · ${isApproved(w) ? "Утверждена" : "Рассчитана · не утверждена"} ${busy ? '<span class="calculating">· Расчёт…</span>' : ""}</span><span>Все Δ к <b>Бизнес-плану 2027</b> · ${btn("Параметры", "show-parameters", "subtle")}</span></div>${content}<footer><span>In.Plan × Свеза · Синтетические БП, заказы и условия, не отчётность компании</span><button data-action="navigate" data-id="sources">Методика и источники</button></footer></main></div><div id="modal-root">${modal}</div>${busy ? '<div class="busy-curtain" role="status">Пересчитываем план и ресурсные кампании…</div>' : ""}`;
  if (hadProductTree)
    root
      .querySelectorAll<HTMLDetailsElement>("[data-product-branch]")
      .forEach(
        (el) => (el.open = openProductBranches.has(el.dataset.productBranch)),
      );
  root
    .querySelectorAll<HTMLInputElement>("input[data-indeterminate]")
    .forEach((el) => (el.indeterminate = true));
  enhanceTables(root, ui.screen + "|" + ui.detailTab + "|" + ui.caseId);
  mountChain(c, (id) =>
    modalOpen("Объект цепочки", mapNodeDetails(c, id), true),
  );
  root
    .querySelectorAll<HTMLElement>(
      ".table-wrap,.table-scroll,.gantt-scroll,.stage-process",
    )
    .forEach((el) => {
      el.tabIndex = 0;
      el.setAttribute("role", "region");
      el.setAttribute(
        "aria-label",
        el.closest("section")?.querySelector("h2")?.textContent ||
          "Таблица данных",
      );
    });
}
function readPortfolioAATPSettings() {
  const saved = ws().portfolioAATP || {
    minimumMargin: defaultMarginTarget(data),
    expandWindow: false,
    toleranceDays: 10,
  };
  const margin = document.getElementById(
    "aatp-margin",
  ) as HTMLInputElement | null;
  const expand = document.getElementById(
    "aatp-expand",
  ) as HTMLInputElement | null;
  const days = document.getElementById("aatp-days") as HTMLInputElement | null;
  ws().portfolioAATP = {
    minimumMargin: margin
      ? margin.value === ""
        ? NaN
        : Number(margin.value)
      : saved.minimumMargin,
    expandWindow: expand ? expand.checked : saved.expandWindow,
    toleranceDays: days
      ? days.value === ""
        ? NaN
        : Number(days.value)
      : saved.toleranceDays,
  };
}

function focusOrderGantt(
  selected: string[],
  preferred = { plant: ui.plant, month: ui.month },
) {
  const scopes = orderOperationScopes(ws(), selected);
  const scope =
    scopes.find(
      (s) => s.plant === preferred.plant && s.month === preferred.month,
    ) || scopes[0];
  const order = ws().orders.find((o) => selected.includes(o.id));
  const line =
    order?.lines.find((l) => l.source !== "STOCK") || order?.lines[0];
  ui.ganttSelected = [...selected];
  ui.plant =
    scope?.plant || line?.plant || (ui.plant === "ALL" ? "KS" : ui.plant);
  ui.month = scope?.month || line?.promised.slice(0, 7) || ui.month;
  ui.months = [ui.month];
  ui.plants = undefined;
  ui.ganttStart = ui.month + "-01";
  ui.ganttHour = 0;
  ui.ganttDays = 31;
  ui.group = "ALL";
  ui.items = undefined;
  ui.ganttPools = [];
  ui.ganttCollapsed = [];
  ui.ganttLinks = true;
}

async function ensureCampaigns() {
  if (ui.screen !== "gantt") return;
  if (
    ui.ganttSelected?.length &&
    orderOperationSelection(ws(), ui.ganttSelected).size
  )
    return;
  if (!(ws().reconciliation || []).some((r) => r.month === ui.month)) {
    busy = true;
    render();
    try {
      workspaces[key()] = await engine(data, "campaigns", ui.month, ws());
      persist();
    } finally {
      busy = false;
      render();
    }
  }
}
function configModal(edit = false) {
  modalOpen(
    edit ? "Параметры версии" : "Версии · создать и настроить",
    versionEditor(data, ws(), Object.values(workspaces), edit),
    true,
  );
  bindVersionEditor(data);
}
function readOrder(): Order {
  const form = document.querySelector<HTMLFormElement>("#order-form");
  const old =
    draft || ws().orders.find((o) => o.id === ui.orderId) || ws().orders[0];
  if (!form || old.status === "CONFIRMED" || old.status === "SHIPPED")
    return old;
  const f = new FormData(form);
  const next: Order = {
    ...old,
    id: String(f.get("id")),
    customer: String(f.get("customer")),
    segment: String(f.get("segment")),
    item: String(f.get("item")),
    qty: num(f.get("qty")),
    requested: String(f.get("requested")),
    split: f.has("split"),
    multiplant: f.has("multiplant"),
    startFrom: String(f.get("startFrom")) as "log" | "veneer",
  };
  if (
    next.customer !== old.customer ||
    next.item !== old.item ||
    next.requested.slice(0, 7) !== old.requested.slice(0, 7)
  )
    delete next.ibpCoverage;
  else if (next.ibpCoverage) {
    let left = next.qty;
    next.ibpCoverage = next.ibpCoverage
      .map((l) => {
        const qty = Math.min(left, l.qty);
        left -= qty;
        return { ...l, qty };
      })
      .filter((l) => l.qty > 0);
  }
  return next;
}
async function recalcMonth() {
  busy = true;
  modal = "";
  render();
  try {
    workspaces[key()] = await engine(data, "business", ui.month, ws());
    persist();
  } finally {
    busy = false;
    render();
  }
}
async function previewPlanning(command: CampaignCommand) {
  if (selectedMonths(ui).length !== 1)
    throw new Error("Для изменения кампаний выберите один месяц");
  const state = campaignStateKey(ws(), ui.month),
    caseId = key(),
    month = ui.month;
  campaignPreview = undefined;
  busy = true;
  modal = "";
  render();
  try {
    const workspace = await engine(
      data,
      "campaign-command",
      month,
      ws(),
      command,
    );
    if (
      caseId !== key() ||
      month !== ui.month ||
      state !== campaignStateKey(ws(), month)
    )
      throw new Error("Версия изменилась; повторите предпросмотр");
    campaignPreview = { workspace, state, caseId, month };
    modalOpen(
      "Предпросмотр изменения кампаний",
      planningImpact(context(), { ...context(), w: workspace }),
      true,
    );
  } finally {
    busy = false;
    render();
  }
}
async function action(a: string, id: string) {
  if (a === "period-all" || a === "period-reset") {
    if (busy) return;
    ui.months = a === "period-all" ? [...MONTHS] : ["2027-01"];
    ui.month = ui.months[0];
    ui.ganttStart = ui.month + "-01";
    periodOpen = true;
    persist();
    render();
    return;
  }
  if (a === "period-close") {
    periodOpen = false;
    render();
    return;
  }

  if (busy && a !== "close-modal") return;
  if (a === "planning-stage") {
    ui.planningStage = id as UIState["planningStage"];
    persist();
    render();
    return;
  }
  if (a === "planning-card") {
    modalOpen("Карточка кампании", planningCard(context(), id), true);
    return;
  }
  if (a === "planning-gantt") {
    const g = Object.values(ws().campaignPrograms || {})
      .flatMap((p) => p.campaigns)
      .find((g) => g.id === id);
    if (g) {
      ui.plant = g.plant;
      ui.month = g.month;
      ui.months = [g.month];
    }
    ui.ganttSelected = g
      ? [g.id, ...g.assignments.filter((a) => a.orderId).map((a) => a.orderId)]
      : [];
    const op = ws()
      .operations.filter((o) => o.planningId === id)
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    ui.ganttStart = op?.start.slice(0, 10) || ui.month + "-01";
    modal = "";
    navigate("gantt");
    await ensureCampaigns();
    return;
  }
  if (a === "planning-order") {
    ui.orderId = id;
    modal = "";
    navigate("orders");
    return;
  }
  if (a === "planning-apply") {
    if (
      !campaignPreview ||
      campaignPreview.caseId !== key() ||
      campaignPreview.month !== ui.month ||
      campaignPreview.state !== campaignStateKey(ws(), ui.month)
    )
      throw new Error("Предпросмотр устарел — повторите расчёт");
    workspaces[key()] = campaignPreview.workspace;
    campaignPreview = undefined;
    ui.planningSelected = [];
    modal = "";
    persist();
    render();
    return;
  }
  if (a === "campaign-create") {
    if (!ws().approvedCampaignCalendar || !isApproved(ws()))
      throw new Error("Сначала утвердите действующий IBP и календарь кампаний");
    if (selectedMonths(ui).length !== 1) throw new Error("Выберите один месяц");
    modalOpen("Создать кампанию", campaignCreateForm(context()), true);
    return;
  }
  if (a === "planning-form") {
    await previewPlanning({ type: "regenerate", month: ui.month });
    return;
  }
  if (a === "planning-schedule") {
    await previewPlanning({ type: "schedule", month: ui.month });
    return;
  }
  if (a === "planning-merge") {
    await previewPlanning({ type: "merge", ids: ui.planningSelected || [] });
    return;
  }
  if (a === "planning-split") {
    const g = ws().campaignPrograms?.[ui.month]?.campaigns.find(
      (g) => g.id === id,
    );
    if (g)
      await previewPlanning({
        type: "split",
        id,
        qty: Math.round(g.qty * 5) / 10,
      });
    return;
  }
  if (a === "planning-up" || a === "planning-down") {
    await previewPlanning({
      type: "sequence",
      id,
      direction: a === "planning-up" ? -1 : 1,
    });
    return;
  }
  if (a === "planning-lock") {
    await previewPlanning({ type: "lock", id });
    return;
  }
  if (a === "planning-discard") {
    await previewPlanning({ type: "discard-proposal", id });
    return;
  }
  if (a === "navigate") {
    navigate(id);
    await ensureCampaigns();
    return;
  }
  if (a === "close-modal") {
    modal = "";
    campaignPreview = undefined;
    render();
    return;
  }
  if (["manage-edit", "manage-delete", "manage-recalculate"].includes(a)) {
    ui.caseId = id;
    persist();
    if (a === "manage-edit") configModal(true);
    else if (a === "manage-recalculate") {
      modal = "";
      await recalcMonth();
      configModal(true);
    } else
      modalOpen(
        "Удалить версию?",
        `<p>Расчёты и история выбранной версии будут удалены.</p>${btn("Удалить", "delete-case-confirm", "danger")}${btn("Отмена", "close-modal")}`,
      );
    return;
  }
  if (a === "edit-config") {
    configModal(true);
    return;
  }
  if (a === "recalculate") {
    await recalcMonth();
    return;
  }
  if (a === "stock-level") {
    ui.stockLevel = id;
    persist();
    render();
    return;
  }
  if (a === "quota-dimension") {
    ui.quotaDimension = id;
    persist();
    render();
    return;
  }
  if (a === "storage-details") {
    modalOpen(
      "Сохранение в браузере",
      `<p>${esc(storageWarning)}</p><p>На экране находятся последние рассчитанные данные из памяти. Пока предупреждение не исчезло, перезагрузка может потерять изменения. Хранилище браузера конечно; ограничение числа версий в приложении не установлено.</p><div class="action-row">${btn("Повторить сохранение", "storage-retry", "primary")}${btn("Скачать резервную копию JSON", "storage-backup", "outline")}${btn("Закрыть", "close-modal")}</div>`,
    );
    return;
  }
  if (a === "storage-backup") {
    const url = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify({
              format: "sveza-v9",
              createdAt: new Date().toISOString(),
              workspaces,
            }),
          ],
          { type: "application/json" },
        ),
      ),
      link = document.createElement("a");
    link.href = url;
    link.download = "sveza-versions-backup.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (a === "storage-retry") {
    persist();
    return;
  }
  if (a === "config") {
    configModal();
    return;
  }
  if (a === "show-parameters") {
    configModal(true);
    return;
  }

  if (a === "nav-collapse") {
    ui.navCollapsed = !ui.navCollapsed;
    ui.navTop = false;
    persist();
    render();
    return;
  }
  if (a === "nav-position") {
    ui.navTop = !ui.navTop;
    persist();
    render();
    return;
  }
  if (a === "analytics-unit") {
    ui.analyticsUnit = id === "T" ? "T" : "M3";
    persist();
    render();
    return;
  }
  if (a === "expand-chart") {
    const el = document.getElementById(id);
    const active = el?.classList.toggle("chart-expanded");
    el?.querySelector("button")?.setAttribute("aria-expanded", String(active));
    return;
  }
  if (a === "month") {
    ui.month = id;
    ui.months = [id];
    periodOpen = false;
    ui.ganttStart = id + "-01";
    persist();
    render();
    await ensureCampaigns();
    return;
  }
  if (a === "chart-detail") {
    const [m, g] = id.split("|");
    if (m) {
      ui.month = m;
      ui.months = [m];
      periodOpen = false;
      ui.ganttStart = m + "-01";
    }
    navigate(g || "plan");
    return;
  }
  if (a === "plant" || a === "resource") {
    ui.plant = id;
    navigate(a === "resource" ? "loads" : "plan");
    return;
  }
  if (a === "chart-year") {
    if (id.split("|")[0] === "volume") ui.volumeYear = id.split("|")[1];
    else ui.financeYear = id.split("|")[1];
    persist();
    render();
    return;
  }
  if (a === "client-review") {
    ui.clientReview = !ui.clientReview;
    persist();
    render();
    return;
  }
  if (a === "client-segment") {
    ui.hiddenSegments = ui.hiddenSegments?.includes(id)
      ? ui.hiddenSegments.filter((x) => x !== id)
      : [...(ui.hiddenSegments || []), id];
    persist();
    render();
    return;
  }
  if (a === "customer-card") {
    const c = context(),
      aa = c.w.plan!.allocations.filter(
        (a) =>
          a.customer === id &&
          inPeriod(a.month, ui) &&
          (ui.plant === "ALL" || a.plant === ui.plant) &&
          (ui.group === "ALL" ||
            c.d.item.find((i) => i.item === a.item)?.itemgroup === ui.group),
      );
    modalOpen(
      c.d.loc.find((l) => l.loc === id)?.locdescr || id,
      `<div class="kpis"><div class="kpi">Выручка<strong>${fmt(sum(aa, (a) => a.cost + a.margin) / 1e6, 1)} млн ₽</strong></div><div class="kpi">МД<strong>${fmt(sum(aa, (a) => a.margin) / 1e6, 1)} млн ₽</strong></div></div><p>Экономика выбранного среза. Сервис оценивается отдельно по подтверждённым заказам.</p>`,
      true,
    );
    return;
  }
  if (a === "campaign-gantt") {
    ui.plant = id;
    ui.plants = undefined;
    navigate("gantt");
    await ensureCampaigns();
    return;
  }
  if (a === "plan-tab") {
    ui.detailTab = id;
    persist();
    render();
    return;
  }
  if (a === "granularity") {
    ui.granularity = id;
    persist();
    render();
    return;
  }
  if (a === "clear-plant") {
    ui.plant = "ALL";
    ui.plants = undefined;
    persist();
    render();
    return;
  }
  if (a === "economics-group") {
    ui.group = id;

    navigate("overview");
    return;
  }
  if (a === "export") {
    const selection = ui.plants?.length
      ? ui.plants
      : ui.plant === "ALL"
        ? []
        : [ui.plant];
    const exported = presentation(
      plantData(data, ws().plan!, selection),
      itemSlice(plantSlice(ws(), selection, data), ui.items || [], data),
      ui.analyticsUnit || "M3",
    );
    exportWorkspace(
      exported.d,
      exported.w,
      "network",
      ui.month,
      ui.plant,
      ui.group,
      true,
      ui.analyticsUnit || "M3",
      ui.months,
      itemSlice(plantSlice(ws(), selection, data), ui.items || [], data),
    );
    return;
  }
  if (a === "refresh-portfolio") {
    const added = refreshPortfolio(data, ws());
    ui.month = "2027-01";
    ui.months = [ui.month];
    ui.group = "ALL";
    ui.plant = "ALL";
    ui.plants = [];
    ui.orderRequests = true;
    ui.orderSource = "all";
    ui.orderQuick = "request";
    persist();
    render();
    toast(
      added
        ? "Загружено 5 заявок на 4000 т. Каждая подтверждается отдельно."
        : "Эта партия из 5 заявок уже загружена.",
    );
    return;
  }
  if (a === "approval-rollback") {
    modalOpen(
      "Откатить утверждение?",
      `<p>Восстановятся предыдущие опубликованные квоты. Подтверждённые заказы и обещания не отменяются; превышения нужно урегулировать отдельно.</p>${btn("Откатить утверждение", "approval-rollback-confirm", "primary")}${btn("Отмена", "close-modal")}`,
    );
    return;
  }
  if (a === "approval-rollback-confirm") {
    rollbackApproval(ws());
    modal = "";
    persist();
    render();
    toast("Утверждение отозвано. Заказы сохранены.");
    return;
  }
  if (a === "shortage-clear") {
    ws().shortageSelection = [];
    persist();
    render();
    return;
  }
  if (a === "clear-items") {
    ui.items = undefined;
    persist();
    render();
    return;
  }
  if (a === "gantt-continuous") {
    ui.ganttShowContinuous = !ui.ganttShowContinuous;
    persist();
    render();
    return;
  }
  if (a === "shortage-auto" || a === "shortage-apply") {
    if (
      a === "shortage-auto" &&
      ws().shortageScope !== "unconfirmed" &&
      !ws().shortageSelection?.length
    ) {
      toast("Отметьте одну или несколько строк непокрытого спроса", "error");
      return;
    }
    const target = Number(
      (document.getElementById("shortage-target") as HTMLInputElement)?.value ??
        ws().shortageTarget,
    );
    if (
      a === "shortage-auto" &&
      (!Number.isFinite(target) || target < 0 || target > 100)
    ) {
      toast("Маржинальность должна быть от 0 до 100%", "error");
      return;
    }
    if (Number.isFinite(target)) ws().shortageTarget = target;
    busy = true;
    render();
    try {
      const candidate =
        a === "shortage-auto" ? ws() : applyShortageActions(data, ws());
      if (a === "shortage-apply") delete candidate.config.marginScores;
      workspaces[key()] = await engine(
        data,
        a === "shortage-auto" ? "shortage-auto" : "business",
        ui.month,
        candidate,
        undefined,
        {
          month: ui.month,
          months: ui.months,
          group: ui.group,
          items: ui.items,
          plant: ui.plant,
          plants: ui.plants,
        },
      );
      if (a === "shortage-apply") recordShortageDecision(ws());
      persist();
      toast(
        "Распределение пересчитано. Принят только обеспеченный объём; остаток показан отдельно.",
      );
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "shortage-all") {
    modalOpen(
      "Покрыть весь спрос текущей версии?",
      `<p>Количественные лимиты будут расширены в 100 раз. Остаток обеспечивается внешней демо-поставкой, даже с отрицательным МД. Новая версия не создаётся. Утверждение IBP снимается; календарные обязательства автоматически не подтверждаются.</p><button class="btn primary" data-action="shortage-all-confirm">Пересчитать текущую версию</button>`,
    );
    return;
  }
  if (a === "shortage-all-confirm") {
    modal = "";
    busy = true;
    render();
    try {
      workspaces[key()] = await engine(data, "shortage-all", ui.month, ws());
      persist();
      toast(
        "Спрос покрыт. Проверьте расширения, МД и внешние поставки перед утверждением.",
      );
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "portfolio-aatp") {
    readPortfolioAATPSettings();
    portfolioAATPOptions(data, ws());
    busy = true;
    render();
    try {
      workspaces[key()] = await engine(data, "portfolio-aatp", ui.month, ws());
      persist();
      toast("AATP завершён: проверьте подтверждения и строки с отклонениями");
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "reset-calendar" || a === "reset-confirmations") {
    modalOpen(
      "Снять подтверждения?",
      `<p>${a === "reset-calendar" ? "Снять календарные обязательства, сохранив утверждённое IBP" : "Снять календарные обязательства и утверждение IBP"}. Только текущая версия. Исполненные отгрузки и история сохраняются.</p><button class="btn primary" data-action="${a}-confirm">Подтвердить снятие</button>`,
    );
    return;
  }
  if (a === "reset-calendar-confirm" || a === "reset-confirmations-confirm") {
    workspaces[key()] = resetConfirmations(
      ws(),
      a === "reset-confirmations-confirm",
    );
    modal = "";
    offer = undefined;
    persist();
    render();
    return;
  }
  if (a === "approve") {
    const review = approvalReview({ ...context(), d: data, w: ws() });
    modalOpen(
      "Проверка перед утверждением",
      `<p>Календарь кампаний будет сформирован для выбранного периода: ${selectedMonths(ui).map(esc).join(", ")}. Все кампании месяца сохраняются, в том числе неразмещённый объём с причинами. Подтверждения заказов не добавляют выпуск поверх программы.</p>` +
        review.html +
        `<div class="action-row">${btn(review.over.length ? "Принять коммерческие превышения и утвердить" : "Утвердить план", "approve-confirm", "primary")}${btn("Отмена", "close-modal")}</div>`,
      true,
    );
    return;
  }
  if (a === "approve-confirm") {
    const issues = [
      ...checkSchedule(ws().operations, ws().downs),
      ...(ws().planningIssues || []),
    ];
    if (issues.length)
      throw new Error("Есть конфликты расписания: " + issues[0]);
    const caseId = key(),
      original = ws(),
      revision = original.revision,
      period = selectedMonths(ui).join(",");
    busy = true;
    render();
    try {
      const published = await engine(
        data,
        "approve-campaign-plan",
        period,
        original,
      );
      if (
        caseId !== key() ||
        workspaces[caseId] !== original ||
        original.revision !== revision ||
        selectedMonths(ui).join(",") !== period
      )
        throw new Error("Версия или период изменились; повторите утверждение");
      workspaces[caseId] = published;
    } finally {
      busy = false;
      render();
    }
    ws().approvedCalculation = ws().calculatedAt;
    modal = "";
    persist();
    render();
    toast(
      "План утверждён, кампании перенесены в календарь. Неразмещённый объём показан отдельно.",
    );
    return;
  }
  if (a === "delete-case" || a === "delete-edition") {
    modalOpen(
      "Удалить " + (a === "delete-edition" ? "версию" : "версию") + "?",
      `<p>Будут удалены его локальные расчёты, заказы и снимки. Остальные независимые решения сохранятся.</p><div class="action-row">${btn("Подтвердить удаление", a + "-confirm", "primary")}${btn("Отмена", "close-modal")}</div>`,
    );
    return;
  }
  if (a === "delete-case-confirm" || a === "delete-edition-confirm") {
    const ed = ws().meta?.editionId;
    for (const [k, w] of Object.entries(workspaces))
      if (
        a === "delete-edition-confirm" ? w.meta?.editionId === ed : k === key()
      )
        delete workspaces[k];
    if (!Object.keys(workspaces).length) {
      busy = true;
      modal = "";
      render();
      const initial = await engine(data, "initial", "2027-01");
      workspaces = { "CASE-BASE": initial };
      busy = false;
    }
    ui.caseId = Object.keys(workspaces)[0];
    ui.editionId = ws().meta?.editionId;
    modal = "";
    persist();
    render();
    return;
  }
  if (a === "reset") {
    modalOpen(
      "Вернуть исходное демо?",
      `<p>Все созданные версии, ручные изменения и заказы будут заменены исходным наполненным январским циклом. Бизнес-план останется исходным.</p>${btn("Сбросить всё", "reset-confirm", "primary")}${btn("Отмена", "close-modal")}`,
    );
    return;
  }
  if (a === "reset-confirm") {
    busy = true;
    modal = "";
    render();
    try {
      const w = await engine(data, "initial", "2027-01");
      resetStorage();
      await clearDatabase();
      workspaces = { "CASE-BASE": w };
      ui.caseId = "CASE-BASE";
      ui.editionId = w.meta?.editionId;
      ui.month = "2027-01";
      ui.months = [ui.month];
      ui.screen = "overview";
      ui.plant = "ALL";
      ui.plants = undefined;
      ui.group = "ALL";
      persist();
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "open-order") {
    ui.orderId = id;
    if (ui.screen === "orders") {
      const top = window.scrollY,
        left = document.querySelector(".order-list")?.scrollTop || 0;
      offer = undefined;
      draft = undefined;
      persist();
      render();
      window.scrollTo({ top, behavior: "instant" });
      const list = document.querySelector(".order-list");
      if (list) list.scrollTop = left;
    } else navigate("orders");
    return;
  }
  if (a === "portfolio-filter") {
    ui.portfolioFilter = id as UIState["portfolioFilter"];
    persist();
    render();
    return;
  }
  if (a === "new-order") {
    draft = {
      id: "ЗАЯВКА-" + Date.now(),
      customer: "C011",
      segment: "DIST",
      item: "FSF",
      qty: 20,
      requested: ui.month + "-25",
      split: true,
      multiplant: true,
      status: "REQUEST",
      lines: [],
      revision: 0,
      forecastConsumption: true,
      startFrom: "veneer",
    };
    ui.orderId = draft.id;
    offer = undefined;
    render();
    return;
  }
  if (a === "check-order") {
    if (ws().config.demoRevision && !isApproved(ws()))
      throw new Error("Сначала утвердите месячный IBP");
    draft = readOrder();
    if (draft.requested < "2027-01-01" || draft.requested > "2027-03-31")
      throw new Error("Портфель заказов ограничен январём–мартом 2027");
    if (!draft.requested.startsWith(ui.month))
      throw new Error(
        "Выберите месяц заказа в общем фильтре и повторите проверку",
      );
    workspaces[key()] = releaseProvisionalForecast(ws());
    offer = offerOrder(
      monthlySchedulingData(configuredData(data, ws().config), ws(), ui.month),
      ws(),
      draft,
      "network",
    );
    render();
    return;
  }
  if (a === "confirm-order") {
    if (!offer || !draft) throw new Error("Сначала проверьте заказ");
    const candidate = confirmOffer(
      monthlySchedulingData(configuredData(data, ws().config), ws(), ui.month),
      ws(),
      draft,
      offer,
    );
    busy = true;
    render();
    try {
      workspaces[key()] = candidate;
      offer = undefined;
      draft = undefined;
      persist();
      toast(
        "Календарное предложение подтверждено. Квота и резервы зафиксированы; месячный спрос не удвоен.",
      );
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "cancel-order") {
    modalOpen(
      "Отменить неотгруженный объём?",
      `<p>Резервы будут освобождены, месячная потребность останется прогнозом.</p>${btn("Отменить заказ", "cancel-confirm", "primary")}${btn("Назад", "close-modal")}`,
    );
    return;
  }
  if (a === "cancel-confirm") {
    busy = true;
    modal = "";
    render();
    try {
      const cancelled = cancelOrder(ws(), ui.orderId);
      workspaces[key()] = cancelled.approvedCampaignCalendar
        ? cancelled
        : await engine(data, "business", ui.month, cancelled);
      persist();
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "order-planning") {
    const o = ws().orders.find((o) => o.id === ui.orderId);
    if (!o) return;
    ui.month = o.lines[0]?.promised.slice(0, 7) || ui.month;
    ui.months = [ui.month];
    ui.group = data.item.find((i) => i.item === o.item)?.itemgroup || "ALL";
    ui.analyticsUnit =
      data.item.find((i) => i.item === o.item)?.baseuom === "T" ? "T" : "M3";
    ui.plant = "ALL";
    navigate("planning");
    await ensureCampaigns();
    ui.planningSelected =
      ws()
        .campaignPrograms?.[ui.month]?.campaigns.filter((c) =>
          c.assignments.some((a) => a.orderId === o.id),
        )
        .map((c) => c.id) || [];
    persist();
    render();
    return;
  }
  if (a === "order-gantt") {
    focusOrderGantt([ui.orderId]);
    navigate("gantt");
    await ensureCampaigns();
    focusOrderGantt([ui.orderId]);
    persist();
    render();
    return;
  }
  if (a === "gantt-chain-scope") {
    const [plant, month] = id.split("|");
    if (
      !orderOperationScopes(ws(), ui.ganttSelected || []).some(
        (s) => s.plant === plant && s.month === month,
      )
    )
      return;
    focusOrderGantt(ui.ganttSelected || [], { plant, month });
    persist();
    render();
    return;
  }
  if (a === "order-quick") {
    ui.orderQuick = id;
    persist();
    render();
    return;
  }
  if (a === "order-source") {
    ui.orderSource = id;
    persist();
    render();
    return;
  }
  if (a === "gantt-links" || a === "gantt-cascade") {
    if (a === "gantt-links") ui.ganttLinks = !ui.ganttLinks;
    else ui.ganttCascade = !ui.ganttCascade;
    persist();
    render();
    return;
  }
  if (a === "gantt-pool") {
    const pools = ui.ganttPools || [];
    ui.ganttPools = pools.includes(id)
      ? pools.filter((x) => x !== id)
      : [...pools, id];
    persist();
    render();
    return;
  }
  if (a === "aging-all" || a === "aging-none") {
    ui.agingItems = a === "aging-all" ? undefined : [];
    persist();
    render();
    return;
  }
  if (a === "resource-run") {
    const [pool, month, index] = id.split("|");
    modalOpen(
      "Ресурсная кампания",
      resourceRunCard(context(), pool, month, Number(index)),
      true,
    );
    return;
  }
  if (a === "gantt-table-order") {
    const selected =
      ui.ganttSelected?.length === 1 && ui.ganttSelected[0] === id ? [] : [id];
    if (selected.length) focusOrderGantt(selected);
    else ui.ganttSelected = [];
    persist();
    render();
    return;
  }
  if (a === "gantt-order") {
    const selected = ui.ganttSelected || [];
    const next = selected.includes(id)
      ? selected.filter((x) => x !== id)
      : [...selected, id];
    if (next.length) focusOrderGantt(next);
    else ui.ganttSelected = [];
    persist();
    render();
    return;
  }
  if (a === "gantt-prev" || a === "gantt-next") {
    const first = Date.parse(ui.month + "-01T00:00Z"),
      last = new Date(
        Number(ui.month.slice(0, 4)),
        Number(ui.month.slice(5)),
        0,
      ).getDate();
    const current =
      Date.parse(
        (ui.ganttStart.startsWith(ui.month)
          ? ui.ganttStart
          : ui.month + "-01") + "T00:00Z",
      ) +
      (ui.ganttHour || 0) * 3600000;
    const next = new Date(
      Math.max(
        first,
        Math.min(
          first + last * 86400000 - 3600000,
          current +
            (a === "gantt-prev" ? -1 : 1) * (ui.ganttDays || 7) * 86400000,
        ),
      ),
    );
    ui.ganttStart = next.toISOString().slice(0, 10);
    ui.ganttHour = next.getUTCHours();
    persist();
    render();
    return;
  }
  if (a === "gantt-reset") {
    busy = true;
    render();
    try {
      workspaces[key()] = await engine(data, "campaigns", ui.month, ws());
      ws().planningIssues = [];
      persist();
    } finally {
      busy = false;
      render();
    }
    return;
  }
  if (a === "gantt-collapse") {
    ui.ganttCollapsed = (ui.ganttCollapsed || []).includes(id)
      ? ui.ganttCollapsed!.filter((x) => x !== id)
      : [...(ui.ganttCollapsed || []), id];
    render();
    return;
  }
  if (a === "production-order-card") {
    modalOpen(
      "Производственный заказ",
      productionOrderCard({ ...context(), d: data, w: ws() }, id),
      true,
    );
    return;
  }
  if (a === "production-order-gantt") {
    const p = ws().productionOrders?.find((p) => p.id === id);
    if (!p) return;
    ui.month = p.month;
    ui.months = [p.month];
    ui.plant = p.plant;
    ui.ganttSelected = [p.id];
    ui.ganttLinks = true;
    ui.ganttPools = [];
    ui.ganttCollapsed = [];
    navigate("gantt");
    await ensureCampaigns();
    return;
  }
  if (a === "operation" || a === "campaign") {
    const op =
      ws().operations.find((o) => o.id === id) ||
      ws().operations.find((o) => o.batch === id);
    const campaign = ws().campaigns?.find((c) => c.id === (op?.batch || id));
    if (op) {
      ui.ganttSelected = [op.planningId || op.order];
      render();
    }
    modalOpen(
      op && !hasCampaigns(op.pool)
        ? "Производственная операция"
        : "Производственная кампания",
      `<h3>${esc(data.item.find((i) => i.item === (op?.item || campaign?.item))?.proddescr)}</h3><p>${esc(op?.name || campaign?.reason)} · ${esc(op?.start)} — ${esc(op?.end)}</p><p>Заказ: ${esc(
        campaign?.assignments
          ?.filter((a) => a.orderId)
          .map((a) => a.orderId)
          .filter((id, i, ids) => ids.indexOf(id) === i)
          .join(", ") ||
          campaign?.orderId ||
          "Под прогнозный спрос",
      )} · объём ${fmt(op?.qty || campaign?.qty || 0, 1)}</p><p class="panel-note">${esc(op?.input)} · первоисточник операции: ${esc(op?.sourceRows)}</p><p>${esc(op?.campaignLabel || "Без кампаний · операция сохраняет свою нагрузку")} · переналадка ${fmt(op?.setup || 0, 2)} ч</p>${campaign?.planningId ? btn("Плановая кампания", "planning-card", "outline", `data-id="${esc(campaign.planningId)}"`) : ""}${op ? `<form id="production-order-form"><input type="hidden" name="operationId" value="${esc(op.id)}"><label>ПЗ с этого передела · объём, ${esc(data.item.find((i) => i.item === op.item)?.baseuom)}<input name="qty" type="number" min="0.001" step="0.001" max="${op.qty}" value="${op.qty}" required></label><button class="btn primary" type="submit">Создать производственный заказ</button><p class="panel-note">Включает связанную предшествующую цепочку и сырьё существующей программы, без повторного выпуска.</p></form><div class="action-row">${btn("← На час", "shift-campaign", "outline", `data-id="${op.batch}|-1"`)}${btn("На час →", "shift-campaign", "outline", `data-id="${op.batch}|1"`)}</div>` : ""}`,
    );
    return;
  }
  if (a === "shift-campaign") {
    const [batch, hours] = id.split("|");
    workspaces[key()] = moveCampaign(
      ws(),
      batch,
      Number(hours),
      !!ui.ganttCascade,
      monthlySchedulingData(configuredData(data, ws().config), ws(), ui.month),
    );
    modal = "";
    persist();
    render();
    return;
  }
  if (a === "workload-day") {
    ui.ganttStart = id;
    navigate("gantt");
    await ensureCampaigns();
    return;
  }
  if (a === "map-routes") {
    ui.mapRoutes = !ui.mapRoutes;
    persist();
    render();
    return;
  }
  if (a === "map-zoom") {
    ui.mapZoom = Math.max(0.7, Math.min(3, (ui.mapZoom || 1) + Number(id)));
    persist();
    render();
    return;
  }
  if (a === "map-node") {
    const loc = data.loc.find((l) => l.loc === id);
    modalOpen(
      loc?.locdescr || id,
      `${mapNodeDetails(context(), id)}${btn("Открыть план узла", "plant", "primary", `data-id="${loc?.loc_type === "PLANT" ? id : "ALL"}"`)}`,
    );
    return;
  }
  if (a === "flow-detail") {
    const [from, to] = id.split("|");
    modalOpen(
      "Поток между узлами",
      `<h3>${esc(data.loc.find((l) => l.loc === from)?.locdescr)} → ${esc(data.loc.find((l) => l.loc === to)?.locdescr)}</h3>${mapNodeDetails(context(), from)}${mapNodeDetails(context(), to)}`,
    );
    return;
  }
  if (a === "toggle-series") {
    const button = document.querySelector<HTMLElement>(
      `button.legend-toggle[data-id="${id}"]:focus`,
    );
    const panel = button?.closest(".panel");
    if (panel && button) {
      const hidden = button.getAttribute("aria-pressed") === "true";
      panel
        .querySelector<SVGElement>(`[data-series="${id}"]`)
        ?.style.setProperty("display", hidden ? "none" : "");
      button.setAttribute("aria-pressed", String(!hidden));
    }
    return;
  }
  if (a === "cost-detail") {
    modalOpen(
      (COST_LABELS as Record<string, string>)[id] || "Выручка",
      `<p>Статья рассчитана для выбранных периода, площадки и группы. В сравнении мост показывает экономию затрат со знаком плюс.</p><p>${id === "electricity" ? "Демо доля электроэнергии — 18% стоимости производственных переделов. Извлечена из затрат, не начисляется повторно." : id === "holding" ? "Хранение: средний начальный и конечный запас готовой продукции × суточный тариф × дни месяца. Распределяется по отгруженной продукции." : "Производственные затраты разделены по составу BOM; логистические — по каждому участку маршрута и виду транспорта."}</p>`,
    );
    return;
  }
  if (a === "plan-product" || a === "material-detail") {
    const view = context();
    modalOpen(
      view.d.item.find((i) => i.item === id)?.proddescr || id,
      `<p>Детализация баланса за ${periodLabel(ui)}. Единица: ${view.d.item.find((i) => i.item === id)?.baseuom === "T" ? "т" : "м³"}.</p><div class="table-wrap"><table><thead><tr><th>Площадка / склад</th><th>Выпуск / произведено</th><th>Расход / отгрузка</th><th>Конечный запас</th></tr></thead><tbody>${(a ===
      "plan-product"
        ? view.w
            .plan!.rows.filter(
              (r) =>
                inPeriod(r.month, ui) &&
                (ui.plant === "ALL" || r.plant === ui.plant) &&
                r.item === id,
            )
            .map((r) => ({
              loc: r.plant,
              month: r.month,
              production: r.production,
              consumed: r.shipments,
              closing: r.closing,
            }))
        : view.w
            .plan!.materials.filter(
              (r) =>
                inPeriod(r.month, ui) &&
                (ui.plant === "ALL" || r.loc.startsWith(ui.plant + "_")) &&
                r.item === id,
            )
            .map((r) => ({
              loc: r.loc,
              month: r.month,
              production: r.produced,
              consumed: r.consumed,
              closing: r.closing,
            }))
      )
        .filter(
          (r) =>
            ui.plant === "ALL" ||
            r.loc === ui.plant ||
            r.loc.startsWith(ui.plant + "_"),
        )
        .reduce(
          (all, r) => {
            const row = all.find((x) => x.loc === r.loc);
            const stock = r.month === lastPeriod(ui) ? r.closing : 0;
            if (row) {
              row.production += r.production;
              row.consumed += r.consumed;
              row.closing += stock;
            } else all.push({ ...r, closing: stock });
            return all;
          },
          [] as {
            loc: string;
            month: string;
            production: number;
            consumed: number;
            closing: number;
          }[],
        )
        .map(
          (r) =>
            `<tr><td>${esc(view.d.loc.find((l) => l.loc === r.loc)?.locdescr)}</td><td>${fmt(r.production, 1)}</td><td>${fmt(r.consumed, 1)}</td><td>${fmt(r.closing, 1)}</td></tr>`,
        )
        .join("")}</tbody></table></div>`,
      true,
    );
    return;
  }
  if (a === "resource-schedule") {
    const [m, res] = id.includes("|") ? id.split("|") : [ui.month, id];
    ui.month = m;
    ui.months = [m];
    ui.plant = res.split("_")[0];
    ui.ganttPools = [res];
    ui.ganttStart = ui.month + "-01";
    navigate("gantt");
    await ensureCampaigns();
    return;
  }
  if (a === "gantt-clear") {
    ui.ganttSelected = [];
    ui.ganttPools = [];
    // Focused order navigation may skip provisional forecast generation. Returning
    // to the full chart must hydrate that context while retaining accepted slots.
    persist();
    render();
    await ensureCampaigns();
    return;
  }
  if (a === "batch") {
    await action("campaign", id);
    return;
  }
  if (a === "verify-control") {
    const w = createWorkspace(originalData, "BASE", "control"),
      order = w.orders.find((o) => o.id === "D-104")!,
      proposal = offerOrder(originalData, w, order, "control");
    const test = confirmOffer(originalData, w, order, proposal),
      errors = checkSchedule(test.operations, test.downs),
      balance = controlIBP(true);
    modalOpen(
      "Контрольный стенд Д‑104 · ТЗ §6",
      `<p>Отдельный стенд: не изменяет бизнес-версию и не подменяет сетевые нормы. Результат вычислен по маршруту; fixture остаётся проверкой.</p><p>${proposal.complete && !errors.length ? "✓ Проверка пройдена" : "! Есть расхождения"} · ${test.operations.length} операций</p><div class="table-wrap"><table><thead><tr><th>Комбинат</th><th>Объём, м³</th><th>Обещание</th><th>Готовность</th></tr></thead><tbody>${proposal.lines.map((l) => `<tr><td>${esc(data.loc.find((p) => p.loc === l.plant)?.locdescr)}</td><td>${fmt(l.qty)}</td><td>${date(l.promised)}</td><td>${date(l.ready)}</td></tr>`).join("")}</tbody></table></div><p>Баланс после перераспределения вычислен: ${balance.rows.length} строк. Потребность Д‑104 — 120 м³; исходный запрос не меняется.</p>`,
      true,
    );
    return;
  }
  if (a === "change-promise") {
    modalOpen(
      "Согласовать новое обещание?",
      `<p>Текущий прогноз станет новым обещанием после проверки квоты. Исходное обещание для OTIF и отклонений не изменится.</p>${btn("Подтвердить новый срок", "change-promise-confirm", "primary", `data-id="${id}"`)}`,
    );
    return;
  }
  if (a === "change-promise-confirm") {
    workspaces[key()] = changePromise(data, ws(), ui.orderId, id);
    modal = "";
    persist();
    render();
    return;
  }
  if (a === "compare-calc") {
    render();
    return;
  }
  if (a === "route-operation") {
    const [routing, n] = id.split("|"),
      r = data.routing_operation.find(
        (r) => r.routing === routing && r.opernum === n,
      );
    modalOpen(
      r?.operdescrc || "Операция",
      `<p>${esc(data.res.find((x) => x.res === r?.res)?.resdescr)}</p><p>Норма ${esc(r?.duration)} ч/ед., переналадка ${esc(r?.setupduration)} ч.</p><p>${r ? esc(processRecipe(data, r.res, data.production_version.find((v) => v.routing === r.routing)?.item || "", ui.routeItem || "FILM").label) : ""}</p><p>Excel: Лист1!A${esc(r?.source_rows)}</p>`,
    );
    return;
  }
}
document.addEventListener("click", (e) => {
  const t = (e.target as Element).closest<HTMLElement>("[data-action]");
  if (!t) return;
  e.preventDefault();
  if (t instanceof HTMLButtonElement && t.disabled) return;
  void action(t.dataset.action!, t.dataset.id || "").catch((e) =>
    toast(e.message, "error"),
  );
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    modal = "";
    document
      .querySelectorAll(".chart-expanded")
      .forEach((el) => el.classList.remove("chart-expanded"));
    render();
  }
  if (
    (e.key === "Enter" || e.key === " ") &&
    (e.target as Element).matches(
      '[role="button"][data-action], [data-gantt-order-row]',
    )
  ) {
    e.preventDefault();
    const t = e.target as HTMLElement;
    void action(t.dataset.action!, t.dataset.id || "");
  }
  if (e.key === "Tab" && modal) {
    const nodes = [
      ...document.querySelectorAll<HTMLElement>(
        ".modal button,.modal input,.modal select",
      ),
    ].filter((x) => !(x as HTMLInputElement).disabled);
    if (e.shiftKey && document.activeElement === nodes[0]) {
      e.preventDefault();
      nodes.at(-1)?.focus();
    } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
      e.preventDefault();
      nodes[0]?.focus();
    }
  }
});
document.addEventListener("change", async (e) => {
  const el = e.target as HTMLInputElement;
  if (["aatp-margin", "aatp-expand", "aatp-days"].includes(el.id)) {
    readPortfolioAATPSettings();
    const days = document.getElementById(
      "aatp-days",
    ) as HTMLInputElement | null;
    if (days) days.disabled = !ws().portfolioAATP?.expandWindow;
    persist();
    return;
  }
  if (el.dataset.shortageRow) {
    const selection = new Set(ws().shortageSelection || []);
    el.checked
      ? selection.add(el.dataset.shortageRow)
      : selection.delete(el.dataset.shortageRow);
    ws().shortageSelection = [...selection];
    persist();
    render();
    return;
  }
  if (el.id === "shortage-scope") {
    ws().shortageScope =
      el.value === "unconfirmed" ? "unconfirmed" : "selection";
    persist();
    render();
    return;
  }
  if (el.id === "shortage-target") {
    ws().shortageTarget = Number(el.value);
    persist();
    return;
  }
  if (el.dataset.skuSet) {
    const all = data.item.filter((i) => i.itemtype === "FG").map((i) => i.item),
      selected = new Set(ui.items?.length ? ui.items : all);
    for (const id of el.dataset.skuSet.split("|"))
      el.checked ? selected.add(id) : selected.delete(id);
    if (!selected.size) {
      el.checked = true;
      toast("Выберите хотя бы один SKU", "error");
      return;
    }
    ui.items = selected.size === all.length ? undefined : [...selected];
    ui.group = "ALL";
    persist();
    render();
    return;
  }
  if (el.dataset.agingSet || el.dataset.agingSku) {
    const all = data.item.filter((i) => i.itemtype === "FG").map((i) => i.item),
      selected = new Set(ui.agingItems ?? all);
    for (const id of (el.dataset.agingSet || el.dataset.agingSku || "").split(
      "|",
    ))
      el.checked ? selected.add(id) : selected.delete(id);
    ui.agingItems = selected.size === all.length ? undefined : [...selected];
    persist();
    render();
    return;
  }
  if (el.dataset.sku) {
    const all = data.item.filter((i) => i.itemtype === "FG").map((i) => i.item);
    const selected = new Set(ui.items?.length ? ui.items : all);
    el.checked ? selected.add(el.dataset.sku) : selected.delete(el.dataset.sku);
    if (!selected.size) {
      el.checked = true;
      toast("Выберите хотя бы один SKU", "error");
      return;
    }
    ui.group = "ALL";
    ui.items = selected.size === all.length ? undefined : [...selected];
    persist();
    render();
    return;
  }
  if (el.dataset.shortageAction) {
    const chosen = new Set(ws().shortageActions || []);
    el.checked
      ? chosen.add(el.dataset.shortageAction)
      : chosen.delete(el.dataset.shortageAction);
    ws().shortageActions = [...chosen];
    document
      .querySelectorAll<HTMLInputElement>("input[data-shortage-action]")
      .forEach((input) => {
        if (input.dataset.shortageAction === el.dataset.shortageAction)
          input.checked = el.checked;
      });
    persist();
    return;
  }
  try {
    if (busy) return;
    if (el.dataset.plant) {
      const old = ui.plants?.length
        ? ui.plants
        : ui.plant === "ALL"
          ? data.loc.filter((l) => l.loc_type === "PLANT").map((l) => l.loc)
          : [ui.plant];
      const next = el.checked
        ? [...new Set([...old, el.dataset.plant])]
        : old.filter((p) => p !== el.dataset.plant);
      ui.plants = next;
      ui.plant = next.length === 1 ? next[0] : "ALL";
      persist();
      render();
      return;
    }
    if (el.dataset.period) {
      const periods = selectedMonths(ui),
        m = el.dataset.period;
      const next = el.checked
        ? [...periods, m]
        : periods.filter((p) => p !== m);
      if (!next.length) {
        el.checked = true;
        toast("Выберите хотя бы один месяц", "error");
        return;
      }
      ui.months = [...new Set(next)].sort();
      ui.month = ui.months[0];
      ui.ganttStart = ui.month + "-01";
      periodOpen = true;
      persist();
      render();
      return;
    }
    if (
      [
        "stock-level",
        "stock-echelon",
        "campaign-color",
        "stock-location",
        "campaign-plant",
      ].includes(el.id)
    ) {
      if (el.id === "stock-level") ui.stockLevel = el.value;
      else if (el.id === "stock-echelon") {
        ui.stockEchelon = el.value;
        ui.stockLocation = "ALL";
      } else if (el.id === "stock-location") ui.stockLocation = el.value;
      else if (el.id === "campaign-color") ui.campaignColor = el.value;
      else ui.campaignPlant = el.value;
      persist();
      render();
      return;
    }
    if (el.id === "turnover-year") {
      ui.turnoverYear = el.value;
      persist();
      render();
      return;
    }
    if (el.dataset.planningSelect) {
      const id = el.dataset.planningSelect;
      ui.planningSelected = el.checked
        ? [...new Set([...(ui.planningSelected || []), id])]
        : (ui.planningSelected || []).filter((x) => x !== id);
      persist();
      return;
    }
    if (
      ["orders-confirmed", "orders-requests", "otif-dimension"].includes(el.id)
    ) {
      if (el.id === "otif-dimension") ui.otifDimension = el.value;
      else if (el.id === "orders-confirmed") ui.orderConfirmed = el.checked;
      else ui.orderRequests = el.checked;
      persist();
      render();
      return;
    }
    if (el.id === "edition" || el.id === "case-select") {
      const target = workspaces[el.value];
      if (target) {
        ui.caseId = target.meta!.caseId;
        ui.editionId = target.meta!.editionId;
        ui.scenario = target.scenario;
      }
      offer = undefined;
      draft = undefined;
      persist();
      render();
      await ensureCampaigns();
    } else if (
      [
        "month",
        "plant",
        "group",
        "role",
        "gantt-start",
        "analytics-unit",
        "granularity",
        "compare-a",
        "compare-b",
        "gantt-days",
        "gantt-hour",
        "gantt-end",
      ].includes(el.id)
    ) {
      if (el.id === "gantt-start") {
        if (!el.value.startsWith(ui.month)) {
          el.value = ui.ganttStart;
          throw new Error("Начало Ганта должно оставаться в выбранном месяце");
        }
        ui.ganttStart = el.value;
      } else if (el.id === "gantt-days") ui.ganttDays = Number(el.value);
      else if (el.id === "gantt-hour") ui.ganttHour = Number(el.value);
      else if (el.id === "gantt-end") {
        const start = ui.ganttStart.startsWith(ui.month)
          ? ui.ganttStart
          : ui.month + "-01";
        if (!el.value.startsWith(ui.month) || el.value < start)
          throw new Error(
            "Конец периода должен быть не раньше начала и в выбранном месяце",
          );
        ui.ganttDays =
          (Date.parse(el.value + "T00:00Z") - Date.parse(start + "T00:00Z")) /
            86400000 +
          1 -
          (ui.ganttHour || 0) / 24;
      } else if (el.id === "analytics-unit")
        ui.analyticsUnit = el.value as "M3" | "T";
      else if (el.id === "compare-a") ui.compareA = el.value;
      else if (el.id === "compare-b") ui.compareB = el.value;
      else if (el.id === "granularity") ui.granularity = el.value;
      else (ui as any)[el.id] = el.value;

      if (el.id === "plant") ui.plants = undefined;
      if (el.id === "month") {
        ui.months = [el.value];
        periodOpen = false;
        ui.ganttStart = el.value + "-01";
      }
      persist();
      render();
      if (el.id === "month") await ensureCampaigns();
    } else if (el.id === "route-item") {
      ui.routeItem = el.value;
      render();
    } else if (el.id === "map-routes") {
      ui.mapRoutes = el.checked;
      render();
    } else if (el.closest("#order-form")) {
      draft = readOrder();
      offer = undefined;
      document
        .querySelector('[data-action="confirm-order"]')
        ?.setAttribute("disabled", "");
      if (el.name === "item" || el.name === "customer") render();
    }
  } catch (e) {
    toast((e as Error).message, "error");
  }
});
document.addEventListener("input", (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === "order-search") {
    ui.search = el.value;
    const pos = el.selectionStart;
    render();
    const next = document.getElementById("order-search") as HTMLInputElement;
    next?.focus();
    next?.setSelectionRange(pos, pos);
  }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement,
    f = new FormData(form);
  try {
    if (form.id === "production-order-form") {
      workspaces[key()] = createProductionOrder(
        data,
        ws(),
        String(f.get("operationId")),
        Number(f.get("qty")),
      );
      persist();
      modalOpen(
        "Производственный заказ",
        productionOrderCard(
          { ...context(), d: data, w: ws() },
          ws().productionOrders!.at(-1)!.id,
        ),
        true,
      );
      return;
    }
    if (form.id === "campaign-create-form") {
      const [plant, item] = String(f.get("scope")).split("|");
      await previewPlanning({
        type: "create",
        plant,
        item,
        qty: Number(f.get("qty")),
        earliest: String(f.get("earliest")),
        source: String(f.get("source") || ""),
      });
      return;
    }
    if (form.id === "planning-split-form") {
      await previewPlanning({
        type: "split",
        id: String(f.get("campaignId")),
        qty: num(f.get("qty")),
      });
      return;
    }
    if (form.id === "planning-edit-form") {
      await previewPlanning({
        type: "edit",
        id: String(f.get("campaignId")),
        lotSize: num(f.get("lotSize")),
        earliest: String(f.get("earliest")),
        source: String(f.get("source")),
      });
      return;
    }
    if (form.id === "planning-proposal-form") {
      await previewPlanning({
        type: "proposal",
        id: String(f.get("campaignId")),
        toMonth: String(f.get("toMonth")),
        toPlant: String(f.get("toPlant")),
        reason: String(f.get("reason")),
      });
      return;
    }
    if (form.id === "config-form") {
      const old = ws(),
        editing = f.get("edit") === "yes",
        w =
          !editing && f.get("basis") === "fresh"
            ? createWorkspace(data, "BASE")
            : structuredClone(old),
        id = editing ? key() : "CASE-" + crypto.randomUUID(),
        edition = f.get("createType") === "edition";
      const baseline = !editing
        ? baselineWorkspace(Object.values(workspaces))
        : undefined;
      if (baseline) inheritBaselinePortfolio(w, baseline);
      const config: Config = {
        ...w.config,
        name: String(f.get("name")).trim(),
        scenario: "TM_RESTART",
        horizon: "year",
        month: "2027-01",
        plant: "ALL",
        group: "ALL",
        demandFactor: 1,
        capacityFactor: 1,
        costFactor: 1,
        priceFactor: 1,
        supplyFactor: 1,
        logisticsFactor: 1,
        productionFactor: 1,
        energyFactor: 1,
        holdingFactor: 1,
        veneerFactor: 1,
        prioritySegment: "",
        settings: readVersionSettings(form, data),
        demoRevision: 9,
        inventoryRecovery: true,
      };
      if (!config.name) throw new Error("Укажите название версии");
      w.config = config;
      w.scenario = config.scenario;
      w.meta = {
        editionId:
          !editing && edition
            ? "ED-" + crypto.randomUUID()
            : old.meta!.editionId,
        editionName: String(f.get("name")),
        caseId: id,
        caseName: String(f.get("name")),
        parent: editing ? old.meta!.parent : old.meta!.caseName,
        createdAt: editing ? old.meta!.createdAt : new Date().toISOString(),
        parameters: structuredClone(config),
      };
      if (!editing) w.versions = [];
      w.journal.push({
        date: new Date().toISOString(),
        action: editing ? "Изменение параметров" : "Создание версии",
        detail:
          config.name +
          (baseline
            ? ` · независимая копия портфеля Базовой версии: ${baseline.orders.length} заказов`
            : ""),
      });
      busy = true;
      modal = "";
      render();
      try {
        const calculated = await engine(data, "business", ui.month, w);
        if (baseline) inheritBaselinePortfolio(calculated, baseline);
        workspaces[id] = calculated;
        ui.caseId = id;
        ui.editionId = w.meta.editionId;
        ui.scenario = w.scenario;
        persist();
      } finally {
        busy = false;
        render();
      }
    }
  } catch (e) {
    toast((e as Error).message, "error");
  }
});
// Campaign drag uses the same what-if transaction as keyboard shifts.
let drag: { batch: string; x: number; pixels: number } | undefined;
document.addEventListener("pointerdown", (e) => {
  const t = (e.target as Element).closest<HTMLElement>("[data-drag-batch]");
  if (t)
    drag = {
      batch: t.dataset.dragBatch!,
      x: e.clientX,
      pixels:
        (t.closest(".gantt-track")?.getBoundingClientRect().width || 44) /
        (Number(t.dataset.windowHours) || 24),
    };
});
document.addEventListener("pointerup", (e) => {
  if (!drag) return;
  const distance = e.clientX - drag.x;
  if (Math.abs(distance) > 15) {
    const hours = Math.round(distance / drag.pixels);
    try {
      workspaces[key()] = moveCampaign(
        ws(),
        drag.batch,
        hours,
        !!ui.ganttCascade,
        monthlySchedulingData(
          configuredData(data, ws().config),
          ws(),
          ui.month,
        ),
      );
      persist();
      render();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  drag = undefined;
});
async function boot() {
  try {
    const raw = await loadData((n, total) => {
      const s = document.getElementById("boot-status");
      if (s) s.textContent = `Загружаем данные: ${n} из ${total}…`;
    });
    const issues = validateData(raw);
    if (issues.length) throw new Error(issues.slice(0, 4).join("; "));
    try {
      workspaces = await loadDatabase();
      void navigator.storage?.persist?.().catch(() => {});
    } catch (error) {
      storageWarning = "Хранилище недоступно: " + (error as Error).message;
    }
    originalData = raw;
    data = businessData(raw);
    world = null;
    if (!ws()) {
      if (Object.keys(workspaces).length) {
        ui.caseId = Object.keys(workspaces)[0];
        ui.editionId = ws().meta?.editionId;
      } else {
        render();
        const initial = await engine(data, "initial", "2027-01");
        workspaces = { "CASE-BASE": initial };
        ui.caseId = "CASE-BASE";
        ui.editionId = initial.meta?.editionId;
      }
    }
    for (const [id, w] of Object.entries(workspaces))
      if (
        w.needsRecalculation ||
        w.config.technologyRevision !== TECHNOLOGY_REVISION
      ) {
        busy = true;
        render();
        try {
          workspaces[id] = await engine(data, "business", ui.month, w);
        } finally {
          busy = false;
        }
      }
    if (ui.screen === "service") ui.screen = "orders";
    ui.orderId = ui.orderId || ws().orders[0]?.id || "";
    persist();
    render();
    await ensureCampaigns();
    window.dispatchEvent(new Event("inplan:ready"));
  } catch (e) {
    window.dispatchEvent(
      new CustomEvent("inplan:boot-error", { detail: (e as Error).message }),
    );
  }
}
void boot();

// Navigation does not invoke the schedule move transaction on empty chart space.
let chartPan:
  | { el: HTMLElement; x: number; y: number; left: number; top: number }
  | undefined;
document.addEventListener("pointerdown", (e) => {
  const target = e.target as Element,
    el = target.closest<HTMLElement>("[data-gantt-pan]");
  if (!el || target.closest("button,input,select,a") || e.button !== 0) return;
  chartPan = {
    el,
    x: e.clientX,
    y: e.clientY,
    left: el.scrollLeft,
    top: el.scrollTop,
  };
  el.setPointerCapture(e.pointerId);
  el.classList.add("panning");
  e.preventDefault();
});
document.addEventListener("pointermove", (e) => {
  if (!chartPan) return;
  chartPan.el.scrollLeft = chartPan.left - (e.clientX - chartPan.x);
  chartPan.el.scrollTop = chartPan.top - (e.clientY - chartPan.y);
});
for (const event of ["pointerup", "pointercancel"])
  document.addEventListener(event, () => {
    chartPan?.el.classList.remove("panning");
    chartPan = undefined;
  });
document.addEventListener("click", (e) => {
  const b = (e.target as Element).closest<HTMLElement>(
    "[data-sequence-legend],[data-sequence-reset]",
  );
  const panel = b?.closest(".sequence-panel");
  if (!b || !panel) return;
  if (b.hasAttribute("data-sequence-reset"))
    panel
      .querySelectorAll("[data-sequence-legend]")
      .forEach((el) => el.setAttribute("aria-pressed", "false"));
  else
    b.setAttribute(
      "aria-pressed",
      String(b.getAttribute("aria-pressed") !== "true"),
    );
  const selected = new Set(
    [
      ...panel.querySelectorAll<HTMLElement>(
        '[data-sequence-legend][aria-pressed="true"]',
      ),
    ].map((el) => el.dataset.sequenceLegend),
  );
  panel
    .querySelectorAll<HTMLElement>("[data-sequence-item]")
    .forEach((el) =>
      el.classList.toggle(
        "legend-dimmed",
        !!selected.size &&
          !(el.dataset.sequenceItems || el.dataset.sequenceItem || "")
            .split("|")
            .some((item) => selected.has(item)),
      ),
    );
});
