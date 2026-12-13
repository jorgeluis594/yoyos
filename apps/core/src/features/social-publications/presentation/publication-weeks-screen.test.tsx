// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { PublicationWeeksScreen, type ConnectionControls } from "./publication-weeks-screen";
import type { PublicationWeeksJson } from "./publication-weeks-json";
import { connectionControls, failedPayload, mockWeeks, noMessagesPayload, noPublicationsPayload, notEnoughWeeksPayload, weekRow, weeksPayload } from "./publication-weeks-fixtures";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

type Props = { weeks: Promise<PublicationWeeksJson>; onRetry?: () => void; retrying?: boolean; connection?: ConnectionControls };
async function mount(props: Props, lng = "es") {
  await i18n.changeLanguage(lng);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const render = (next: Props) => root!.render(<I18nextProvider i18n={i18n}><PublicationWeeksScreen onRetry={() => undefined} retrying={false} connection={connectionControls()} {...next} /></I18nextProvider>);
  await act(async () => render(props));
  return (next: Props) => act(async () => render(next));
}
const show = (payload: PublicationWeeksJson, lng = "es") => mount({ weeks: Promise.resolve(payload) }, lng);

const text = (node: Element | null | undefined) => (node?.textContent ?? "").replaceAll(" ", " ").replace(/\s+/g, " ").trim();
const chart = () => container.querySelector<HTMLElement>('[data-slot="week-chart"]');
const table = () => container.querySelector("table");
const rows = () => [...container.querySelectorAll<HTMLTableRowElement>("tbody tr")];
const rowOf = (week: string) => rows().find((row) => text(row.querySelector("th")) === `Semana del ${week}`)!;
const cells = (row: Element) => [...row.querySelectorAll("th, td")].map((cell) => text(cell));
const tooltip = () => container.querySelector<HTMLElement>('[data-slot="week-tooltip"]');
const guide = () => container.querySelector('[data-slot="week-guide"]');
const announcement = () => text(container.querySelector('[data-slot="week-announcement"]'));
const hit = (index: number) => container.querySelector<SVGElement>(`[data-slot="week-hit"][data-week-index="${index}"]`)!;
const selectedRows = () => rows().filter((row) => row.dataset.selected === "true");

function pointer(target: Element, type: string, init: { pointerType?: string; clientX?: number; clientY?: number } = {}) {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: init.pointerType ?? "mouse", clientX: init.clientX ?? 0, clientY: init.clientY ?? 0 });
  act(() => { target.dispatchEvent(event); });
}
const hover = (target: Element) => pointer(target, "pointerover");
const unhover = (target: Element) => pointer(target, "pointerout");
function tap(target: Element, at = { clientX: 40, clientY: 40 }) {
  pointer(target, "pointerdown", { pointerType: "touch", ...at });
  pointer(target, "pointerup", { pointerType: "touch", ...at });
}
/** What a browser does for a press: pointerdown, pointerup, then the focus change the press causes. */
function press(target: Element, pointerType: "touch" | "mouse", focusChart: boolean) {
  const at = { pointerType, clientX: 40, clientY: 40 };
  pointer(target, "pointerdown", at);
  pointer(target, "pointerup", at);
  act(() => { if (focusChart) chart()!.focus(); else chart()!.blur(); });
}
const tab = () => { act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); chart()!.focus(); }); };
const key = (name: string) => act(() => { chart()!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });

test("renders the week of 9 nov row as 5 (1 live · 1 video · 3 estados) | 4 600 | 19 | 9 | 47 % and the same values in its tooltip", async () => {
  await show(weeksPayload());
  expect(cells(rowOf("9 nov"))).toEqual(["Semana del 9 nov", "5 (1 live · 1 video · 3 estados)", "4 600", "19", "9", "47 %"]);
  expect(text(container.querySelector("h1"))).toBe("Publicaciones en redes");
  hover(rowOf("9 nov"));
  const lines = [...tooltip()!.querySelectorAll('[data-slot="week-tooltip-row"]')].map((line) => text(line));
  expect(text(tooltip()!.querySelector('[data-slot="week-tooltip-title"]'))).toBe("Semana del 9 nov");
  expect(lines).toEqual(["Vistas 4 600", "Publicaciones 5", "Chats nuevos 19", "Ventas 9"]);
  expect(text(tooltip()!.querySelector('[data-slot="week-tooltip-footer"]'))).toBe("Ventas por chat 47 %");
});

test("renders a week with no publication as 0 without a breakdown", async () => {
  const empty = weekRow("2026-11-09", {}, null, 4, 1);
  await show(weeksPayload({ weeks: [mockWeeks[4]!, empty, mockWeeks[7]!] }));
  expect(cells(rowOf("9 nov"))[1]).toBe("0");
  expect(text(rowOf("9 nov"))).not.toContain("(");
});

test("renders — in Ventas por chat in the row and the tooltip for 3 sales and 0 new chats, and 150 % for 12 over 8", async () => {
  const noChats = weekRow("2026-11-09", { video: 1 }, 100, 0, 3);
  const many = weekRow("2026-11-16", { video: 1 }, 100, 8, 12);
  await show(weeksPayload({ weeks: [mockWeeks[4]!, noChats, many] }));
  expect(cells(rowOf("9 nov")).at(-1)).toBe("—");
  expect(cells(rowOf("16 nov")).at(-1)).toBe("150 %");
  hover(rowOf("9 nov"));
  expect(text(tooltip()!.querySelector('[data-slot="week-tooltip-footer"]'))).toBe("Ventas por chat —");
  hover(rowOf("16 nov"));
  expect(text(tooltip()!.querySelector('[data-slot="week-tooltip-footer"]'))).toBe("Ventas por chat 150 %");
});

/** The header's accessible name: its aria-labelledby target when it has one, else its own text. */
const headName = (cell: Element) => {
  const id = cell.getAttribute("aria-labelledby");
  return text(id ? document.getElementById(id) : cell);
};
const helpOf = (metric: string) => container.querySelector<HTMLButtonElement>(`[data-slot="button"][aria-label="Qué significa ${metric}"]`)!;
const describedBy = (button: HTMLElement) => text(document.getElementById(button.getAttribute("aria-describedby")!));

test("the footnote is gone: each definition lives in a labelled help button next to its column header", async () => {
  await show(weeksPayload());
  expect(container.querySelector('[data-slot="week-footnote"]')).toBeNull();
  const expected: [string, string][] = [
    ["Publicaciones", "Tus videos de TikTok."], ["Vistas", "Vistas de tus videos de TikTok, actualizadas cada día."], ["Chats nuevos", "Personas que te escribieron por primera vez a tu WhatsApp."],
    ["Ventas", "Pedidos no cancelados, pagados o no."], ["Ventas por chat", "Ventas entre chats nuevos de la semana; puede pasar de 100 % porque hay ventas sin chat nuevo."],
  ];
  for (const [metric, definition] of expected) {
    const button = helpOf(metric);
    expect(button.closest("th")!.getAttribute("scope")).toBe("col");
    expect(describedBy(button)).toBe(definition); // read by a screen reader without opening the popover
  }
  expect(text(container)).not.toContain("videos y fotos");
  // The header is named by the metric alone, never by the help button's label, and the button keeps the design system's touch-target hook.
  expect([...container.querySelectorAll('thead th[scope="col"]')].map(headName)).toEqual(["Semana", "Publicaciones", "Vistas", "Chats nuevos", "Ventas", "Ventas por chat"]);
  for (const [metric] of expected) {
    const button = helpOf(metric);
    expect(button.getAttribute("data-slot")).toBe("button");
    expect(button.getAttribute("data-size")).toBe("icon-xs");
  }
});

test("the definition opens in a popover from the help button", async () => {
  await show(weeksPayload());
  act(() => helpOf("Vistas").click());
  const panel = document.querySelector('[data-slot="popover-content"]')!;
  expect(text(panel)).toContain("Vistas de tus videos de TikTok, actualizadas cada día.");
});

test("the WhatsApp link warning joins the Chats nuevos definition only when linkNoticeShown", async () => {
  const link = "Al vincular tu WhatsApp, tus clientes de siempre cuentan como chats nuevos la primera vez que te escriben.";
  await show(weeksPayload({ linkNoticeShown: true }));
  expect(describedBy(helpOf("Chats nuevos"))).toContain(link);
  expect(describedBy(helpOf("Ventas"))).not.toContain("Al vincular");
  act(() => root!.unmount());
  container.remove();
  await show(weeksPayload());
  expect(container.textContent).not.toContain("Al vincular tu WhatsApp");
});

test("renders the no-publication text without chart, table, link or zeros", async () => {
  await show(noPublicationsPayload);
  expect(text(container)).toContain("Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.");
  expect(text(container.querySelector("h1"))).toBe("Publicaciones en redes");
  expect(text(container)).toContain("Mira cómo se mueven juntas tus publicaciones");
  expect(chart()).toBeNull();
  expect(table()).toBeNull();
  expect(container.querySelector("a")).toBeNull();
  expect([...container.querySelectorAll("button")].map((button) => text(button))).toEqual(["Conectar TikTok"]);
  expect(text(container)).not.toMatch(/\b0\b/);
});

test("renders the no-message text without chart, table or zeros", async () => {
  await show(noMessagesPayload);
  expect(text(container)).toContain("Tus semanas se cuentan desde que llega a Yoyos el primer mensaje de tu WhatsApp. Si todavía no lo vinculaste, hazlo desde la app Yoyos.");
  expect(chart()).toBeNull();
  expect(table()).toBeNull();
  expect(container.querySelector("a")).toBeNull();
  expect([...container.querySelectorAll("button")].map((button) => text(button))).toEqual(["Conectar TikTok"]); // the not-connected block
  expect(text(container)).not.toMatch(/\b0\b/);
});

test("renders the not-enough-weeks text with desde el lunes 14 dic and no chart or table", async () => {
  await show(notEnoughWeeksPayload);
  expect(text(container)).toContain("Aún no hay suficientes datos. Tus números aparecen cuando tengas dos semanas completas: desde el lunes 14 dic.");
  expect(chart()).toBeNull();
  expect(table()).toBeNull();
});

test("renders 8 rows newest first and no row for the current week", async () => {
  await show(weeksPayload());
  expect(rows().map((row) => text(row.querySelector("th")))).toEqual([
    "Semana del 23 nov", "Semana del 16 nov", "Semana del 9 nov", "Semana del 2 nov", "Semana del 26 oct", "Semana del 19 oct", "Semana del 12 oct", "Semana del 5 oct",
  ]);
  expect(text(container)).not.toContain("Semana del 30 nov");
  expect([...container.querySelectorAll('[data-slot="week-hit"]')]).toHaveLength(8);
  expect(text(chart()!.querySelector('[data-slot="week-axis"]'))).toContain("5 oct");
});

test("omits the views line, legend entry, tooltip row, column and help button without views", async () => {
  const noViews = mockWeeks.map((week) => ({ ...week, views: null }));
  await show(weeksPayload({ weeks: noViews, viewsShown: false }));
  expect(container.querySelector('[data-series="views"]')).toBeNull();
  expect([...container.querySelectorAll("thead th")].map(headName)).toEqual(["Semana", "Publicaciones", "Chats nuevos", "Ventas", "Ventas por chat"]);
  expect(text(container)).not.toContain("Vistas");
  hover(rowOf("9 nov"));
  expect(tooltip()!.querySelectorAll('[data-slot="week-tooltip-row"]')).toHaveLength(3);
  expect(cells(rowOf("9 nov"))).toEqual(["Semana del 9 nov", "5 (1 live · 1 video · 3 estados)", "19", "9", "47 %"]);
});

test("renders — for a week without views in the row and the tooltip", async () => {
  const weeks = mockWeeks.map((week, index) => index === 5 ? { ...week, views: null } : week);
  await show(weeksPayload({ weeks }));
  expect(cells(rowOf("9 nov"))[2]).toBe("—");
  hover(rowOf("9 nov"));
  expect(text(tooltip()!.querySelector('[data-series="views"]'))).toBe("Vistas —");
  expect(container.querySelector('[data-series="views"]')).not.toBeNull();
});

test("shows skeletons and announces Cargando tus números while the promise is pending", async () => {
  await mount({ weeks: new Promise(() => undefined) });
  expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  expect(text(container.querySelector('[role="status"][aria-busy="true"]'))).toBe("Cargando tus números");
  expect(text(container.querySelector("h1"))).toBe("Publicaciones en redes");
  expect(table()).toBeNull();
});

test("renders the error with Reintentar inside the page and keeps the title", async () => {
  const onRetry = vi.fn();
  await mount({ weeks: Promise.resolve(failedPayload), onRetry });
  expect(text(container.querySelector("h1"))).toBe("Publicaciones en redes");
  expect(text(container.querySelector('[role="alert"]'))).toContain("No pudimos cargar tus números. Inténtalo otra vez.");
  expect(chart()).toBeNull();
  expect(table()).toBeNull();
  const retry = [...container.querySelectorAll("button")].find((button) => text(button) === "Reintentar")!;
  expect(retry.disabled).toBe(false);
  act(() => retry.click());
  expect(onRetry).toHaveBeenCalledTimes(1);
});

test("renders a rejected promise as the failed state with Reintentar, title kept", async () => {
  const onRetry = vi.fn();
  await mount({ weeks: Promise.reject(new Error("stream timed out")), onRetry });
  expect(text(container.querySelector("h1"))).toBe("Publicaciones en redes");
  expect(text(container.querySelector('[role="alert"]'))).toContain("No pudimos cargar tus números. Inténtalo otra vez.");
  expect(chart()).toBeNull();
  const retry = [...container.querySelectorAll("button")].find((button) => text(button) === "Reintentar")!;
  act(() => retry.click());
  expect(onRetry).toHaveBeenCalledTimes(1);
});

test("keeps Reintentar disabled while retrying and shows the skeletons again", async () => {
  const onRetry = vi.fn();
  const failed = Promise.resolve(failedPayload);
  const render = await mount({ weeks: failed, onRetry });
  await render({ weeks: failed, onRetry, retrying: true });
  const retry = [...container.querySelectorAll("button")].find((button) => text(button).startsWith("Reintentar"))!;
  expect(retry.disabled).toBe(true);
  expect(retry.getAttribute("aria-busy")).toBe("true");
  act(() => retry.click());
  expect(onRetry).not.toHaveBeenCalled();
  expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  expect(text(container.querySelector("h1"))).toBe("Publicaciones en redes");
});

test("shows the chart and table when the retry succeeds", async () => {
  const failed = Promise.resolve(failedPayload);
  const render = await mount({ weeks: failed });
  await render({ weeks: failed, retrying: true });
  await render({ weeks: Promise.resolve(weeksPayload()), retrying: false });
  expect(chart()).not.toBeNull();
  expect(rows()).toHaveLength(8);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
});

test("hovering a week in the chart tints its row and hovering a row shows the guide and tooltip on that week", async () => {
  await show(weeksPayload());
  expect(tooltip()).toBeNull();
  expect(guide()).toBeNull();
  hover(hit(5));
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 9 nov"]);
  expect(guide()).not.toBeNull();
  expect(text(tooltip()!.querySelector('[data-slot="week-tooltip-title"]'))).toBe("Semana del 9 nov");
  unhover(hit(5));
  expect(selectedRows()).toHaveLength(0);
  expect(tooltip()).toBeNull();
  hover(rowOf("16 nov"));
  expect(guide()!.getAttribute("data-week-index")).toBe("6");
  expect(text(tooltip()!.querySelector('[data-slot="week-tooltip-title"]'))).toBe("Semana del 16 nov");
  expect(selectedRows()).toHaveLength(1);
  unhover(rowOf("16 nov"));
  expect(tooltip()).toBeNull();
});

test("the selected row keeps its warm tint when hovered and unselected rows have no hover tint", async () => {
  await show(weeksPayload());
  hover(rowOf("16 nov"));
  const selected = rowOf("16 nov");
  expect(selected.className).toContain("bg-[color-mix(");
  expect(selected.className).toContain("hover:bg-[color-mix(");
  expect(selected.className).not.toContain("hover:bg-transparent");
  const other = rowOf("9 nov");
  expect(other.className).toContain("hover:bg-transparent");
  expect(other.className).not.toContain("color-mix");
});

test("tapping a row selects its week in chart and table and tapping elsewhere clears it", async () => {
  await show(weeksPayload());
  tap(rowOf("2 nov"));
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 2 nov"]);
  expect(guide()!.getAttribute("data-week-index")).toBe("4");
  tap(hit(1));
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 12 oct"]);
  tap(container.querySelector("h1")!);
  expect(selectedRows()).toHaveLength(0);
  expect(tooltip()).toBeNull();
});

test("a tap on a row after touching the chart keeps the row selected when the chart loses focus", async () => {
  await show(weeksPayload());
  press(hit(5), "touch", true);
  expect(guide()!.getAttribute("data-week-index")).toBe("5");
  press(rowOf("2 nov"), "touch", false);
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 2 nov"]);
  expect(guide()!.getAttribute("data-week-index")).toBe("4");
  expect(announcement()).toBe("");
});

test("a click on a row after clicking the chart keeps the row selected when the chart loses focus", async () => {
  await show(weeksPayload());
  press(hit(5), "mouse", true);
  hover(rowOf("2 nov"));
  press(rowOf("2 nov"), "mouse", false);
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 2 nov"]);
});

test("a tap on an axis label does not select or announce the newest week", async () => {
  await show(weeksPayload());
  press(chart()!.querySelector('[data-slot="week-axis"] text')!, "touch", true);
  expect(selectedRows()).toHaveLength(0);
  expect(tooltip()).toBeNull();
  expect(announcement()).toBe("");
});

test("a fast click on a column selects that week, not the newest", async () => {
  await show(weeksPayload());
  press(hit(1), "mouse", true);
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 12 oct"]);
  expect(announcement()).toBe("");
});

test("a horizontal swipe on the table selects no week", async () => {
  await show(weeksPayload());
  const row = rowOf("2 nov");
  pointer(row, "pointerdown", { pointerType: "touch", clientX: 200, clientY: 40 });
  pointer(row, "pointerup", { pointerType: "touch", clientX: 40, clientY: 44 });
  expect(selectedRows()).toHaveLength(0);
  expect(tooltip()).toBeNull();
  tap(rowOf("9 nov"));
  pointer(row, "pointerdown", { pointerType: "touch", clientX: 200, clientY: 40 });
  pointer(row, "pointerup", { pointerType: "touch", clientX: 40, clientY: 44 });
  expect(selectedRows().map((selected) => text(selected.querySelector("th")))).toEqual(["Semana del 9 nov"]);
});

test("arrow keys, Home, End and Escape move and clear the chart selection and announce the week once", async () => {
  await show(weeksPayload());
  act(() => chart()!.focus());
  const title = () => text(tooltip()!.querySelector('[data-slot="week-tooltip-title"]'));
  expect(title()).toBe("Semana del 23 nov");
  key("ArrowLeft");
  expect(title()).toBe("Semana del 16 nov");
  expect(announcement()).toBe("Semana del 16 nov: Vistas 2 400, Publicaciones 9, Chats nuevos 8, Ventas 3, Ventas por chat 38 %");
  key("ArrowLeft");
  expect(title()).toBe("Semana del 9 nov");
  expect(announcement()).toBe("Semana del 9 nov: Vistas 4 600, Publicaciones 5, Chats nuevos 19, Ventas 9, Ventas por chat 47 %");
  expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  key("Home");
  expect(title()).toBe("Semana del 5 oct");
  key("ArrowLeft");
  expect(title()).toBe("Semana del 5 oct");
  key("End");
  expect(title()).toBe("Semana del 23 nov");
  key("ArrowRight");
  expect(title()).toBe("Semana del 23 nov");
  key("Escape");
  expect(tooltip()).toBeNull();
  expect(selectedRows()).toHaveLength(0);
  expect(announcement()).toBe("");
});

test("tabbing into the chart selects the newest week and tabbing out clears the selection", async () => {
  await show(weeksPayload());
  expect(chart()!.getAttribute("tabindex")).toBe("0");
  expect(chart()!.getAttribute("aria-label")).toBe("Gráfico de tus últimas semanas");
  expect(text(container.querySelector(`#${CSS.escape(chart()!.getAttribute("aria-describedby")!)}`))).toBe("Usa las flechas para cambiar de semana. Los números están en la tabla.");
  expect(chart()!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  expect([...container.querySelectorAll("tbody tr")].every((row) => row.getAttribute("tabindex") === null)).toBe(true);
  act(() => chart()!.focus());
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 23 nov"]);
  act(() => chart()!.blur());
  expect(selectedRows()).toHaveLength(0);
  expect(tooltip()).toBeNull();
});

test("tabbing into the chart while a pointer selection exists selects the newest week and announces it", async () => {
  await show(weeksPayload());
  hover(hit(2));
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 19 oct"]);
  tab();
  expect(selectedRows().map((row) => text(row.querySelector("th")))).toEqual(["Semana del 23 nov"]);
  expect(announcement()).toContain("Semana del 23 nov: Vistas 9 100");
  act(() => chart()!.blur());
  expect(selectedRows()).toHaveLength(0);
});

test("shows each series' marker shape next to its colour in the legend and the tooltip", async () => {
  await show(weeksPayload());
  const shapes = (scope: ParentNode) => [...scope.querySelectorAll("[data-series][data-marker]")].map((node) => `${node.getAttribute("data-series")}:${node.getAttribute("data-marker")}`);
  const expected = ["views:circle", "publications:square", "newChats:triangle", "sales:diamond"];
  expect(shapes(container.querySelector('[data-slot="week-legend"]')!)).toEqual(expected);
  hover(rowOf("9 nov"));
  expect(shapes(tooltip()!)).toEqual(expected);
  expect([...container.querySelectorAll('[data-slot="week-legend"] li')].map((item) => text(item))).toEqual(["Vistas", "Publicaciones", "Chats nuevos", "Ventas"]);
});

test("the table has column headers and each week as row header", async () => {
  await show(weeksPayload());
  expect([...container.querySelectorAll('thead th[scope="col"]')].map(headName)).toEqual(["Semana", "Publicaciones", "Vistas", "Chats nuevos", "Ventas", "Ventas por chat"]);
  expect(rows().every((row) => row.querySelector('th[scope="row"]'))).toBe(true);
});

test("renders the Portuguese texts and number format with the panel in pt", async () => {
  await show(weeksPayload({ linkNoticeShown: true }), "pt");
  expect(text(container.querySelector("h1"))).toBe("Publicações nas redes");
  expect(text(container)).toContain("Como cada número se moveu");
  const week = [...container.querySelectorAll("tbody tr")].find((row) => text(row.querySelector("th")) === "Semana de 9 nov")!;
  expect(cells(week)).toEqual(["Semana de 9 nov", "5 (1 live · 1 vídeo · 3 status)", "4.600", "19", "9", "47%"]);
  expect([...container.querySelectorAll('thead th')].map(headName)).toEqual(["Semana", "Publicações", "Visualizações", "Novos chats", "Vendas", "Vendas por chat"]);
  expect(describedBy(container.querySelector<HTMLElement>('[data-slot="button"][aria-label="O que significa Novos chats"]')!)).toContain("Ao vincular seu WhatsApp");
  act(() => root!.unmount());
  container.remove();
  await show(notEnoughWeeksPayload, "pt");
  expect(text(container)).toContain("a partir de segunda-feira 14 dez");
});
