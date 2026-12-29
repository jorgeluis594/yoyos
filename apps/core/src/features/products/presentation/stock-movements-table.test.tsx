// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { StockMovementListResponse } from "@shared/contracts/stock";
import { historyUrl, StockMovementsTable, type HistoryFilters } from "@core/src/features/products/presentation/stock-movements-table";
import { movementDate, signedQuantity } from "@core/src/features/products/presentation/stock-texts";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const base = "/es-PE/products/stock-movements";
const variant = { id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a11", productId: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a12", productName: "Polo básico", optionValues: ["M", "Azul"], status: "active", productHidden: false };
const item = (over: Partial<StockMovementListResponse["items"][number]> = {}): StockMovementListResponse["items"][number] => ({
  id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a21", createdAt: "2026-12-18T21:42:00.000Z", kind: "adjustment", saleOrigin: null, variant, quantity: 12, resultingStock: 20,
  note: "Llegó pedido del proveedor", actor: { kind: "user", name: "Rosa Quispe" }, order: null, ...over });
const list = (items: StockMovementListResponse["items"], over: Partial<StockMovementListResponse> = {}): StockMovementListResponse =>
  ({ items, page: 1, pageSize: 20, total: items.length, variant: null, ...over });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function open(data: StockMovementListResponse, filters: HistoryFilters, entry = base) {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
  const router = createMemoryRouter([{ path: base, element: <StockMovementsTable list={data} base={base} filters={filters} /> }, { path: `${base}/new`, element: <p>form</p> }], { initialEntries: [entry] });
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
  return router;
}
const text = () => document.body.textContent ?? "";
const link = (name: string) => [...document.querySelectorAll("a")].find((candidate) => candidate.textContent === name)!;

test("the history keeps filters in the address and Quitar filtros clears it", async () => {
  const router = await open(list([item({ kind: "sale", saleOrigin: "whatsapp", quantity: -2, resultingStock: 18, actor: { kind: "customer" }, note: null, order: { id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a31", number: 1001 } })]),
    { variantId: null, kind: "sale", page: 1 }, `${base}?kind=sale`);
  expect(document.querySelector("#stock-kind-filter")?.textContent).toContain("Ventas");
  expect(historyUrl(base, { variantId: null, kind: "sale", page: 1 })).toBe(`${base}?kind=sale`);
  await act(async () => { link("Quitar filtros").click(); });
  expect(router.state.location.pathname + router.state.location.search).toBe(base);
});

test("a row shows the date in Lima, the type with its origin, the signed quantity, the stock, the user and the order link", async () => {
  await open(list([item(), item({ id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a22", kind: "sale", saleOrigin: "whatsapp", quantity: -2, resultingStock: 18, actor: { kind: "customer" }, note: null,
    order: { id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a31", number: 1001 } }),
    item({ id: "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a23", kind: "sale", saleOrigin: "manual", quantity: -1, resultingStock: 17, actor: { kind: "user", name: "Rosa Quispe" }, note: null, order: null })]), { variantId: null, kind: null, page: 1 });
  const rows = [...document.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
  expect(rows[0]).toEqual(["18/12/2026 16:42", "Polo básico · M / Azul", "Ajuste", "+12", "20", "Llegó pedido del proveedor", "Rosa Quispe", ""]);
  expect(rows[1]).toEqual(["18/12/2026 16:42", "Polo básico · M / Azul", "Venta · WhatsApp", "−2", "18", "—", "Cliente", "Pedido #1001"]);
  expect(rows[2]![2]).toBe("Venta manual");
  expect(link("Pedido #1001").getAttribute("href")).toBe("/es-PE/orders/6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a31");
});

test("an empty history, an empty filter and an empty variant each say their own thing", async () => {
  await open(list([]), { variantId: null, kind: null, page: 1 });
  expect(text()).toContain("Todavía no hay movimientos de stock. Aparecen cuando vendes, cancelas una venta o ajustas el stock.");
  expect(link("Nuevo ajuste")).toBeDefined();
  act(() => root.unmount()); root = createRoot(container);
  await open(list([]), { variantId: null, kind: "sale", page: 1 });
  expect(text()).toContain("No hay movimientos con estos filtros.");
  act(() => root.unmount()); root = createRoot(container);
  await open(list([], { variant }), { variantId: variant.id, kind: null, page: 1 });
  expect(text()).toContain("Esta variante todavía no tiene movimientos.");
  expect(link("Nuevo ajuste").getAttribute("href")).toBe(`${base}/new?variantId=${variant.id}`);
  expect(document.querySelector("[data-testid=variant-filter]")?.textContent).toContain("Polo básico · M / Azul");
});

test("numbered pages keep the filters", async () => {
  await open(list([item()], { total: 45 }), { variantId: variant.id, kind: "adjustment", page: 1 });
  expect(link("2").getAttribute("href")).toBe(`${base}?variantId=${variant.id}&kind=adjustment&page=2`);
  expect(document.querySelector("nav[aria-label='Páginas de movimientos']")).not.toBeNull();
});

test("quantities carry their sign and dates use the business time zone", () => {
  expect([signedQuantity(12), signedQuantity(-2)]).toEqual(["+12", "−2"]);
  expect(movementDate("2026-12-19T03:30:00.000Z")).toBe("18/12/2026 22:30");
});

test("a movement of a deleted account says so", async () => {
  await open(list([item({ actor: { kind: "deleted_account" } })]), { variantId: null, kind: null, page: 1 });
  expect([...document.querySelectorAll("tbody td")].map((cell) => cell.textContent)).toContain("Cuenta eliminada");
});
