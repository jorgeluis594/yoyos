// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { DashboardView } from "@core/src/features/dashboard/presentation/dashboard-view";
import type { DashboardData, PendingLinks } from "@core/src/features/dashboard/presentation/dashboard-data";
import type { Pending } from "@core/src/features/dashboard/domain/dashboard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const instanceFor = async (lng: "es" | "pt") => {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng, resources, interpolation: { escapeValue: false } });
  return i18n;
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

async function show(dashboard: DashboardData, lng: "es" | "pt" = "es", onLoad: () => void = () => {}) {
  const i18n = await instanceFor(lng);
  const router = createMemoryRouter([{ path: "/", element: <DashboardView dashboard={dashboard} />, loader: () => { onLoad(); return null; } }]);
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
}

const links: PendingLinks = { paymentsToReview: "/es-PE/orders?payment=to_review", toDispatch: "/es-PE/orders?dispatch=overdue%2Ctoday", soldOut: "/es-PE/products?stock=sold_out", lowStock: "/es-PE/products?stock=low", receivable: "/es-PE/orders?unpaid=1" };
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const summary = (pending: Partial<Pending> = {}, receivable = { orders: 12, owed: [money(1240)] }): DashboardData => ({
  kind: "summary", links,
  pending: { paymentsToReview: 0, toDispatch: 0, overdue: 0, soldOut: 0, lowStock: 0, ...pending },
  today: { sold: [money(320)], soldYesterday: [money(410)], received: [money(200)], orders: 4, averageTicket: [money(80)], receivable },
});
const text = () => container.textContent!.replace(/\s+/g, " ");
const linkTexts = () => [...container.querySelectorAll("a")].map((link) => [link.textContent!.replace(/\s+/g, " ").trim(), link.getAttribute("href")]);

test("each counter above zero is one link with its number and text, and the late mark is inside the dispatch link", async () => {
  await show(summary({ paymentsToReview: 3, toDispatch: 5, overdue: 2, soldOut: 4, lowStock: 6 }, { orders: 0, owed: [money(0)] }));
  expect(linkTexts()).toEqual([["3 pagos por revisar", links.paymentsToReview], ["5 pedidos por despachar 2 atrasados", links.toDispatch], ["4 variantes agotadas", links.soldOut], ["6 variantes con stock bajo", links.lowStock]]);
});

test("a counter at zero is not shown, and all at zero says there is nothing to resolve", async () => {
  await show(summary({ toDispatch: 1 }, { orders: 0, owed: [money(0)] }));
  expect(linkTexts()).toEqual([["1 pedido por despachar", links.toDispatch]]);
  expect(text()).not.toContain("atrasado");
  await show(summary({}, { orders: 0, owed: [money(0)] }));
  expect(linkTexts()).toEqual([]);
  expect(text()).toContain("No tienes nada por resolver hoy.");
});

test("one payment, one order and one variant read in singular, in Spanish and Portuguese", async () => {
  const one = summary({ paymentsToReview: 1, toDispatch: 1, overdue: 1, soldOut: 1, lowStock: 1 }, { orders: 1, owed: [money(5)] });
  await show(one);
  for (const expected of ["1 pago por revisar", "1 pedido por despachar", "1 atrasado", "1 variante agotada", "1 variante con stock bajo", "En toda la tienda · 1 pedido"]) expect(text()).toContain(expected);
  act(() => root.unmount()); root = createRoot(container);
  await show(one, "pt");
  for (const expected of ["1 pagamento para revisar", "1 pedido para despachar", "1 atrasado", "1 variante esgotada", "1 variante com estoque baixo", "Em toda a loja · 1 pedido"]) expect(text()).toContain(expected);
});

test("the receivable shows its orders and links to Ventas, and at zero shows neither", async () => {
  await show(summary());
  expect(linkTexts()).toEqual([[expect.stringMatching(/^Por cobrar S\/\s?1,240\.00 En toda la tienda · 12 pedidos$/), links.receivable]]);
  expect(text()).toMatch(/Ayer: S\/\s?410\.00/);
  await show(summary({}, { orders: 0, owed: [money(0)] }));
  expect(linkTexts()).toEqual([]);
  expect(text()).toMatch(/Por cobrar S\/\s?0\.00 En toda la tienda/);
  expect(text()).not.toContain("En toda la tienda ·");
});

test("first steps mark as done the product and the published catalog and keep their links", async () => {
  await show({ kind: "first_steps", hasProducts: true, catalogPublished: true, links: { newProduct: "/new-product", publishCatalog: "/appearance#catalog-publication", newSale: "/new-sale" } });
  expect(linkTexts()).toEqual([["Crea un producto Listo", "/new-product"], ["Publica tu catálogo Listo", "/appearance#catalog-publication"], ["Registra una venta", "/new-sale"]]);
});

test("a failed read shows the message with Reintentar, which reads again", async () => {
  let loads = 0;
  await show({ kind: "unavailable" }, "es", () => { loads += 1; });
  expect(text()).toContain("No pudimos cargar el resumen de tu negocio.");
  expect(text()).not.toMatch(/S\/|Primeros pasos/);
  const before = loads;
  await act(async () => { container.querySelector("button")!.click(); });
  expect(loads).toBe(before + 1);
});
