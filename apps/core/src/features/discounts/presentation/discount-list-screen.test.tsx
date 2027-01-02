// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, useLoaderData } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import type { DiscountPage, DiscountRow } from "@core/src/features/discounts/application/list-discounts";
import { replyAction } from "@core/src/features/discounts/presentation/discount-actions";
import { DiscountListScreen, type DiscountListData } from "@core/src/features/discounts/presentation/discount-list-screen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = ""; });

const row = (name: string, state: DiscountRow["state"]): DiscountRow => ({ kind: "promotion", state, orders: 128, unreachedProducts: 0,
  promotion: { id: name, name, value: { kind: "percent", percent: 15 }, productIds: ["a", "b"], startsOn: "2026-12-10", endsOn: "2026-12-25", switchedOff: state === "off", version: 1, createdAt: new Date(0) } });
const page = (rows: readonly DiscountRow[], extra: Partial<DiscountPage> = {}): DiscountPage =>
  ({ rows, page: 1, pages: 1, total: rows.length, counts: { active: 0, scheduled: 0, off: 0, ended: 0 }, isEmpty: false, ...extra });

async function mount(read: () => DiscountPage, path = "/es-PE/discounts") {
  const Stub = createRoutesStub([{
    path: "/es-PE/discounts",
    Component: () => <DiscountListScreen data={useLoaderData<DiscountListData>()} />,
    loader: () => ({ list: Promise.resolve(read()), criteria: { search: null, state: null, page: 1 }, currency: "PEN", listPath: "/es-PE/discounts" }),
    action: () => replyAction({ ok: true, state: "off" }),
  }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={[path]} /></I18nextProvider>));
}

const buttons = () => [...document.body.querySelectorAll("button")];
const press = (element: Element) => act(async () => {
  element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  (element as HTMLElement).click();
});
const openMenu = (name: string) => act(async () => {
  buttons().find((button) => button.getAttribute("aria-label") === `Acciones de ${name}`)!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
});
const menuItems = () => [...document.body.querySelectorAll('[role="menuitem"]')];

test("the menu of an ended discount offers only Ver and Duplicar", async () => {
  await mount(() => page([row("Campaña navideña", "ended")]));
  await openMenu("Campaña navideña");
  expect(menuItems().map((item) => item.textContent)).toEqual(["Ver", "Duplicar"]);
  expect(menuItems()[1].getAttribute("href")).toBe("/es-PE/discounts/promotions/new?from=Campa%C3%B1a%20navide%C3%B1a");
});

test("each row says its value, reach, state and orders", async () => {
  await mount(() => page([row("Campaña navideña", "ended")]));
  const text = container.textContent!;
  for (const part of ["15 % de descuento", "2 productos", "Terminado", "128", "Los descuentos no se aplican en la venta en tienda."]) expect(text).toContain(part);
});

test("the toast stays when the switched row was the last one of the filter", async () => {
  let reads = 0;
  await mount(() => reads++ === 0 ? page([row("Live", "active")]) : page([], { counts: { active: 0, scheduled: 0, off: 1, ended: 0 } }));
  await openMenu("Live");
  await press(menuItems().find((item) => item.textContent === "Apagar")!);
  await press(buttons().find((button) => button.textContent === "Apagar promoción")!);
  expect(document.body.textContent).toContain("No hay descuentos con estos filtros.");
  expect(document.body.textContent).toContain("Promoción apagada.");
});

test("a business without discounts sees two cards and no Nuevo descuento", async () => {
  await mount(() => page([], { isEmpty: true }));
  const text = container.textContent!;
  expect(text).toContain("Elige qué quieres ofrecer a tus clientes.");
  expect([...container.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Crear promoción", "/es-PE/discounts/promotions/new"], ["Crear entrega gratis", "/es-PE/discounts/free-deliveries/new"],
  ]);
  expect(text).not.toContain("Nuevo descuento");
  expect(container.querySelector('input[type="search"]')).toBeNull();
});
