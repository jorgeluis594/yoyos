// @vitest-environment jsdom
// Frozen proof that the public catalog renders the same DOM in each of the five themes before and after the
// "one layout per theme" refactor. The captures in `__storefront-dom__/` were generated from the unmodified code;
// a mismatch is a refactor bug, never a capture to refresh (no `-u`). Everything the proof needs lives in this file.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createRoutesStub } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { storeThemeIds, type StoreThemeId } from "@shared/store-themes";
import resources from "@core/app/locales";
import Catalog from "@core/app/routes/catalog";
import CatalogProductPage from "@core/app/routes/catalog-product";
import StoreAppearancePreview from "@core/app/routes/store-appearance-preview";
import { writeCart } from "@core/app/lib/catalog-cart-storage";
import type { StorePreviewMessage } from "@core/app/components/store-preview/store-preview-schemas";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// ---------------------------------------------------------------------------------------------------------------
// i18n: the request language is Portuguese and escaping is off, as in `entry.client.tsx` and `middleware/i18next.ts`.
// ---------------------------------------------------------------------------------------------------------------
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "pt", fallbackLng: "es", resources, interpolation: { escapeValue: false } });

// ---------------------------------------------------------------------------------------------------------------
// Fixtures: fixed ids, no random values. Images only in the product gallery (and the editor's own sample cards).
// ---------------------------------------------------------------------------------------------------------------
const companyId = "00000000-0000-4000-8000-000000000001";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pen = (amount: number) => ({ amount, currency: "PEN" });
const storeName = "Moda Lucía";
const searchText = 'polo "rojo" ñandú';

const cards = [
  { id: uuid(101), name: 'Polo "clásico" ñandú', imageUrl: null, price: { kind: "from", amount: pen(45) }, soldOut: false },
  { id: uuid(102), name: "Casaca negra", imageUrl: null, price: { kind: "single", amount: pen(120) }, soldOut: true },
  { id: uuid(103), name: "Gorra bordada", imageUrl: null, price: { kind: "single", amount: pen(30) }, soldOut: false },
];
const polos = { id: uuid(201), name: 'Polos "básicos" ñandú', count: 4 };
const casacas = { id: uuid(202), name: "Casacas", count: 2 };
const categories = [polos, casacas];

type Appearance = Readonly<{ logoUrl: null; theme: StoreThemeId }>;
const appearanceOf = (theme: StoreThemeId): Appearance => ({ logoUrl: null, theme });

type HomeOverrides = Partial<Readonly<{ items: readonly object[]; hasMore: boolean; q: string; page: number; categories: readonly object[]; total: number; active: object | null; categoryId: string | null }>>;
const homePage = (theme: StoreThemeId, overrides: HomeOverrides = {}) => ({
  storeName, companyId, appearance: appearanceOf(theme), items: cards, hasMore: false, q: "", page: 1, categories, total: 6, active: null, categoryId: null, ...overrides,
});

const variantId = (color: number, size: number) => uuid(300 + color * 10 + size);
const sizes = ["M", "L", "XL"];
const colors = ["Negro", "Blanco"];
const fullProduct = {
  id: uuid(100), name: 'Polo "clásico" ñandú', description: "Algodón pima suave.\nLavar a mano.\n\nEnvíos a todo el Perú.",
  photoUrls: ["https://img.test/polo-1.jpg", "https://img.test/polo-2.jpg"], price: { kind: "from", amount: pen(45) }, soldOut: false,
  attributes: [{ name: "Color", values: colors }, { name: "Talla", values: sizes }],
  categories: [{ id: polos.id, name: polos.name }, { id: casacas.id, name: casacas.name }],
  // XL is sold out in both colors: its option shows «· Agotado».
  variants: colors.flatMap((color, c) => sizes.map((size, s) => ({
    id: variantId(c, s), attributes: { Color: color, Talla: size }, price: pen(45 + s * 4), maxQuantity: size === "XL" ? 0 : 3 })),
  ),
};
const soldOutProduct = {
  id: uuid(110), name: "Casaca negra", description: null, photoUrls: [], price: { kind: "single", amount: pen(120) }, soldOut: true,
  attributes: [], categories: [], variants: [{ id: uuid(311), attributes: {}, price: pen(120), maxQuantity: 0 }],
};
const productPath = (id: string) => `/productos/${id}`;
const foundPage = (theme: StoreThemeId, product: object) => ({ kind: "found", storeName, companyId, appearance: appearanceOf(theme), product });

const cartLine = (id: string, quantity: number) => ({ variantId: id, productId: fullProduct.id, quantity, price: pen(45), productName: fullProduct.name, attributes: {}, imageUrl: null, volumePrices: [] });
const seedCart = (lines: readonly object[]) => writeCart(companyId, { orderId: uuid(900), lines } as Parameters<typeof writeCart>[1]);

// ---------------------------------------------------------------------------------------------------------------
// Formatter: one element per line (tag, attributes in source order, trimmed text), React `useId` tokens renumbered.
// ---------------------------------------------------------------------------------------------------------------
const voidTags = new Set(["img", "input", "br", "hr", "link", "meta", "source"]);
const attributeValue = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const textValue = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\u00a0/g, "&nbsp;");
const trimAscii = (value: string) => value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

function formatNode(node: Node, depth: number, lines: string[]) {
  const indent = "  ".repeat(depth);
  if (node.nodeType === Node.TEXT_NODE) {
    const text = trimAscii(node.textContent ?? "");
    if (text) lines.push(`${indent}${textValue(text).replace(/\n/g, "\\n")}`);
    return;
  }
  if (!(node instanceof Element)) return;
  const tag = node.localName;
  const attributes = [...node.attributes].map((attribute) => ` ${attribute.name}="${attributeValue(attribute.value)}"`).join("");
  if (voidTags.has(tag)) { lines.push(`${indent}<${tag}${attributes} />`); return; }
  lines.push(`${indent}<${tag}${attributes}>`);
  // Inline style text is kept verbatim, line by line.
  if (tag === "style") for (const line of (node.textContent ?? "").split("\n")) lines.push(`${indent}  ${line.trimEnd()}`);
  else for (const child of node.childNodes) formatNode(child, depth + 1, lines);
  lines.push(`${indent}</${tag}>`);
}

/** `useId` is a global counter under `createRoot`: the raw value depends on mount order. Renumber by first appearance, wherever the token occurs. */
function renumberIds(html: string) {
  const seen = new Map<string, string>();
  return html.replace(/_r_[0-9a-z]+_/g, (token) => {
    if (!seen.has(token)) seen.set(token, `id-${seen.size + 1}`);
    return seen.get(token)!;
  });
}

function formatted() {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.normalize();
  const lines: string[] = [];
  for (const child of copy.childNodes) formatNode(child, 0, lines);
  return `${renumberIds(lines.join("\n"))}\n`;
}
const capture = (theme: StoreThemeId, scenario: string) => expect(formatted()).toMatchFileSnapshot(`./__storefront-dom__/${theme}/${scenario}.html`);

// ---------------------------------------------------------------------------------------------------------------
// Mounting and isolation.
// ---------------------------------------------------------------------------------------------------------------
type Routes = Parameters<typeof createRoutesStub>[0];
type Entry = string | { pathname: string; state: unknown };
let root: Root | undefined;
let container: HTMLDivElement;
const held: Array<() => void> = [];

/** A loader result the test resolves by itself at teardown, so a pending navigation stays visible and nothing is left behind. */
function hold<T>(value: T): Promise<T> {
  return new Promise((resolve) => { held.push(() => resolve(value)); });
}
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(() => { localStorage.clear(); });
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => { for (const release of held.splice(0)) release(); });
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  localStorage.clear();
});

async function mount(routes: Routes, entry: Entry) {
  const Stub = createRoutesStub(routes);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={[entry]} /></I18nextProvider>));
  await vi.waitFor(() => expect(container.querySelector("[data-store-theme-id]")).not.toBeNull());
  await settle();
}

const homeRoute = (loader: () => unknown): Routes => [{ path: "/", Component: Catalog, loader }];
const productRoute = (loader: () => unknown): Routes => [{ path: "/productos/:productId", Component: CatalogProductPage, loader }];
const mountHome = (theme: StoreThemeId, overrides: HomeOverrides = {}, entry = "/") => mount(homeRoute(() => homePage(theme, overrides)), entry);
const mountProduct = (theme: StoreThemeId, product: object = fullProduct, entry: Entry = productPath(fullProduct.id)) =>
  mount(productRoute(() => foundPage(theme, product)), entry);

const button = (name: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === name || element.getAttribute("aria-label") === name)!;
const click = (element: Element) => act(async () => { (element as HTMLElement).click(); });
const pickVariant = async (color: string, size: string) => { await click(button(color)); await click(button(size)); };

const withProducts = { page: 2, hasMore: true, categoryId: polos.id, active: polos };
const categoryEntry = `/?categoria=${polos.id}`;
const searchEntry = `/?q=${encodeURIComponent(searchText)}`;

// ---------------------------------------------------------------------------------------------------------------
// Home (8 scenarios)
// ---------------------------------------------------------------------------------------------------------------
test.each(storeThemeIds)("the %s home first page with categories, a «Desde» card, a sold-out card and a next page renders the captured DOM", async (theme) => {
  await mountHome(theme, { hasMore: true });
  await capture(theme, "home-first-page");
});

test.each(storeThemeIds)("the %s home middle page with both pagination steps renders the captured DOM", async (theme) => {
  await mountHome(theme, withProducts, `${categoryEntry}&page=2`);
  await capture(theme, "home-middle-page");
});

test.each(storeThemeIds)("the %s home while the next page loads shows «Cargando…», aria-busy and both steps disabled in the captured DOM", async (theme) => {
  const next = homePage(theme, withProducts);
  // The first page loads at once; `?page=2` stays held, so the navigation is visible as pending.
  await mount([{ path: "/", Component: Catalog, loader: ({ request }) => new URL(request.url).searchParams.has("page") ? hold(next) : homePage(theme, { hasMore: true }) }], "/");
  await click([...container.querySelectorAll("a")].find((link) => link.textContent === "Siguiente")!);
  await vi.waitFor(() => expect(container.querySelector('nav[aria-busy="true"]')).not.toBeNull());
  await capture(theme, "home-next-page-loading");
});

test.each(storeThemeIds)("the %s home while a new search loads shows the skeleton in the captured DOM", async (theme) => {
  const found = homePage(theme, { q: "polo", items: [cards[0]] });
  await mount([{ path: "/", Component: Catalog, loader: ({ request }) => new URL(request.url).searchParams.has("q") ? hold(found) : homePage(theme) }], "/");
  const field = container.querySelector<HTMLInputElement>("input[type=search]")!;
  // Only the debounce timer is faked, and only while typing: React Router, React's scheduler and `waitFor` keep real timers.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "polo");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { vi.advanceTimersByTime(300); });
  vi.useRealTimers();
  await vi.waitFor(() => expect(container.querySelector('[data-slot="card-placeholder"]')).not.toBeNull());
  await capture(theme, "home-new-search-loading");
});

test.each(storeThemeIds)("the %s home with a search without results outside a category renders the captured DOM", async (theme) => {
  await mountHome(theme, { items: [], q: searchText, total: 0, categories: [] }, searchEntry);
  await capture(theme, "home-search-no-results");
});

test.each(storeThemeIds)("the %s home with a search without results inside a category renders the captured DOM", async (theme) => {
  await mountHome(theme, { items: [], q: searchText, categoryId: polos.id, active: polos }, `${categoryEntry}&q=${encodeURIComponent(searchText)}`);
  await capture(theme, "home-search-no-results-in-category");
});

test.each(storeThemeIds)("the %s home with an empty category renders the captured DOM", async (theme) => {
  await mountHome(theme, { items: [], categoryId: polos.id, active: { ...polos, count: 0 } }, categoryEntry);
  await capture(theme, "home-empty-category");
});

test.each(storeThemeIds)("the %s home of a store without products renders the captured DOM", async (theme) => {
  await mountHome(theme, { items: [], categories: [], total: 0 });
  await capture(theme, "home-no-products");
});

// ---------------------------------------------------------------------------------------------------------------
// Product page (8 scenarios)
// ---------------------------------------------------------------------------------------------------------------
test.each(storeThemeIds)("the %s product page opened directly, with variants, a sold-out option, categories, two photos and a description renders the captured DOM", async (theme) => {
  await mountProduct(theme);
  await capture(theme, "product-direct");
});

test.each(storeThemeIds)("the %s product page opened from the catalog renders the back control as a button in the captured DOM", async (theme) => {
  await mountProduct(theme, fullProduct, { pathname: productPath(fullProduct.id), state: { fromCatalog: true } });
  await capture(theme, "product-from-catalog");
});

test.each(storeThemeIds)("the %s product page after adding a selected variant shows «Agregado al carrito» in the captured DOM", async (theme) => {
  await mountProduct(theme);
  await pickVariant("Negro", "M");
  await click(button("Agregar al carrito"));
  await capture(theme, "product-added");
});

test.each(storeThemeIds)("the %s product page adding past the available stock shows the clamped notice in the captured DOM", async (theme) => {
  seedCart([cartLine(variantId(0, 0), 1)]);
  await mountProduct(theme);
  await pickVariant("Negro", "M");
  await click(button("Agregar uno"));
  await click(button("Agregar uno"));
  await click(button("Agregar al carrito"));
  await capture(theme, "product-added-clamped");
});

test.each(storeThemeIds)("the %s product page with a cart of 30 distinct lines shows the line-limit notice in the captured DOM", async (theme) => {
  seedCart(Array.from({ length: 30 }, (_, index) => cartLine(uuid(500 + index), 1)));
  await mountProduct(theme);
  await pickVariant("Negro", "M");
  await click(button("Agregar al carrito"));
  await capture(theme, "product-line-limit");
});

test.each(storeThemeIds)("the %s product page with the variant's maximum already in the cart shows the at-limit notice in the captured DOM", async (theme) => {
  seedCart([cartLine(variantId(0, 0), 3)]);
  await mountProduct(theme);
  await pickVariant("Negro", "M");
  await click(button("Agregar al carrito"));
  await capture(theme, "product-at-limit");
});

test.each(storeThemeIds)("the %s sold-out product with one variant and no description renders the captured DOM", async (theme) => {
  await mountProduct(theme, soldOutProduct, productPath(soldOutProduct.id));
  await capture(theme, "product-sold-out");
});

test.each(storeThemeIds)("the %s unavailable product page renders the captured DOM", async (theme) => {
  await mount(productRoute(() => ({ kind: "unavailable", storeName, companyId, appearance: appearanceOf(theme) })), productPath(uuid(999)));
  await capture(theme, "product-unavailable");
});

// ---------------------------------------------------------------------------------------------------------------
// Editor preview (3 scenarios): each draft arrives as a `MessageEvent` from the page's own window and origin.
// ---------------------------------------------------------------------------------------------------------------
async function mountPreview(theme: StoreThemeId, catalog: StorePreviewMessage["catalog"]) {
  const Stub = createRoutesStub([{ path: "/", Component: StoreAppearancePreview, loader: () => ({ companyName: storeName, paymentMethods: [] }) }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>));
  await vi.waitFor(() => expect(document.documentElement.dataset.storePreview).toBe("ready"));
  const draft: StorePreviewMessage = { type: "store-appearance:update", appearance: appearanceOf(theme), surface: "catalog", state: "review", catalog };
  await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: draft, origin: window.location.origin, source: window })); });
  await vi.waitFor(() => expect(container.querySelector("[data-store-theme-id]")).not.toBeNull());
  await settle();
}
const previewCards = cards.map(({ id, name, imageUrl, price, soldOut }, index) => ({ id, name, imageUrl, soldOut: index === 0 ? true : soldOut,
  price: { kind: price.kind as "single" | "from", amount: { amount: price.amount.amount, currency: "PEN" as const } } }));

test.each(storeThemeIds)("the %s editor preview with real cards, the first sold out, renders the captured DOM", async (theme) => {
  await mountPreview(theme, { kind: "products", cards: previewCards });
  await capture(theme, "preview-real-cards");
});

test.each(storeThemeIds)("the %s editor preview with sample cards renders the captured DOM", async (theme) => {
  await mountPreview(theme, { kind: "samples" });
  await capture(theme, "preview-sample-cards");
});

test.each(storeThemeIds)("the %s editor preview while cards load renders the captured DOM", async (theme) => {
  await mountPreview(theme, { kind: "loading" });
  await capture(theme, "preview-loading");
});
