// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { expect, test, vi } from "vitest";
import type { ProductDetailResponse } from "@shared/contracts/products";
import resources from "@core/app/locales";
import { renderWithQueries } from "@core/tests/render-with-queries";
import { ProductReadView } from "./product-read-view";
import { WarehouseStockProvider } from "./warehouse-stock";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const variant = { id: "00000000-0000-4000-8000-000000000002", combination: [], sku: "POLO-1", salePrice: money(35), purchasePrice: null,
  volumePrices: [{ minQuantity: 3, unitPrice: money(30) }], qrCode: "00000000-0000-4000-8000-000000000003", status: "active", stock: 4, hasOrders: false, photoId: null };
const product = { id: "00000000-0000-4000-8000-000000000001", name: "Polo", description: "Algodón peruano", hidden: true, photos: [], currency: "PEN", options: [], variants: [variant] } as unknown as ProductDetailResponse["product"];

test("the seller's product page is read-only and has no cost label", async () => {
  const print = vi.fn();
  window.print = print;
  const Stub = createRoutesStub([{ path: "/es-PE/products/:productId", Component: () => <ProductReadView product={product} categories={[{ id: "c", name: "Ropa" }]} catalog="/es-PE/products" /> }]);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/products/1"]} /></I18nextProvider>));
  const text = container.textContent!;
  for (const shown of ["Polo", "Algodón peruano", "Ropa", "Oculto", "POLO-1", "35.00", "Desde 3 unidades", "30.00", "Activada", "Ver movimientos"]) expect(text).toContain(shown);
  expect(text).not.toMatch(/compra|Guardar/i);
  expect(container.querySelectorAll("input, textarea, form")).toHaveLength(0);
  const button = [...container.querySelectorAll("button")].find((one) => one.textContent?.includes("Imprimir"))!;
  await act(async () => button.click());
  expect(print).toHaveBeenCalledOnce();
  act(() => root.unmount());
  container.remove();
});

test("a person with no warehouse sees the product without any stock", async () => {
  const Stub = createRoutesStub([{ path: "/es-PE/products/:productId", Component: () => <ProductReadView product={product} categories={[]} catalog="/es-PE/products" noStock /> }]);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/products/1"]} /></I18nextProvider>));
  expect(container.textContent).toContain("POLO-1");
  expect(container.textContent).not.toContain("Stock");
  act(() => root.unmount());
  container.remove();
});

test("a person who only reads chooses whose units the product shows", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const options = [{ id: "00000000-0000-4000-8000-000000000011", name: "Principal" }, { id: "00000000-0000-4000-8000-000000000012", name: "Surco" }];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ warehouses: options, variants: [{ variantId: variant.id, units: [{ warehouseId: options[0]!.id, quantity: 3 }, { warehouseId: options[1]!.id, quantity: 1 }] }] })));
  const Stub = createRoutesStub([{ path: "/es-PE/products/:productId", Component: () => <WarehouseStockProvider productId={product.id} revision="1">
    <ProductReadView product={product} categories={[]} catalog="/es-PE/products" warehouses={{ options, initial: null }} /></WarehouseStockProvider> }]);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await renderWithQueries(root, <I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/products/1"]} /></I18nextProvider>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain("Stock total4");
  await act(async () => container.querySelector<HTMLElement>("#product-warehouse")!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent!.startsWith("Surco"))!.click());
  expect(container.textContent).toContain("Stock en Surco1");
  expect(container.textContent).toContain("4 en todos los almacenes");
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
