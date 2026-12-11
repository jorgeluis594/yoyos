// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createRoutesStub, data } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import Catalog, { ErrorBoundary } from "@core/app/routes/catalog";
import CatalogProductPage, { ErrorBoundary as ProductErrorBoundary } from "@core/app/routes/catalog-product";
import type { HomeLayoutProps, ProductLayoutProps } from "@core/app/storefront/layouts";

// The registry is replaced by stub layouts that record what they receive, so the routes are tested apart from the real themes.
const registry = vi.hoisted(() => ({ home: vi.fn(), product: vi.fn(), asked: vi.fn() }));
vi.mock("@core/app/storefront/layouts", () => {
  const layouts = {
    home: (props: HomeLayoutProps) => { registry.home(props); return <p data-stub="home">home</p>; },
    product: (props: ProductLayoutProps) => { registry.product(props); return <p data-stub="product">product</p>; },
  };
  return { storefrontLayouts: new Proxy({}, { get: (_target, theme) => { registry.asked(theme); return layouts; } }) };
});
vi.mock("@core/src/shared/infrastructure/logger", async (importOriginal) => ({
  ...await importOriginal<typeof import("@core/src/shared/infrastructure/logger")>(), bindRequestOperation: vi.fn(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const companyId = "00000000-0000-4000-8000-000000000001";
const pen = (amount: number) => ({ amount, currency: "PEN" });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "pt", fallbackLng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { vi.clearAllMocks(); act(() => root?.unmount()); root = undefined; container.remove(); localStorage.clear(); });

async function mount(path: string, routes: Parameters<typeof createRoutesStub>[0]) {
  const Stub = createRoutesStub(routes);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={[path]} /></I18nextProvider>));
}
const shows = (text: string) => vi.waitFor(() => expect(container.textContent).toContain(text));

const product = { id: "p1", name: "Polo básico", description: null, photoUrls: [], valuePhotos: [], price: { kind: "single", amount: pen(45) }, soldOut: false, attributes: [], categories: [],
  variants: [{ id: "v1", attributes: {}, price: pen(45), maxQuantity: 3 }] };

test("the catalog route renders the home layout the registry returns for the store theme, with the standard home data", async () => {
  const items = [{ id: "a", name: "Polo", imageUrl: null, price: { kind: "single", amount: pen(45) }, soldOut: false }];
  const appearance = { logoUrl: null, theme: "noche" };
  await mount("/", [{ path: "/", Component: Catalog, ErrorBoundary,
    loader: () => ({ storeName: "Moda Lucía", companyId, appearance, items, hasMore: false, q: "", page: 1, categories: [], total: 0, active: null, categoryId: null }) }]);
  await shows("home");
  expect(registry.asked).toHaveBeenCalledWith("noche");
  const props = registry.home.mock.lastCall![0] as HomeLayoutProps;
  expect(props.data.store).toEqual({ name: "Moda Lucía", appearance });
  expect(props.data.catalog).toMatchObject({ items, hasMore: false, page: 1, q: "", categoryId: null });
  expect(props.view).toMatchObject({ kind: "live", companyId });
});

test("the product route renders the product layout the registry returns for the store theme, with the standard product data", async () => {
  await mount("/productos/p1", [{ path: "/productos/:productId", Component: CatalogProductPage, ErrorBoundary: ProductErrorBoundary,
    loader: () => ({ kind: "found", storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "noche" }, product }) }]);
  await shows("product");
  expect(registry.asked).toHaveBeenCalledWith("noche");
  const props = registry.product.mock.lastCall![0] as ProductLayoutProps;
  expect(props.data.product).toEqual(product);
  expect(props.data.store.name).toBe("Moda Lucía");
  expect(props.companyId).toBe(companyId);
  expect(props.purchase.variant?.id).toBe("v1");
});

test("the unavailable product page renders the common block in the store theme without asking the registry", async () => {
  await mount("/productos/p1", [{ path: "/productos/:productId", Component: CatalogProductPage, ErrorBoundary: ProductErrorBoundary,
    loader: () => ({ kind: "unavailable", storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "noche" } }) }]);
  await shows("Este producto ya no está disponible");
  expect(container.querySelector('[data-store-theme-id="noche"]')).not.toBeNull();
  expect(registry.asked).not.toHaveBeenCalled();
});

test("the catalog routes keep «Catálogo no disponible» for a 404 and the load error otherwise, without the store theme", async () => {
  const fail = (status: number) => () => { throw data(null, { status }); };
  const cases = [
    ["/", Catalog, ErrorBoundary], ["/productos/p1", CatalogProductPage, ProductErrorBoundary],
  ] as const;
  for (const [path, Component, Boundary] of cases) {
    for (const [status, text] of [[404, "Catálogo no disponible"], [503, "No pudimos cargar el catálogo. Revisa tu conexión"]] as const) {
      await mount(path, [{ path: path === "/" ? "/" : "/productos/:productId", Component, ErrorBoundary: Boundary, loader: fail(status) }]);
      await shows(text);
      expect(container.querySelector("[data-store-theme-id]")).toBeNull();
      act(() => root!.unmount());
      container.remove();
    }
  }
  expect(registry.asked).not.toHaveBeenCalled();
});
