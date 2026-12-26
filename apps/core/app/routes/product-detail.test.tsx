// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import ProductDetail from "@core/app/routes/product-detail";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (hidden: boolean): ProductDetailResponse["product"] => ({
  id: id(50), name: "Casaca jean", description: null, hidden, photos: [], currency: "PEN", qrCode: id(51), createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1,
  options: [], variants: [{ id: id(60), combination: [], sku: null, salePrice: { amount: 10, currency: "PEN" }, purchasePrice: null, volumePrices: [], qrCode: id(70), status: "active", stock: 0, hasOrders: false }],
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function open(loaded: { hidden: boolean; saved: boolean; catalogEmptied: boolean; created?: boolean }, action?: (request: Request) => Promise<null>) {
  const data = { canManage: true, product: product(loaded.hidden), catalog: "/es-PE/products", saved: loaded.saved, created: loaded.created ?? false, catalogEmptied: loaded.catalogEmptied, categories: [] as { id: string; name: string }[] };
  const router = createMemoryRouter([{ path: "/es-PE/products/:productId", element: <ProductDetail />, loader: () => data, action: ({ request }) => action ? action(request) : null }], { initialEntries: [`/es-PE/products/${id(50)}`] });
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
  return router;
}
const status = () => document.querySelector('[data-slot="toast-message"]')?.textContent ?? "";
const hideSwitch = () => container.querySelector<HTMLButtonElement>('button[role="switch"]')!;

test("the saved message adds the last-visible notice after Producto guardado correctamente when the catalog was emptied", async () => {
  await open({ hidden: true, saved: true, catalogEmptied: true });
  expect(status()).toBe("Producto guardado correctamente. Tu catálogo publicado se quedó sin productos visibles. Tus clientes verán la tienda vacía.");
  expect(hideSwitch().getAttribute("aria-checked")).toBe("true");
});

const createAnother = () => [...document.querySelectorAll('[data-slot="toast"] a')].find((link) => link.textContent === "Crear otro producto");

test("after creating a product the saved message offers Crear otro producto, and a plain save does not", async () => {
  await open({ hidden: false, saved: true, catalogEmptied: false, created: true });
  expect(createAnother()?.getAttribute("href")).toBe("/es-PE/products/new");
  act(() => root.unmount()); root = createRoot(container);
  await open({ hidden: false, saved: true, catalogEmptied: false });
  expect(status()).toBe("Producto guardado correctamente.");
  expect(createAnother()).toBeUndefined();
});

async function saveBody(toggle: boolean) {
  let body: unknown;
  await open({ hidden: false, saved: false, catalogEmptied: false }, async (request) => { body = await request.json(); return null; });
  if (toggle) act(() => hideSwitch().click());
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  await vi.waitFor(() => expect(body).toBeDefined());
  return body as Record<string, unknown>;
}

test("the save body sends hidden only when the switch differs from the stored value", async () => {
  expect(await saveBody(true)).toMatchObject({ hidden: true });
  act(() => root.unmount()); root = createRoot(container);
  expect(await saveBody(false)).not.toHaveProperty("hidden");
});

const polos = { id: id(300), name: "Polos" };

async function openWithCategories(stored: { id: string; name: string }[], bodies: unknown[]) {
  const data = { canManage: true, product: product(false), catalog: "/es-PE/products", saved: false, created: false, catalogEmptied: false, categories: stored };
  const router = createMemoryRouter([
    { path: "/es-PE/products/categories", loader: () => ({ categories: [{ ...polos, productCount: 1 }], failed: false }) },
    { path: "/es-PE/products/:productId", element: <ProductDetail />, loader: () => data,
      action: async ({ request }) => { const body = await request.json() as { categories?: { id?: string }[] }; bodies.push(body);
        if (body.categories) data.categories = body.categories.map((entry) => ({ ...polos, id: entry.id ?? "" })); return null; } },
  ], { initialEntries: [`/es-PE/products/${id(50)}`] });
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
}
const submit = async () => { await act(async () => { container.querySelector("form")!.requestSubmit(); }); };
const link = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Agregar categoría")!;

test("editing only the categories of an existing product shows «Polos» for a typed «polos» and saves nothing on a second click", async () => {
  const bodies: unknown[] = [];
  await openWithCategories([], bodies);
  await act(async () => { link().click(); });
  await vi.waitFor(() => expect(container.querySelector("input[role=combobox]")).not.toBeNull());
  const input = container.querySelector<HTMLInputElement>("input[role=combobox]")!;
  await vi.waitFor(() => expect(container.querySelector("[role=status]")?.textContent ?? "").not.toContain("Cargando"));
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "polos"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect([...container.querySelectorAll("[data-testid=category-chip]")].map((chip) => chip.textContent)).toEqual(["Polos"]);
  await submit();
  await vi.waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]).toMatchObject({ categories: [{ id: polos.id }] });
  await vi.waitFor(() => expect(container.querySelector("button[aria-label='Quitar Polos']")).not.toBeNull());
  await submit();
  await vi.waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[1]).not.toHaveProperty("categories");
});

test("a form loaded with «Polos» saves a description change without categories and removing the chip sends the empty list", async () => {
  const bodies: unknown[] = [];
  await openWithCategories([polos], bodies);
  await submit();
  await vi.waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]).not.toHaveProperty("categories");
  act(() => (container.querySelector("button[aria-label='Quitar Polos']") as HTMLButtonElement).click());
  await submit();
  await vi.waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[1]).toMatchObject({ categories: [] });
});

test("after a save that only changes categories the form remounts with the stored names and is no longer dirty", async () => {
  const bodies: unknown[] = [];
  await openWithCategories([], bodies);
  await act(async () => { link().click(); });
  await vi.waitFor(() => expect(container.querySelector("[role=option]")).not.toBeNull());
  const input = container.querySelector<HTMLInputElement>("input[role=combobox]")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "polos"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const prevented = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
  expect(prevented()).toBe(true);
  await submit();
  await vi.waitFor(() => expect(bodies).toHaveLength(1));
  await vi.waitFor(() => expect([...container.querySelectorAll("[data-testid=category-chip]")].map((chip) => chip.textContent)).toEqual(["Polos"]));
  expect(prevented()).toBe(false);
  expect(document.body.textContent).not.toContain("¿Descartar cambios?");
});

test("the product page of a person with no warehouse shows the notice and no stock figure", async () => {
  const data = { canManage: false, product: product(false), catalog: "/es-PE/products", saved: false, created: false, catalogEmptied: false, categories: [], warehouses: [], selected: null, noWarehouse: true };
  const router = createMemoryRouter([{ path: "/es-PE/products/:productId", element: <ProductDetail />, loader: () => data }], { initialEntries: [`/es-PE/products/${id(50)}`] });
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
  expect(container.textContent).toContain("No tienes un almacén asignado.");
  const terms = [...container.querySelectorAll("dt")].map((term) => term.textContent);
  expect(terms).toContain("SKU");
  expect(terms).not.toContain("Stock");
});
