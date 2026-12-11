// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createRoutesStub, data, RouterContextProvider, useNavigate, type LoaderFunctionArgs } from "react-router";
import { storefrontContext } from "@core/app/storefront-context";
import { ok } from "@shared/functional";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import Catalog, { ErrorBoundary } from "@core/app/routes/catalog";
import CatalogProductPage, { ErrorBoundary as ProductErrorBoundary, loader as productLoader } from "@core/app/routes/catalog-product";

vi.mock("@core/src/shared/infrastructure/logger", async (importOriginal) => ({
  ...await importOriginal<typeof import("@core/src/shared/infrastructure/logger")>(), bindRequestOperation: vi.fn(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const companyId = "00000000-0000-4000-8000-000000000001";
const pen = (amount: number) => ({ amount, currency: "PEN" });
const card = (name: string, extra: object = {}) => ({ id: crypto.randomUUID(), name, imageUrl: null, price: { kind: "single", amount: pen(45) }, soldOut: false, ...extra });
// The request language is pt-BR: the catalog texts must stay Spanish.
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "pt", fallbackLng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { vi.restoreAllMocks(); act(() => root?.unmount()); root = undefined; container.remove(); localStorage.clear(); });

async function mount(path: string, routes: Parameters<typeof createRoutesStub>[0], history: string[] = [path]) {
  const Stub = createRoutesStub(routes);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={history} initialIndex={history.length - 1} /></I18nextProvider>));
}
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === name || element.getAttribute("aria-label") === name)!;
const shows = (text: string) => vi.waitFor(() => expect(container.textContent).toContain(text));

test("catalog page shows cards with initial, «Desde» and «Agotado», and an empty search offers «Borrar búsqueda» back to the empty store", async () => {
  const page = (q: string, items: object[] = [], hasMore = false) => ({ storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "classic" }, items, hasMore, q, page: 1, categories: [], total: 0, active: null, categoryId: null });
  const loader = vi.fn(({ request }: { request: Request }) => page(new URL(request.url).searchParams.get("q") ?? ""));
  loader.mockReturnValueOnce(page("", [
    card("polo básico", { price: { kind: "from", amount: pen(45) } }), card("Casaca negra", { soldOut: true })], true));
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader, ErrorBoundary }]);
  await shows("Moda Lucía");
  const cards = [...container.querySelectorAll("li")];
  expect(cards[0].textContent?.replace(/\s/g, " ")).toBe("Ppolo básicoDesde S/ 45.00");
  expect(cards[1].textContent).toContain("Agotado");
  expect(container.querySelector("img")).toBeNull();
  // The first page offers only the next one; «Anterior» stays in place, disabled.
  const steps = [...container.querySelectorAll('nav[aria-label="Páginas del catálogo"] [data-store-part="catalog-more"]')];
  expect(steps.map((step) => [step.textContent, step.getAttribute("href")])).toEqual([["Anterior", null], ["Siguiente", "/productos?page=2"]]);
  expect(container.querySelector('[data-store-part="catalog-page"]')?.textContent).toBe("Página 1");

  act(() => root!.unmount());
  container.remove();
  await mount("/productos?q=polo+rojo", [{ path: "/productos", Component: Catalog, loader, ErrorBoundary }]);
  await shows('No encontramos productos con "polo rojo"');
  await act(async () => button("Borrar búsqueda").click());
  await shows("Esta tienda todavía no tiene productos publicados");
  expect((container.querySelector("input[type=search]") as HTMLInputElement).value).toBe("");
});

test("an unavailable catalog and a failed load show their own messages, never an empty catalog", async () => {
  const fail = (status: number) => () => { throw data(null, { status }); };
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: fail(404), ErrorBoundary }]);
  await shows("Catálogo no disponible");
  act(() => root!.unmount());
  container.remove();
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: fail(503), ErrorBoundary }]);
  await shows("No pudimos cargar el catálogo. Revisa tu conexión");
  expect(container.querySelector("a")?.textContent).toBe("Reintentar");
  expect(container.textContent).not.toContain("todavía no tiene productos");
});

test("a sold-out variant is not selectable and the quantity stops at the available stock", async () => {
  const variant = (talla: string, amount: number, maxQuantity: number) => ({ id: crypto.randomUUID(), attributes: { Talla: talla, Color: "Negro" }, price: pen(amount), maxQuantity });
  const product = { id: crypto.randomUUID(), name: "Polo básico", description: null, photoUrls: [], valuePhotos: [], price: { kind: "from", amount: pen(45) }, soldOut: false,
    attributes: [{ name: "Color", values: ["Negro"] }, { name: "Talla", values: ["M", "L"] }], categories: [], variants: [variant("M", 45, 3), variant("L", 49, 0)] };
  await mount(`/productos/${product.id}`, [{ path: "/productos/:productId", Component: CatalogProductPage,
    loader: () => ({ kind: "found", storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "classic" }, product }) }]);
  await shows("Polo básico");
  expect(button("L · Agotado").disabled).toBe(true);
  await act(async () => button("Negro").click());
  await act(async () => button("M").click());
  for (let index = 0; index < 4; index++) await act(async () => { if (!button("Agregar uno").disabled) button("Agregar uno").click(); });
  expect(container.querySelector("output")!.textContent).toBe("3");
  expect(button("Agregar uno").disabled).toBe(true);
});

test("the catalog product page shows the primary of a product with three photos", async () => {
  const photoUrls = ["https://img.test/primary.jpg", "https://img.test/second.jpg", "https://img.test/third.jpg"];
  const product = { id: crypto.randomUUID(), name: "Polo básico", description: null, photoUrls, valuePhotos: [], price: { kind: "single", amount: pen(45) }, soldOut: false,
    attributes: [], categories: [], variants: [{ id: crypto.randomUUID(), attributes: {}, price: pen(45), maxQuantity: 3 }] };
  await mount(`/productos/${product.id}`, [{ path: "/productos/:productId", Component: CatalogProductPage,
    loader: () => ({ kind: "found", storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "classic" }, product }) }]);
  await shows("Polo básico");
  const photo = container.querySelector<HTMLImageElement>('[data-store-part="catalog-product-photo"] img, img[data-store-part="catalog-product-photo"]');
  expect(photo?.getAttribute("src")).toBe(photoUrls[0]);
  // The page track holds every photo; the primary is the one shown large.
  expect([...container.querySelectorAll('[data-store-part="catalog-gallery-track"] img')].map((img) => img.getAttribute("src"))).toEqual(photoUrls);
  expect(container.querySelector('[data-store-part="catalog-gallery-large"] button:not([tabindex="-1"]) img')?.getAttribute("src")).toBe(photoUrls[0]);
});

test("a product without photos keeps the neutral block with the initial in the product page", async () => {
  const product = { id: crypto.randomUUID(), name: "Polo básico", description: null, photoUrls: [], valuePhotos: [], price: { kind: "single", amount: pen(45) }, soldOut: false,
    attributes: [], categories: [], variants: [{ id: crypto.randomUUID(), attributes: {}, price: pen(45), maxQuantity: 3 }] };
  await mount(`/productos/${product.id}`, [{ path: "/productos/:productId", Component: CatalogProductPage,
    loader: () => ({ kind: "found", storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "classic" }, product }) }]);
  await shows("Polo básico");
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector('[data-store-part="catalog-product-photo"]')?.textContent).toBe("P");
});

test("the product page shows Este producto ya no está disponible inside the store theme with the store name, status 404 and the request outcome unavailable", async () => {
  vi.spyOn(catalogBrowse, "storeAppearance").mockResolvedValue({ kind: "custom", appearance: { logoUrl: null, theme: "noche" } });
  vi.spyOn(catalogBrowse, "getProduct").mockResolvedValue(ok({ kind: "unavailable", storeName: "Moda Lucía" }));
  const productId = crypto.randomUUID();
  const context = new RouterContextProvider();
  context.set(storefrontContext, { kind: "published", companyId: companyId as never, subdomain: "fantasio" as never, store: { name: "Moda Lucía", currency: "PEN" } });
  const loaded = await productLoader({ params: { productId }, context, request: new Request(`http://fantasio.localhost:3000/productos/${productId}`) } as unknown as LoaderFunctionArgs);
  expect(loaded).toMatchObject({ init: { status: 404 } });
  expect(bindRequestOperation).toHaveBeenCalledWith({ outcome: "unavailable" });
  await mount(`/productos/${productId}`, [{ path: "/productos/:productId", Component: CatalogProductPage, ErrorBoundary: ProductErrorBoundary, loader: () => loaded }]);
  await shows("Este producto ya no está disponible");
  expect(container.querySelector('[data-store-theme-id="noche"]')).not.toBeNull();
  expect(container.querySelector('[data-store-part="header"]')?.textContent).toContain("Moda Lucía");
  expect(container.querySelector('[data-store-part="header"] a')?.getAttribute("href")).toBe("/");
  expect(container.querySelector("main a")?.textContent).toBe("Volver al catálogo");
});

test("Catálogo no disponible and the catalog load error render without a theme scope", async () => {
  const fail = (status: number) => () => { throw data(null, { status }); };
  for (const [status, text] of [[404, "Catálogo no disponible"], [503, "No pudimos cargar el catálogo. Revisa tu conexión"]] as const) {
    await mount(`/productos/${crypto.randomUUID()}`, [{ path: "/productos/:productId", Component: CatalogProductPage, ErrorBoundary: ProductErrorBoundary, loader: fail(status) }]);
    await shows(text);
    expect(container.querySelector("[data-store-theme]")).toBeNull();
    expect(container.querySelector("style")).toBeNull();
    act(() => root!.unmount());
    container.remove();
  }
});

const polosCategory = { id: "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11", name: "Polos", count: 4 };
const categoryPage = (extra: object = {}) => ({ storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "classic" }, items: [card("Polo básico")], hasMore: false, q: "", page: 1,
  categories: [polosCategory, { id: "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a12", name: "Casacas", count: 2 }], total: 5, active: null, categoryId: null, ...extra });

test("catalog category texts render in Spanish when the request language is pt-BR", async () => {
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage(), ErrorBoundary }]);
  await shows("Polo básico");
  const row = container.querySelector('nav[aria-label="Categorías"]')!;
  expect(row.textContent).toContain("Todos");
  expect(i18n.language).toBe("pt");
  expect(row.querySelector('a[aria-label="Polos, 4 productos"]')?.getAttribute("href")).toBe(`/productos?categoria=${polosCategory.id}`);
});

test("the category chips keep a 6 px radius whatever the theme sets for controls", async () => {
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage(), ErrorBoundary }]);
  await shows("Polo básico");
  const chips = [...container.querySelectorAll('[data-store-part="catalog-chip"]')];
  expect(chips.length).toBeGreaterThan(1);
  for (const chip of chips) {
    expect(chip.className).toContain("rounded-[6px]");
    expect(chip.className).not.toContain("--radius-control");
  }
});

test("the «Todos» chip's accessible name includes its count", async () => {
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage(), ErrorBoundary }]);
  await shows("Polo básico");
  const all = container.querySelector('a[aria-label="Todos, 5 productos"]')!;
  expect(all.getAttribute("aria-current")).toBe("true");
  expect(container.querySelector(`a[aria-label="Polos, 4 productos"]`)?.getAttribute("aria-current")).toBe("false");
});

test("a store without categories renders no row", async () => {
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage({ categories: [], total: 0 }), ErrorBoundary }]);
  await shows("Polo básico");
  expect(container.querySelector('[data-store-part="catalog-categories"]')).toBeNull();
});

test("an existing category without offered products shows its empty text and a way back to every product", async () => {
  await mount(`/productos?categoria=${polosCategory.id}`, [{ path: "/productos", Component: Catalog, loader: () => categoryPage({ items: [], active: { ...polosCategory, count: 0 }, categoryId: polosCategory.id }), ErrorBoundary }]);
  await shows("Todavía no hay productos en Polos.");
  expect([...container.querySelectorAll("a")].find((link) => link.textContent === "Ver todos los productos")?.getAttribute("href")).toBe("/productos");
});

test("the panel behind «Ver todas» lists every category and filters by search", async () => {
  const many = Array.from({ length: 14 }, (_, index) => ({ id: `6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9b${String(index).padStart(2, "0")}`, name: index === 13 ? "Ñandú" : `Categoría ${index}`, count: 20 - index }));
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage({ categories: many, total: 48 }), ErrorBoundary }]);
  await shows("Polo básico");
  expect(container.querySelectorAll('nav[aria-label="Categorías"] ul > li')).toHaveLength(1 + 5 + 1);
  await act(async () => (container.querySelector('button[aria-label="Ver todas las categorías, 14"]') as HTMLButtonElement).click());
  const panel = container.querySelector('[role="dialog"]')!;
  // Only categories, as in the mockup: no «Todos» row, the row has «Todos» already.
  expect(panel.querySelectorAll("li")).toHaveLength(14);
  expect(panel.querySelector('a[aria-label^="Todos"]')).toBeNull();
  expect(panel.querySelector('svg.lucide-search')).not.toBeNull();
  const search = panel.querySelector("input[type=search]") as HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "nandu"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([...panel.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Ñandú7"]);
});

const polosId = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9b01";
const liquidacionId = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9b02";
const productPage = (categories: readonly { id: string; name: string }[]) => {
  const product = { id: crypto.randomUUID(), name: "Polo básico", description: null, photoUrls: [], valuePhotos: [], price: { kind: "single", amount: pen(45) }, soldOut: false, attributes: [],
    variants: [{ id: crypto.randomUUID(), attributes: {}, price: pen(45), maxQuantity: 3 }], categories };
  return { product, routes: [{ path: "/productos/:productId", Component: CatalogProductPage,
    loader: () => ({ kind: "found", storeName: "Moda Lucía", companyId, appearance: { logoUrl: null, theme: "classic" }, product }) }] satisfies Parameters<typeof createRoutesStub>[0] };
};
const categoriesLine = () => container.querySelector('[data-store-part="catalog-product-categories"]');

test("the product page lists «Polos · Liquidación» under the name and above the price", async () => {
  const { product, routes } = productPage([{ id: polosId, name: "Polos" }, { id: liquidacionId, name: "Liquidación" }]);
  await mount(`/productos/${product.id}`, routes);
  await shows("Polo básico");
  const line = categoriesLine()!;
  expect(line.textContent?.replace(/\s/g, " ")).toBe("Polos · Liquidación");
  const title = container.querySelector("h1")!;
  const price = line.nextElementSibling!;
  expect(price.textContent).toContain("45");
  expect(title.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(line.compareDocumentPosition(price) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(container.querySelector('nav[aria-label="Ruta del producto"]')).toBeNull();
  expect(container.textContent).not.toContain("Catálogo ›");
});

test("one category shows alone and no category renders no line", async () => {
  const one = productPage([{ id: polosId, name: "Polos" }]);
  await mount(`/productos/${one.product.id}`, one.routes);
  await shows("Polo básico");
  expect(categoriesLine()!.textContent?.replace(/\s/g, "")).toBe("Polos");
  expect(categoriesLine()!.textContent).not.toContain("·");
  act(() => root!.unmount());
  container.remove();
  const none = productPage([]);
  await mount(`/productos/${none.product.id}`, none.routes);
  await shows("Polo básico");
  expect(categoriesLine()).toBeNull();
});

test("each category links to the index filtered by it without search or page", async () => {
  const { product, routes } = productPage([{ id: polosId, name: "Polos" }, { id: liquidacionId, name: "Liquidación" }]);
  await mount(`/productos/${product.id}?q=polo&page=2`, routes);
  await shows("Polo básico");
  const links = [...categoriesLine()!.querySelectorAll("a")];
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Polos", `/productos?categoria=${polosId}`], ["Liquidación", `/productos?categoria=${liquidacionId}`]]);
});

test("the middle dots are hidden from screen readers", async () => {
  const { product, routes } = productPage([{ id: polosId, name: "Polos" }, { id: liquidacionId, name: "Liquidación" }]);
  await mount(`/productos/${product.id}`, routes);
  await shows("Polo básico");
  const dots = [...categoriesLine()!.querySelectorAll("[aria-hidden=true]")];
  expect(dots.map((dot) => dot.textContent?.replace(/\s/g, ""))).toEqual(["·"]);
});

test("a wrapped categories line never starts with a middle dot", async () => {
  // The dot sits in the same non-wrapping group as the name before it, so a break can only fall after the dot.
  const { product, routes } = productPage([{ id: polosId, name: "Polos" }, { id: liquidacionId, name: "Liquidación" }]);
  await mount(`/productos/${product.id}`, routes);
  await shows("Polo básico");
  const first = categoriesLine()!.querySelector("a")!;
  expect(first.parentElement?.className).toContain("whitespace-nowrap");
  expect(first.parentElement?.textContent).toContain("·");
  expect(first.parentElement?.nextSibling?.textContent).toBe(" ");
});

test("«Volver al catálogo» goes back when the buyer came from the index and links to / otherwise", async () => {
  const { product, routes } = productPage([]);
  await mount(`/productos/${product.id}`, routes);
  await shows("Polo básico");
  const link = [...container.querySelectorAll("a")].find((element) => element.textContent === "Volver al catálogo")!;
  expect(link.getAttribute("href")).toBe("/");
  act(() => root!.unmount());
  container.remove();
  const loader = vi.fn(({ request }: { request: Request }) => categoryPage({ page: Number(new URL(request.url).searchParams.get("page") ?? 1) }));
  function ToProduct() {
    const navigate = useNavigate();
    return <button type="button" onClick={() => navigate(`/productos/${product.id}`, { state: { fromCatalog: true } })}>abrir</button>;
  }
  await mount("/productos?page=2", [{ path: "/productos", Component: ToProduct, loader }, routes[0]]);
  await act(async () => button("abrir").click());
  await shows("Polo básico");
  expect([...container.querySelectorAll("a")].some((element) => element.textContent === "Volver al catálogo")).toBe(false);
  await act(async () => button("Volver al catálogo").click());
  await vi.waitFor(() => expect(button("abrir")).toBeTruthy());
});

test("going back after searching inside a category shows the address's products and an empty search field", async () => {
  const loader = vi.fn(({ request }: { request: Request }) => {
    const params = new URL(request.url).searchParams;
    return categoryPage({ q: params.get("q") ?? "", categoryId: params.get("categoria"), active: params.get("categoria") ? polosCategory : null });
  });
  function WithBack() {
    const navigate = useNavigate();
    return <><Catalog /><button type="button" onClick={() => navigate(-1)}>atrás</button></>;
  }
  // The address before the category is a history entry of the same mounted route.
  await mount(`/productos?categoria=${polosCategory.id}`, [{ path: "/productos", Component: WithBack, loader, ErrorBoundary }], ["/productos", `/productos?categoria=${polosCategory.id}`]);
  await shows("Polo básico");
  const search = container.querySelector("input[type=search]") as HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "polo"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(new URL(loader.mock.lastCall![0].request.url).searchParams.get("q")).toBe("polo"), { timeout: 2000 });
  await act(async () => button("atrás").click());
  await vi.waitFor(() => expect(search.value).toBe(""));
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(search.value).toBe("");
  expect(new URL(loader.mock.lastCall![0].request.url).searchParams.get("q")).toBeNull();
});

test("a cut chip carries its full name in a native tooltip", async () => {
  const long = "Camisetas de manga larga para niños";
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage({ categories: [{ id: "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a13", name: long, count: 3 }, polosCategory] }), ErrorBoundary }]);
  await shows("Polo básico");
  expect(container.querySelector(`a[aria-label="${long}, 3 productos"]`)?.getAttribute("title")).toBe(long);
  expect(container.querySelector('a[aria-label="Polos, 4 productos"]')?.hasAttribute("title")).toBe(false);
});

const fourteen = () => Array.from({ length: 14 }, (_, index) => ({ id: `6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9b${String(index).padStart(2, "0")}`, name: `Categoría ${index}`, count: 20 - index }));

test("closing the «Ver todas» panel returns focus to «Ver todas»", async () => {
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage({ categories: fourteen(), total: 48 }), ErrorBoundary }]);
  await shows("Polo básico");
  const opener = () => container.querySelector('button[aria-label="Ver todas las categorías, 14"]') as HTMLButtonElement;
  await act(async () => opener().click());
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await vi.waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(opener()));
  await act(async () => opener().click());
  await act(async () => (container.querySelector('[role="dialog"] button[aria-label="Cerrar"]') as HTMLButtonElement).click());
  await vi.waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(opener()));
});

test("the active panel row puts its check before the name", async () => {
  const categories = fourteen();
  await mount("/productos", [{ path: "/productos", Component: Catalog, loader: () => categoryPage({ categories, total: 48, categoryId: categories[3]!.id, active: categories[3] }), ErrorBoundary }]);
  await shows("Polo básico");
  await act(async () => (container.querySelector('button[aria-label="Ver todas las categorías, 14"]') as HTMLButtonElement).click());
  const row = container.querySelector('[role="dialog"] a[aria-current="true"]')!;
  expect(row.querySelector("svg")).not.toBeNull();
  expect(row.firstElementChild?.firstElementChild?.tagName.toLowerCase()).toBe("svg");
  expect(row.textContent).toBe("Categoría 317");
});
