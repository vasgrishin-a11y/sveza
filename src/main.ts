import "./style.css";
import { createCalculator } from "./calculator";
import { fetchText } from "./model/http";
import { loadData } from "./data-loader";
import { validateData } from "./model/data";
import {
  type Data,
  type Workspace,
  type Mode,
  type Scenario,
  type Order,
  type Offer,
  type Plan,
  type Down,
  defaults,
  num,
  addDays,
  sum,
} from "./model/types";
import { controlIBP, checkPlan } from "./model/ibp";
import {
  createWorkspace,
  offerOrder,
  confirmOffer,
  cancelOrder,
  quotas,
  quotaRemaining,
  replan,
  forecastDeviations,
  publishPlan,
  changePromise,
  checkWorkspace,
  transferQuota,
  shipLine,
} from "./model/orders";
import {
  loadWorkspaces,
  saveWorkspaces,
  loadUI,
  saveUI,
  resetStorage,
  workspaceKey,
} from "./store";
import type { UIState, Context } from "./ui/context";
import {
  esc,
  fmt,
  date,
  month,
  icon,
  badge,
  btn,
  groupNames,
  scenarioNames,
} from "./ui/helpers";
import { overview } from "./ui/overview";
import { serviceScreen } from "./ui/service";
import { economicsScreen } from "./ui/economics";
import { loadDemoPortfolio } from "./model/demo-portfolio";
import { planScreen, compareScreen } from "./ui/plan";
import { ordersScreen } from "./ui/orders";
import { ganttScreen } from "./ui/gantt";
import { routesScreen, sourcesScreen } from "./ui/routes";
import { exportWorkspace } from "./export";
const root = document.querySelector<HTMLDivElement>("#app")!;
const ui: UIState = {
  screen: "overview",
  mode: "network",
  scenario: "BASE",
  month: "2027-04",
  plant: "ALL",
  group: "ALL",
  orderId: "D-104",
  role: "Руководитель",
  redistributed: false,
  ganttStart: "2027-04-14",
  ganttOnly: false,
  routeItem: "FILM",
  compare: "TM_RESTART",
  detailTab: "plan",
  search: "",
  mapRoutes: false,
  ...loadUI(),
};
let data: Data,
  world: any,
  workspaces = loadWorkspaces(),
  offer: Offer | undefined,
  draft: Order | undefined,
  comparison: Plan | undefined,
  busy = false,
  modal = "",
  errors: string[] = [];
const currentKey = () => workspaceKey(ui.mode, ui.scenario);
const ws = () => workspaces[currentKey()];
const nav = [
  ["overview", "grid", "Обзор дивизиона"],
  ["plan", "chart", "Месячный план IBP"],
  ["service", "check", "Сервис и риски"],
  ["economics", "chart", "Экономика и спрос"],
  ["orders", "orders", "Квоты и заказы"],
  ["gantt", "gantt", "Суточное расписание"],
  ["routes", "route", "Технология"],
  ["compare", "compare", "Сравнение A/B"],
];
const titles: Record<string, [string, string]> = {
  economics: [
    "Экономика и спрос",
    "Продуктовые направления, покупатели и обеспеченный спрос",
  ],
  service: [
    "Клиентский сервис и риски",
    "Прогноз исполнения исходных обязательств · без подмены факта",
  ],
  overview: [
    "Обзор дивизиона",
    "План продаж, производства и запасов в едином контуре",
  ],
  plan: ["Месячный план IBP", "От спроса и ресурсов — к согласованному плану"],
  orders: [
    "Квоты и клиентские заказы",
    "Коммерческая квота и физическая доступность — раздельно",
  ],
  gantt: [
    "Суточное расписание",
    "От обещания клиенту — к конкретной линии и дню",
  ],
  routes: [
    "Технологические маршруты",
    "Материалы, операции и альтернативы изготовления",
  ],
  compare: [
    "Сравнение сценариев",
    "Оцените влияние решений на выпуск, сервис и маржу",
  ],
  sources: [
    "Данные и источники",
    "Прозрачные допущения и проверяемая расчётная модель",
  ],
};
const calculatePlan = createCalculator();
function calculate(config = ws().config, orders = ws().orders): Promise<Plan> {
  return calculatePlan(data, config, orders);
}
function persist() {
  try {
    saveWorkspaces(workspaces);
    saveUI(ui);
  } catch {
    toast(
      "Не удалось сохранить состояние: проверьте доступное место браузера.",
      "error",
    );
  }
}
function toast(text: string, kind = "success") {
  let el = document.querySelector(".toast");
  if (el) el.remove();
  el = document.createElement("div");
  el.className = "toast " + kind;
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el?.remove(), 6500);
}
function context(): Context {
  return {
    d: data,
    w: ws(),
    ui,
    offer,
    draft,
    world,
    busy,
    comparison,
    dataErrors: errors,
  };
}
function controlPlan(w: Workspace): Plan {
  const r = controlIBP(ui.redistributed, w.config.capacityFactor * 580);
  const cfg = { ...w.config };
  return {
    id: "CONTROL-" + w.scenario,
    config: cfg,
    rows: r.rows.map((x) => ({
      month: "2027-04",
      plant: x.plant,
      item: "FILM",
      group: "PLY",
      unit: "M3",
      opening: x.opening,
      production: x.production,
      shipments: x.shipments,
      closing: x.closing,
      reference: x.plant === "KS" ? 680 : 300,
    })),
    demand: r.rows.map((x) => ({
      id: "CTRL-" + x.plant,
      month: "2027-04",
      item: "FILM",
      customer: "C011",
      segment: "DIST",
      unit: "M3",
      requested: x.shipments,
      covered: x.shipments,
      reason: "",
      allocations: [
        {
          plant: x.plant,
          qty: x.shipments,
          source: "CONTROL",
          path: [x.plant + "_FG", "C011"],
          cost: 0,
          margin: 0,
          segment: "DIST",
          item: "FILM",
          month: "2027-04",
          customer: "C011",
        },
      ],
    })),
    allocations: r.rows.flatMap((x) => [
      {
        plant: x.plant,
        qty: x.shipments * 0.3,
        source: "CONTROL",
        path: [x.plant + "_FG", "C011"],
        cost: 0,
        margin: 0,
        segment: "DIST",
        item: "FILM",
        month: "2027-04",
        customer: "C011",
      },
      {
        plant: x.plant,
        qty: x.shipments * 0.7,
        source: "CONTROL",
        path: [x.plant + "_FG", "C011"],
        cost: 0,
        margin: 0,
        segment: "OTHER",
        item: "FILM",
        month: "2027-04",
        customer: "C011",
      },
    ]),
    loads: [],
    materials: [],
    margin: 0,
    revenue: 0,
    warnings: [],
  };
}
async function ensureWorkspace(inherit = true) {
  const k = currentKey();
  if (!workspaces[k]) {
    const base = workspaces[workspaceKey(ui.mode, "BASE")];
    if (inherit && ui.scenario !== "BASE" && base) {
      const copy = structuredClone(base);
      copy.scenario = ui.scenario;
      copy.config = {
        ...copy.config,
        scenario: ui.scenario,
        name: ui.scenario,
      };
      copy.versions = [];
      delete copy.plan;
      workspaces[k] = copy;
      if (ui.scenario === "LAM_OUTAGE")
        workspaces[k] = replan(data, copy, ui.mode, {
          id: "SCENARIO-LAM",
          plant: "KS",
          res: "KS_LAM",
          start: "2027-04-18T00:00",
          end: "2027-04-20T00:00",
          reason: "Сценарий LAM_OUTAGE",
        });
    } else workspaces[k] = createWorkspace(data, ui.scenario, ui.mode);
  }
  ws().mode = ui.mode;
  if (ui.mode === "control") {
    ws().plan = controlPlan(ws());
    ws().calculatedAt = new Date().toISOString();
    return;
  }
  if (!ws().plan) {
    busy = true;
    render();
    try {
      workspaces[k].plan = await calculate(
        workspaces[k].config,
        workspaces[k].orders,
      );
      workspaces[k].calculatedAt = new Date().toISOString();
    } finally {
      busy = false;
    }
    persist();
  }
}
function render() {
  if (!data || !ws()) return;
  const w = ws(),
    c = context(),
    [title, subtitle] = titles[ui.screen] || titles.overview;
  const content =
    ui.screen === "overview"
      ? overview(c)
      : ui.screen === "economics"
        ? economicsScreen(c)
        : ui.screen === "service"
          ? serviceScreen(c)
          : ui.screen === "plan"
            ? planScreen(c)
            : ui.screen === "orders"
              ? ordersScreen(c)
              : ui.screen === "gantt"
                ? ganttScreen(c)
                : ui.screen === "routes"
                  ? routesScreen(c)
                  : ui.screen === "compare"
                    ? compareScreen(c)
                    : sourcesScreen(c);
  root.innerHTML = `<a class="skip-link" href="#main-content">Перейти к содержимому</a><aside class="sidebar" aria-label="Основная навигация"><a class="brand" href="#overview" data-action="navigate" data-id="overview"><img class="inplan-logo" src="${import.meta.env.BASE_URL}brand/inplan-logo.png" width="158" height="42" alt="In.Plan"/></a><div class="workspace-brand"><div class="sveza-logo">свеза<span>↗</span></div><div>Плитный дивизион<span>Планирование цепочки поставок</span></div></div><div class="nav-label">РАБОЧЕЕ ПРОСТРАНСТВО</div><nav>${nav.map(([id, ic, label]) => `<button data-action="navigate" data-id="${id}" class="nav-item ${ui.screen === id ? "active" : ""}">${icon(ic, 19)}<span>${label}</span>${id === "orders" ? '<span class="nav-count">' + w.orders.filter((o) => o.status === "REQUEST").length + "</span>" : ""}</button>`).join("")}</nav><div class="sidebar-demo"><span class="demo-symbol">${icon("leaf", 19)}</span><span class="eyebrow">СКВОЗНОЙ СЦЕНАРИЙ</span><strong>Один заказ.<br>Весь контур планирования.</strong><p>Д‑104 · 120 м³<br>Ламинированная фанера</p><button data-action="control-demo">Начать показ ${icon("arrow", 16)}</button></div><div class="sidebar-bottom"><button class="nav-item ${ui.screen === "sources" ? "active" : ""}" data-action="navigate" data-id="sources">${icon("help", 18)}<span>Данные и источники</span></button><button class="nav-item" data-action="reset">${icon("refresh", 18)}<span>Сбросить демо</span></button><div class="offline"><i></i> Автономное демо<span>v1.0</span></div></div></aside>
 <div class="main-shell"><header class="topbar"><div class="breadcrumb">Рабочее пространство ${icon("chevron", 13)} <strong>Свеза</strong> <span class="environment">DEMO</span></div><div class="topbar-right"><span class="local-status"><i></i> Сохранение в браузере</span><span class="divider"></span>${icon("user", 18)}<select id="role" aria-label="Роль">${["Руководитель", "Тактический планировщик", "Менеджер продаж", "Планировщик производства"].map((r) => `<option ${r === ui.role ? "selected" : ""}>${r}</option>`).join("")}</select><span class="avatar">СП</span></div></header>
 <main id="main-content" tabindex="-1"><div class="page-heading"><div><div class="eyebrow">ИНТЕГРИРОВАННОЕ ПЛАНИРОВАНИЕ <span>/</span> 2027</div><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${btn(icon("download", 16) + " Экспорт Excel", "export", "outline")}${btn(icon("settings", 16) + " Параметры расчёта", "config", "primary")}</div></div>
 <div class="filterbar"><label>Режим<select id="mode"><option value="network" ${ui.mode === "network" ? "selected" : ""}>Сеть · 7 комбинатов</option><option value="control" ${ui.mode === "control" ? "selected" : ""}>Контрольный Д‑104</option></select></label><label>Период<select id="month">${Array.from(
   { length: 12 },
   (_, i) => `2027-${String(i + 1).padStart(2, "0")}`,
 )
   .map(
     (m) =>
       `<option value="${m}" ${ui.month === m ? "selected" : ""}>${month(m)}</option>`,
   )
   .join(
     "",
   )}</select></label><label>Площадка<select id="plant"><option value="ALL">Все комбинаты</option>${data.loc
   .filter((l) => l.loc_type === "PLANT")
   .map(
     (l) =>
       `<option value="${l.loc}" ${ui.plant === l.loc ? "selected" : ""}>${esc(l.locdescr.replace("Свеза ", ""))}</option>`,
   )
   .join(
     "",
   )}</select></label><label>Продуктовая группа<select id="group">${Object.entries(
   groupNames,
 )
   .filter(([k]) => k !== "FILM")
   .map(
     ([k, v]) =>
       `<option value="${k}" ${ui.group === k ? "selected" : ""}>${v}</option>`,
   )
   .join(
     "",
   )}</select></label><label class="scenario-select">Сценарий<select id="scenario">${Object.entries(
   scenarioNames,
 )
   .map(
     ([k, v]) =>
       `<option value="${k}" ${ui.scenario === k ? "selected" : ""}>${v}</option>`,
   )
   .join("")}</select></label></div>
 <div class="versionbar"><span><i class="status-dot"></i> ${ui.mode === "control" ? "Контрольный стенд ТЗ 1.1" : "Демонстрационный сетевой план"} <span class="separator">/</span> <b>${esc(w.versions.at(-1)?.id || "Исходная публикация CSV")}</b>${busy ? ' <span class="calculating">· Расчёт…</span>' : ""}</span><span>Горизонт: январь — декабрь 2027 <span class="separator">·</span> ${w.plan ? "Расчёт: " + esc((w.calculatedAt || "").slice(0, 10)) : "Загрузка модели"}</span></div>
 ${busy && !w.plan ? `<div class="loading-panel"><div class="spinner"></div><h2>Считаем сквозной план</h2><p>7 комбинатов · 104 варианта изготовления · все уровни состава материалов (BOM)</p></div>` : content}
 <footer><span>In.Plan × Свеза <i>·</i> Демонстрационные данные, не отчётность компании</span><button data-action="navigate" data-id="sources">Методика и источники ${icon("external", 12)}</button></footer></main></div><div id="modal-root">${modal}</div>`;
  root
    .querySelectorAll<HTMLElement>(".table-wrap,.gantt-scroll")
    .forEach((el) => {
      el.tabIndex = 0;
      el.setAttribute("role", "region");
      el.setAttribute(
        "aria-label",
        el.querySelector("caption")?.textContent ||
          el.closest("section")?.querySelector("h2")?.textContent ||
          "Таблица данных, горизонтальная прокрутка",
      );
    });
}
function openModal(title: string, body: string, wide = false) {
  modal = `<div class="modal-backdrop"><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${title}</h2><button class="icon-btn" data-action="close-modal" aria-label="Закрыть">${icon("close")}</button></div>${body}</section></div>`;
  render();
  setTimeout(
    () =>
      document
        .querySelector<HTMLElement>(".modal input,.modal button")
        ?.focus(),
    0,
  );
}
function closeModal() {
  modal = "";
  render();
}
function navigate(id: string) {
  if (["stocks", "loads", "shortage", "versions"].includes(id)) {
    ui.detailTab = id;
    ui.screen = "plan";
  } else {
    ui.screen = id;
    if (id === "plan") ui.detailTab = "plan";
  }
  offer = undefined;
  draft = undefined;
  persist();
  render();
  window.scrollTo(0, 0);
}
async function runCalculation() {
  const k = currentKey();
  busy = true;
  modal = "";
  render();
  try {
    if (ui.mode === "control") ws().plan = controlPlan(ws());
    else {
      workspaces[k].plan = await calculate(
        workspaces[k].config,
        workspaces[k].orders,
      );
      workspaces[k].calculatedAt = new Date().toISOString();
      const issues = checkPlan(workspaces[k].plan!);
      if (issues.length) throw new Error(issues.slice(0, 5).join(", "));
    }
    ws().calculatedAt = new Date().toISOString();
    toast("План пересчитан. Опубликованные квоты и обещания не изменены.");
    persist();
  } finally {
    busy = false;
    render();
  }
}
function readOrderForm() {
  const form = document.querySelector<HTMLFormElement>("#order-form");
  if (!form) return draft || ws().orders.find((o) => o.id === ui.orderId)!;
  const fields = new FormData(form);
  const old =
    draft || ws().orders.find((o) => o.id === ui.orderId) || ws().orders[0];
  if (old.status === "CONFIRMED" || old.status === "SHIPPED") return old;
  return {
    ...old,
    id: String(fields.get("id")),
    customer: String(fields.get("customer")),
    segment: String(fields.get("segment")),
    item: String(fields.get("item")),
    qty: num(fields.get("qty")),
    requested: String(fields.get("requested")),
    split: fields.has("split"),
    multiplant: fields.has("multiplant"),
    startFrom: String(fields.get("startFrom")) as "log" | "veneer",
    status: "REQUEST" as const,
    revision: old.revision + 1,
  };
}
function operationModal(id: string) {
  const o = ws().operations.find((x) => x.id === id);
  if (!o) return;
  const prev = ws().operations.find((x) => x.id === o.predecessor);
  openModal(
    "Технологическая операция",
    `<div class="modal-body"><div class="eyebrow">${esc(o.batch)} / ${esc(o.item)}</div><h3>${esc(o.name)}</h3><dl class="details-grid"><dt>Ресурс / пул</dt><dd>${esc(o.res)} / ${esc(o.pool)}</dd><dt>Начало</dt><dd>${esc(o.start.replace("T", " "))}</dd><dt>Конец</dt><dd>${esc(o.end.replace("T", " "))}</dd><dt>Предшественник</dt><dd>${esc(prev?.name || "Материальное обеспечение / старт")} ${prev ? esc(prev.end) : ""}</dd><dt>Входной материал</dt><dd>${esc(o.input)}</dd><dt>Доступен не позднее</dt><dd>${esc(o.materialDate.replace("T", " "))}</dd><dt>Норма и переналадка</dt><dd>${fmt(o.rate, 2)} ед./ч + ${fmt(o.setup, 2)} ч</dd><dt>Объём партии</dt><dd>${fmt(o.qty, 1)} ${data.item.find((i) => i.item === o.item)?.baseuom}</dd><dt>Источник технологии</dt><dd>${o.sourceRows
      .split(",")
      .map((r) =>
        /^\d+$/.test(r)
          ? `<a href="./reference/process.xlsx#Лист1!A${r}" download>Лист1!A${r}</a>`
          : esc(r),
      )
      .join(
        ", ",
      )}</dd><dt>Состояние</dt><dd>${o.fixed ? "Зафиксирована: сохраняется при пересчёте" : "Плановая: допускает пересчёт"}</dd></dl><div class="action-row">${btn("К заказу " + esc(o.order) + " " + icon("arrow", 15), "open-order", "primary", 'data-id="' + o.order + '"')}${btn(o.fixed ? "Снять фиксацию" : "Зафиксировать операцию", "fix-operation", "", 'data-id="' + o.id + '"')}</div></div>`,
  );
}
function configModal() {
  const w = ws();
  openModal(
    "Параметры сценария",
    `<form id="config-form" class="modal-body"><div class="callout"><p>Изменения применяются к ${month(ui.month)}, ${ui.plant === "ALL" ? "всем площадкам" : ui.plant}, группе «${groupNames[ui.group]}». Черновик не изменяет утверждённые квоты.</p></div><div class="form-grid"><label class="full">Название версии<input name="name" value="${esc(w.config.name)}" required maxlength="60"/></label><label>Спрос, % к CSV<input name="demandFactor" type="number" min="0" max="300" step="1" value="${w.config.demandFactor * 100}"/></label><label>Доступная мощность, %<input name="capacityFactor" type="number" min="0" max="200" step="1" value="${w.config.capacityFactor * 100}"/></label><label>Переменные затраты, %<input name="costFactor" type="number" min="0" max="300" step="1" value="${w.config.costFactor * 100}"/></label><label>Начальный запас шпона, %<input name="veneerFactor" type="number" min="0" max="200" step="1" value="${w.config.veneerFactor * 100}"/></label></div><p class="secondary small-text">Фильтр группы ограничивает изменение спроса. Мощность и затраты меняются по всем переделам выбранной площадки в выбранном месяце. Запас шпона — на начало года по всей сети. В контрольном стенде спрос и материалы фиксированы, мощность меняет лимит Костромы 580 м³.</p><div class="action-row"><button class="btn primary" type="submit">Рассчитать черновик ${icon("refresh", 15)}</button>${btn("Отмена", "close-modal")}</div></form>`,
  );
}
function downtimeModal() {
  const plant = ui.plant === "ALL" ? "KS" : ui.plant;
  openModal(
    "Остановка оборудования",
    `<form id="down-form" class="modal-body"><div class="form-grid"><label class="full">Производственная линия<select name="res">${data.res.map((r) => `<option value="${r.res}" ${r.res === plant + "_LAM" ? "selected" : ""}>${r.loc} · ${esc(r.resdescr)} (${r.res})</option>`).join("")}</select></label><label>Первый день простоя<input type="date" name="start" value="2027-04-18" min="2027-01-01" max="2027-12-31" required/></label><label>Последний день включительно<input type="date" name="end" value="2027-04-19" min="2027-01-01" max="2027-12-31" required/></label><label class="full">Причина<input name="reason" value="Внеплановая остановка оборудования" required/></label></div><p class="secondary">Пересчитываются плановые операции. Зафиксированные операции остаются на месте и требуют ручного решения при конфликте.</p><div class="action-row"><button class="btn primary" type="submit">Применить и пересчитать</button>${btn("Отмена", "close-modal")}</div></form>`,
  );
}
function applyDown(down: Down) {
  workspaces[currentKey()] = replan(data, ws(), ui.mode, down);
  offer = undefined;
  persist();
  render();
  toast("Прогноз обновлён. Подтверждённые даты сохранены.");
}
async function action(action: string, id: string) {
  if (action === "navigate") {
    closeModal();
    navigate(id);
  } else if (action === "analytics-unit") {
    ui.analyticsUnit = id === "T" ? "T" : "M3";
    persist();
    render();
  } else if (action === "economics-group") {
    ui.group = id;
    ui.analyticsUnit = id === "BIO" ? "T" : "M3";
    navigate("economics");
  } else if (action === "workload-day") {
    ui.ganttStart = id;
    ui.ganttOnly = false;
    navigate("gantt");
  } else if (action === "resource") {
    ui.plant = id;
    navigate("loads");
  } else if (action === "expand-chart") {
    const panel = document.getElementById(id);
    const expanded = panel?.classList.toggle("chart-expanded");
    panel
      ?.querySelector("button.expand-chart")
      ?.setAttribute("aria-expanded", String(!!expanded));
    const label = panel?.querySelector("button.expand-chart span");
    if (label) label.textContent = expanded ? "Свернуть" : "Развернуть";
  } else if (action === "demo-portfolio") {
    openModal(
      "Загрузить живой пример?",
      `<div class="modal-body"><p>Будут добавлены 7 заказов DEMO-* (фанера и ламинированная фанера), реальные резервы квот и операции. Затем учебный ремонт пресса в Костроме 13–17 апреля изменит прогноз исполнения. Это синтетический пример, не реальные обязательства.</p><p>Исходные заявки Д-* и опубликованные версии сохраняются. При невозможности подтвердить любой заказ не изменится ничего. Повторная загрузка заблокирована.</p><div class="action-row">${btn("Загрузить и пересчитать", "demo-portfolio-confirm", "primary")}${btn("Отмена", "close-modal")}</div></div>`,
    );
  } else if (action === "demo-portfolio-confirm") {
    if (busy) return;
    const k = currentKey();
    const original = workspaces[k];
    const candidate = loadDemoPortfolio(data, original);
    busy = true;
    modal = "";
    render();
    try {
      candidate.plan = await calculate(candidate.config, candidate.orders);
      candidate.calculatedAt = new Date().toISOString();
      workspaces[k] = candidate;
      ui.month = "2027-04";
      ui.plant = "ALL";
      ui.group = "ALL";
      ui.analyticsUnit = "M3";
      persist();
      toast(
        "Демо-портфель загружен: проверьте OTIF, сервис и суточное расписание.",
      );
    } finally {
      busy = false;
      render();
    }
  } else if (action === "close-modal") closeModal();
  else if (action === "config") configModal();
  else if (action === "quota-transfer") {
    const qs = quotas(data, ws()).filter(
      (q) =>
        q.month === ui.month && (ui.plant === "ALL" || q.plant === ui.plant),
    );
    const options = qs
      .map(
        (q) =>
          `<option value="${esc(q.key)}">${q.plant} · ${q.group} · ${q.segment}: свободно ${fmt(quotaRemaining(ws(), q), 1)}</option>`,
      )
      .join("");
    openModal(
      "Ручное перераспределение квоты",
      `<form id="quota-form" class="modal-body"><p>Допускается перенос свободного объёма между сегментами одной площадки, группы и месяца. Общий лимит отгрузок не меняется; создаётся новая версия и запись решения.</p><div class="form-grid"><label class="full">Источник<select name="from">${options}</select></label><label class="full">Получатель<select name="to">${options}</select></label><label>Объём<input name="qty" type="number" min="0.1" step="0.1" required/></label><label>Владелец решения<input name="owner" value="${esc(ui.role)}" required/></label><label class="full">Причина<input name="reason" required/></label></div><div class="action-row"><button class="btn primary" type="submit">Сохранить решение</button>${btn("Отмена", "close-modal")}</div></form>`,
    );
  } else if (action === "ship-line") {
    openModal(
      "Зафиксировать демонстрационную отгрузку?",
      `<div class="modal-body"><p>Это ввод условного факта на прогнозную дату. Объём останется в потреблении квоты и не освободится при отмене заказа.</p><div class="action-row">${btn("Зафиксировать факт", "ship-confirm", "primary", 'data-id="' + id + '"')}${btn("Отмена", "close-modal")}</div></div>`,
    );
  } else if (action === "ship-confirm") {
    workspaces[currentKey()] = shipLine(ws(), ui.orderId, id);
    modal = "";
    draft = undefined;
    offer = undefined;
    persist();
    render();
    toast("Демо-отгрузка зафиксирована. Квота по-прежнему потреблена.");
  } else if (action === "export") {
    exportWorkspace(
      data,
      ws(),
      ui.mode,
      ui.month,
      ui.plant,
      ui.group,
      ui.redistributed,
      ui.analyticsUnit || "M3",
    );
    toast("Excel сформирован из текущего расчётного состояния.");
  } else if (action === "plant") {
    ui.plant = id;
    ui.screen = "plan";
    ui.detailTab = "plan";
    persist();
    render();
  } else if (action === "clear-plant") {
    ui.plant = "ALL";
    persist();
    render();
  } else if (action === "month") {
    ui.month = id;
    persist();
    render();
  } else if (action === "map-routes") {
    ui.mapRoutes = !ui.mapRoutes;
    persist();
    render();
  } else if (action === "plan-tab") {
    ui.detailTab = id;
    persist();
    render();
  } else if (action === "control-demo") {
    ui.mode = "control";
    ui.scenario = "BASE";
    ui.month = "2027-04";
    ui.plant = "ALL";
    ui.group = "ALL";
    ui.screen = "plan";
    ui.detailTab = "plan";
    ui.orderId = "D-104";
    draft = undefined;
    offer = undefined;
    await ensureWorkspace(false);
    persist();
    render();
  } else if (action === "redistribute") {
    ui.redistributed = true;
    ws().plan = controlPlan(ws());
    persist();
    render();
    toast("100 м³ перераспределены в Мантурово. Баланс сохранён.");
  } else if (action === "approve") {
    if (ui.mode === "control" && !ui.redistributed)
      throw new Error(
        "Сначала устраните перегрузку и перераспределите выпуск.",
      );
    if (!ws().plan) throw new Error("Сначала рассчитайте план.");
    try {
      workspaces[currentKey()] = publishPlan(data, ws(), ws().plan!);
    } catch (e) {
      openModal(
        "Превышения принятых обязательств",
        `<div class="modal-body"><div class="callout warn">${icon("alert")}<p>Новые лимиты ниже действующих обязательств. Они не будут отменены. Новые подтверждения сверх лимита будут заблокированы.</p></div><pre class="warning-list">${esc((e as Error).message)}</pre><div class="action-row">${btn("Опубликовать с превышениями", "approve-over", "primary")}${btn("Вернуться к плану", "close-modal")}</div></div>`,
        true,
      );
      return;
    }
    offer = undefined;
    persist();
    render();
    toast("Версия утверждена. Квоты опубликованы из согласованных отгрузок.");
  } else if (action === "approve-over") {
    workspaces[currentKey()] = publishPlan(data, ws(), ws().plan!, true);
    offer = undefined;
    modal = "";
    persist();
    render();
    toast("План опубликован; превышения сохранены в истории версии.");
  } else if (action === "quota-from-plan") {
    ui.plant = id;
    ui.screen = "orders";
    ui.orderId = "D-104";
    draft = undefined;
    offer = undefined;
    persist();
    render();
  } else if (action === "open-order") {
    modal = "";
    ui.screen = "orders";
    ui.orderId = id;
    draft = undefined;
    offer = undefined;
    persist();
    render();
  } else if (action === "new-order") {
    draft = {
      id: "D-" + (300 + ws().orders.length),
      customer: "C011",
      segment: "DIST",
      item: "FILM",
      qty: 30,
      requested: "2027-04-20",
      split: true,
      multiplant: true,
      status: "REQUEST",
      lines: [],
      revision: 0,
      forecastConsumption: true,
      startFrom: "veneer",
    };
    ui.orderId = draft.id;
    ws().orders.push(structuredClone(draft));
    offer = undefined;
    persist();
    render();
  } else if (action === "check-order") {
    draft = readOrderForm();
    if (
      ws().orders.some(
        (o) =>
          o.id === draft!.id &&
          (o.status === "CONFIRMED" || o.status === "SHIPPED"),
      )
    )
      throw new Error(
        "Заказ с таким номером уже подтверждён. Откройте его карточку.",
      );
    ui.orderId = draft.id;
    offer = offerOrder(data, ws(), draft, ui.mode);
    render();
    if (!offer.complete)
      toast(
        "Полное предложение недоступно. Причины показаны в карточке.",
        "error",
      );
  } else if (action === "confirm-order") {
    if (!draft || !offer) throw new Error("Сначала проверьте доступность.");
    workspaces[currentKey()] = confirmOffer(data, ws(), draft, offer);
    draft = undefined;
    offer = undefined;
    const errs = checkWorkspace(data, ws(), ui.mode);
    if (errs.length) toast(errs.join(", "), "error");
    persist();
    render();
    toast("Заказ подтверждён: квота, обеспечение и партии закреплены.");
  } else if (action === "cancel-order") {
    openModal(
      "Отменить неотгружённый объём?",
      `<div class="modal-body"><p>Квота и физическое обеспечение ${esc(ui.orderId)} будут освобождены. Отгруженный объём не возвращается.</p><div class="action-row">${btn("Отменить заказ", "cancel-confirm", "danger")}${btn("Не отменять", "close-modal")}</div></div>`,
    );
  } else if (action === "cancel-confirm") {
    workspaces[currentKey()] = cancelOrder(ws(), ui.orderId);
    draft = undefined;
    offer = undefined;
    modal = "";
    persist();
    render();
    toast("Неотгружённый объём отменён. Квоты и резервы освобождены.");
  } else if (action === "order-gantt" || action === "batch") {
    ui.screen = "gantt";
    ui.ganttOnly = true;
    const ops = ws().operations.filter((o) =>
      action === "batch" ? o.batch === id : o.order === ui.orderId,
    );
    if (ops.length) {
      ui.ganttStart = addDays(
        ops.map((o) => o.start.slice(0, 10)).sort()[0],
        -1,
      );
      if (action === "batch") ui.orderId = ops[0].order;
    }
    modal = "";
    persist();
    render();
  } else if (action === "operation") operationModal(id);
  else if (action === "fix-operation") {
    const op = ws().operations.find((o) => o.id === id)!;
    op.fixed = !op.fixed;
    ws().revision++;
    persist();
    operationModal(id);
  } else if (action === "gantt-all" || action === "gantt-order") {
    ui.ganttOnly = action === "gantt-order";
    persist();
    render();
  } else if (action === "gantt-prev" || action === "gantt-next") {
    ui.ganttStart = addDays(ui.ganttStart, action === "gantt-prev" ? -14 : 14);
    persist();
    render();
  } else if (action === "gantt-latest") {
    const ops = ws().operations.filter(
      (o) => !ui.ganttOnly || o.order === ui.orderId,
    );
    if (ops.length)
      ui.ganttStart = addDays(
        ops
          .map((o) => o.end.slice(0, 10))
          .sort()
          .at(-1)!,
        -7,
      );
    persist();
    render();
  } else if (action === "downtime") downtimeModal();
  else if (action === "preset-outage" || action === "preset-may") {
    if (!ws().orders.some((o) => o.id === "D-104" && o.status === "CONFIRMED"))
      throw new Error("Сначала подтвердите заказ Д‑104 в контрольном режиме.");
    applyDown({
      id: action,
      plant: "KS",
      res: "KS_LAM",
      start: "2027-04-18T00:00",
      end: action === "preset-may" ? "2027-05-02T00:00" : "2027-04-20T00:00",
      reason:
        action === "preset-may"
          ? "Контроль переноса в май"
          : "Остановка ламинирования 18–19 апреля",
    });
  } else if (action === "change-promise") {
    workspaces[currentKey()] = changePromise(data, ws(), ui.orderId, id);
    draft = undefined;
    persist();
    render();
    toast(
      "Новый срок согласован после проверки квоты. Исходное обещание сохранено.",
    );
  } else if (action === "compare-calc") {
    busy = true;
    render();
    try {
      if (ui.compare.startsWith("VERSION:")) {
        const v = ws().versions.find((v) => v.id === ui.compare.slice(8));
        if (!v) throw new Error("Версия не найдена");
        comparison = structuredClone(v.plan);
      } else if (ui.mode === "control") {
        comparison = controlPlan({
          ...ws(),
          scenario: ui.compare as Scenario,
          config: {
            ...ws().config,
            scenario: ui.compare as Scenario,
            name: ui.compare,
          },
        });
      } else
        comparison = await calculate(
          {
            ...ws().config,
            scenario: ui.compare as Scenario,
            name: ui.compare,
          },
          ws().orders,
        );
    } finally {
      busy = false;
      render();
    }
  } else if (action === "route-operation") {
    const [routing, opernum] = id.split("|");
    const o = data.routing_operation.find(
      (o) => o.routing === routing && o.opernum === opernum,
    )!;
    openModal(
      esc(o.operdescrc),
      `<div class="modal-body"><dl class="details-grid"><dt>Маршрут</dt><dd>${esc(o.routing)}</dd><dt>Ресурс</dt><dd>${esc(o.res)}</dd><dt>Предшественник</dt><dd>${esc(o.predecessor || "Старт")}</dd><dt>Длительность</dt><dd>${o.duration} ч / ${o.oper_quantity} ${o.oper_quantity_buom}</dd><dt>Переналадка</dt><dd>${o.setupduration} ч</dd><dt>Исходные строки</dt><dd>${o.source_rows
        .split(",")
        .map((s) =>
          /^\d+$/.test(s)
            ? `<a href="./reference/process.xlsx#Лист1!A${s}" download>Лист1!A${s}</a>`
            : esc(s),
        )
        .join(
          ", ",
        )}</dd></dl><p class="secondary">Норма сетевого режима. Для Д‑104 контрольные скорости ТЗ §6 переопределяют эту норму.</p></div>`,
    );
  } else if (action === "reset") {
    openModal(
      "Восстановить исходные данные?",
      `<div class="modal-body"><p>Будут удалены пользовательские версии, подтверждения, простои и резервы во всех сценариях. Исходные CSV не изменятся.</p><div class="action-row">${btn("Сбросить всё", "reset-confirm", "danger")}${btn("Сохранить изменения", "close-modal")}</div></div>`,
    );
  } else if (action === "reset-confirm") {
    resetStorage();
    workspaces = {};
    offer = undefined;
    draft = undefined;
    comparison = undefined;
    ui.scenario = "BASE";
    ui.mode = "network";
    ui.month = "2027-04";
    ui.plant = "ALL";
    ui.group = "ALL";
    ui.redistributed = false;
    ui.screen = "overview";
    modal = "";
    await ensureWorkspace(false);
    persist();
    render();
    toast("Исходные данные восстановлены.");
  }
}
document.addEventListener("click", (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>(
    "[data-action]",
  );
  if (!target) return;
  e.preventDefault();
  if (target instanceof HTMLButtonElement && target.disabled) return;
  action(target.dataset.action!, target.dataset.id || "").catch((e) =>
    toast(e.message, "error"),
  );
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && modal) closeModal();
  if (e.key === "Escape")
    document.querySelectorAll(".chart-expanded").forEach((panel) => {
      panel.classList.remove("chart-expanded");
      panel
        .querySelector("button.expand-chart")
        ?.setAttribute("aria-expanded", "false");
      const label = panel.querySelector("button.expand-chart span");
      if (label) label.textContent = "Развернуть";
    });
  if (
    (e.key === "Enter" || e.key === " ") &&
    (e.target as Element).matches(".map-point")
  ) {
    e.preventDefault();
    const t = e.target as HTMLElement;
    action(t.dataset.action!, t.dataset.id || "");
  }
  if (e.key === "Tab" && modal) {
    const nodes = [
      ...document.querySelectorAll<HTMLElement>(
        ".modal button,.modal input,.modal select,.modal a",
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
  try {
    if (el.closest("#order-form")) {
      const oldId = ui.orderId;
      draft = readOrderForm();
      if (
        ws().orders.some(
          (o) =>
            o.id === draft!.id &&
            (o.status === "CONFIRMED" || o.status === "SHIPPED"),
        )
      ) {
        toast("Номер уже занят подтверждённым заказом.", "error");
        render();
        return;
      }
      ws().orders = ws()
        .orders.filter((o) => o.id !== oldId && o.id !== draft!.id)
        .concat(structuredClone(draft));
      ui.orderId = draft.id;
      offer = undefined;
      persist();
      render();
      return;
    }
    if (el.id === "mode" || el.id === "scenario") {
      if (busy) {
        render();
        return;
      }
      if (el.id === "mode") ui.mode = el.value as Mode;
      else ui.scenario = el.value as Scenario;
      offer = undefined;
      draft = undefined;
      comparison = undefined;
      await ensureWorkspace();
      persist();
      render();
    } else if (["month", "plant", "group", "role"].includes(el.id)) {
      (ui as unknown as Record<string, string>)[el.id] = el.value;
      if (el.id === "group") ui.analyticsUnit = el.value === "BIO" ? "T" : "M3";
      persist();
      render();
    } else if (el.id === "route-item") {
      ui.routeItem = el.value;
      persist();
      render();
    } else if (el.id === "gantt-start") {
      ui.ganttStart = el.value;
      persist();
      render();
    } else if (el.id === "compare-scenario") {
      ui.compare = el.value;
      comparison = undefined;
      persist();
      render();
    } else if (el.id === "map-routes") {
      ui.mapRoutes = el.checked;
      persist();
      render();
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
    const input = document.querySelector<HTMLInputElement>("#order-search")!;
    input.focus();
    input.setSelectionRange(pos, pos);
  }
});
document.addEventListener("submit", async (e) => {
  const form = e.target as HTMLFormElement;
  e.preventDefault();
  try {
    const fields = new FormData(form);
    if (form.id === "config-form") {
      ws().config = {
        ...ws().config,
        name: String(fields.get("name")),
        demandFactor: num(fields.get("demandFactor")) / 100,
        capacityFactor: num(fields.get("capacityFactor")) / 100,
        costFactor: num(fields.get("costFactor")) / 100,
        veneerFactor: num(fields.get("veneerFactor")) / 100,
        month: ui.month,
        plant: ui.plant,
        group: ui.group,
      };
      await runCalculation();
    }
    if (form.id === "quota-form") {
      workspaces[currentKey()] = transferQuota(
        data,
        ws(),
        String(fields.get("from")),
        String(fields.get("to")),
        num(fields.get("qty")),
        String(fields.get("owner")),
        String(fields.get("reason")),
      );
      modal = "";
      offer = undefined;
      persist();
      render();
      toast("Корректировка квоты опубликована, решение записано в журнал.");
    }
    if (form.id === "down-form") {
      const start = String(fields.get("start")),
        end = String(fields.get("end"));
      if (end < start)
        throw new Error("Конец простоя должен быть не раньше начала");
      const res = String(fields.get("res"));
      modal = "";
      applyDown({
        id: "DOWN-" + Date.now(),
        plant: res.slice(0, 2),
        res,
        start: start + "T00:00",
        end: addDays(end, 1) + "T00:00",
        reason: String(fields.get("reason")),
      });
    }
  } catch (e) {
    toast((e as Error).message, "error");
  }
});
async function boot() {
  try {
    [data, world] = await Promise.all([
      loadData((completed, total) => {
        const status = document.querySelector("#boot-status");
        if (status)
          status.textContent = `Загружаем данные: ${completed} из ${total} файлов…`;
      }),
      fetchText(import.meta.env.BASE_URL + "reference/world.geojson", 10000)
        .then((text) => JSON.parse(text))
        .catch(() => null),
    ]);
    errors = validateData(data);
    if (errors.length) throw new Error(errors.slice(0, 5).join("; "));
    await ensureWorkspace();
    render();
    window.dispatchEvent(new Event("inplan:ready"));
  } catch (e) {
    window.dispatchEvent(
      new CustomEvent("inplan:boot-error", { detail: (e as Error).message }),
    );
  }
}
boot();
