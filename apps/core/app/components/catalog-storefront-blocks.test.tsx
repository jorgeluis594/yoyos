// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import resources from "@core/app/locales";
import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import type { HomeView } from "@core/app/storefront/layout-types";
import type { CatalogSearchControl } from "@core/app/storefront/use-catalog-search";
import type { ProductPurchase } from "@core/app/storefront/use-product-purchase";
import { fixtureContent, fixtureListing, fixtureProduct, fixtureProductData, fixtureSectionsHome, fixtureStoreUrl } from "@core/app/storefront/storefront-fixtures";
import type { HomeData } from "@core/app/storefront/storefront-data";
import { CatalogChatOrder, CatalogFloatingChat, CatalogHero, CatalogPaymentMethods, CatalogUnitPriceCaption } from "@core/app/components/catalog-storefront-blocks";
import { CatalogShell } from "@core/app/components/catalog-sections";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const themeCssPath = resolve(process.cwd(), "src/features/store-appearance/presentation/store-theme.css");
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
beforeEach(() => { container = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.restoreAllMocks(); });

const render = async (node: React.ReactNode) => {
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><MemoryRouter>{node}</MemoryRouter></I18nextProvider>));
};
const part = (name: string) => container.querySelector<HTMLElement>(`[data-store-part="${name}"]`);
const parts = (name: string) => [...container.querySelectorAll<HTMLElement>(`[data-store-part="${name}"]`)];

const search: CatalogSearchControl = { typed: "", type: () => {}, clear: () => {}, active: "", searching: false, turning: false, pageLink: (page) => `?page=${page}`, categoryLink: (id) => (id ? `?categoria=${id}` : "?") };
const live: HomeView = { kind: "live", companyId: "c1", search };
const renderHome = (data: HomeData) => { const Home = storefrontLayouts.rosa.home; return render(<Home data={data} view={live} />); };
const noPurchase: ProductPurchase = { selection: {}, select: () => {}, variant: null, quantity: 1, max: 0, setQuantity: () => {}, add: () => {}, notice: { text: "", id: 0 } };
const renderProduct = (data = fixtureProductData(), purchase = noPurchase) => { const Product = storefrontLayouts.rosa.product; return render(<Product data={data} companyId="c1" purchase={purchase} />); };

describe("announcement bar", () => {
  test("shows the announcement on the primary color and no bar without text", async () => {
    await renderHome(fixtureSectionsHome());
    const bar = part("announcement")!;
    expect(bar.textContent).toBe("Envíos a todo el Perú 🚚");
    expect(bar.className).toContain("bg-primary");
    expect(bar.className).toContain("text-primary-foreground");
    act(() => root!.unmount());
    await renderHome(fixtureSectionsHome({ content: { ...fixtureContent, announcement: null } }));
    expect(part("announcement")).toBeNull();
  });

  test("gives the announcement bar its accessible name", async () => {
    await renderHome(fixtureSectionsHome());
    expect(part("announcement")!.getAttribute("aria-label")).toBe("Anuncio de la tienda");
    // A `section` with an accessible name is a region landmark.
    expect(part("announcement")!.tagName).toBe("SECTION");
  });

  test("sits above the header and scrolls away with the page", async () => {
    await renderHome(fixtureSectionsHome());
    expect(part("announcement")!.compareDocumentPosition(part("header")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(part("announcement")!.className).not.toMatch(/fixed|sticky/);
  });
});

describe("hero", () => {
  test("renders the hero eagerly with high priority, its description as alternative text and a reserved 4:3 box", async () => {
    await renderHome(fixtureSectionsHome());
    const image = part("hero")!.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("https://img.test/hero.webp");
    expect(image.getAttribute("alt")).toBe("Colección de primavera");
    expect(image.getAttribute("loading")).toBe("eager");
    expect(image.getAttribute("fetchpriority")).toBe("high");
    expect([image.getAttribute("width"), image.getAttribute("height")]).toEqual(["1600", "1200"]);
    expect(part("hero")!.className).toContain("aspect-[4/3]");
  });

  test("renders no hero without an image", async () => {
    await renderHome(fixtureSectionsHome({ content: { ...fixtureContent, hero: null } }));
    expect(part("hero")).toBeNull();
  });

  test("removes the hero and its space when the image fails to load", async () => {
    await renderHome(fixtureSectionsHome());
    await act(async () => { part("hero")!.querySelector("img")!.dispatchEvent(new Event("error")); });
    expect(part("hero")).toBeNull();
  });

  test("removes the hero and its space when the image had already failed before hydration", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    await render(<CatalogHero hero={{ url: "https://img.test/hero.webp", alt: "Colección" }} />);
    expect(part("hero")).toBeNull();
  });

  test("keeps a hero that has already loaded", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(1600);
    await render(<CatalogHero hero={{ url: "https://img.test/hero.webp", alt: "Colección" }} />);
    expect(part("hero")).not.toBeNull();
  });
});

describe("home sections", () => {
  test("shows Nuevo ingreso first and one titled section per category with Ver más to its filtered address", async () => {
    const data = fixtureSectionsHome();
    await renderHome(data);
    const sections = parts("home-section");
    expect(sections.map((section) => section.querySelector("h2")!.textContent)).toEqual(["Nuevo ingreso", "Vestidos", "Blusas", "Faldas"]);
    expect(sections[0]!.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(8);
    for (const section of sections.slice(1)) expect(section.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(4);
    const links = sections.slice(1).map((section) => section.querySelector("a[data-store-part=home-section-more]")!.getAttribute("href"));
    expect(links).toEqual(data.front.kind === "front" ? data.front.sections!.sections.map(({ category }) => `/?categoria=${category.id}`) : []);
  });

  test("gives Ver más a tappable area at least 44 px high", async () => {
    await renderHome(fixtureSectionsHome());
    const more = parts("home-section-more")[0]!;
    expect(more.textContent).toBe("Ver más");
    expect(more.className).toContain("min-h-11");
  });

  test("links Ver más on Nuevo ingreso to every product", async () => {
    await renderHome(fixtureSectionsHome());
    expect(parts("home-section-more")[0]!.getAttribute("href")).toBe("/?vista=todos");
  });

  test("links Todos to vista=todos with no chip current on the sections view", async () => {
    await renderHome(fixtureSectionsHome());
    const chips = parts("catalog-chip");
    expect(chips[0]!.getAttribute("href")).toBe("/?vista=todos");
    expect(chips.filter((chip) => chip.getAttribute("aria-current") === "true")).toHaveLength(0);
  });

  test("links Todos to vista=todos on a category page of a store that shows the sections", async () => {
    await renderHome(fixtureSectionsHome({ catalog: fixtureListing({ categoryId: fixtureListing().categories[0]!.id, active: fixtureListing().categories[0]! }), front: { kind: "listing", sectionsHome: true } }));
    expect(parts("catalog-chip")[0]!.getAttribute("href")).toBe("/?vista=todos");
    act(() => root!.unmount());
    await renderHome(fixtureSectionsHome({ catalog: fixtureListing({ categoryId: fixtureListing().categories[0]!.id, active: fixtureListing().categories[0]! }), front: { kind: "listing" } }));
    expect(parts("catalog-chip")[0]!.getAttribute("href")).not.toBe("/?vista=todos");
  });

  test("keeps today's Todos on a search page of a sections store", async () => {
    await renderHome(fixtureSectionsHome({ catalog: fixtureListing({ q: "polo" }), front: { kind: "listing", sectionsHome: false } }));
    const todos = parts("catalog-chip")[0]!;
    expect(todos.getAttribute("href")).not.toBe("/?vista=todos");
    expect(todos.getAttribute("aria-current")).toBe("true");
  });

  test("marks Todos current on vista=todos", async () => {
    await renderHome(fixtureSectionsHome({ catalog: fixtureListing({ all: true }), front: { kind: "listing" } }));
    const chips = parts("catalog-chip");
    expect(chips.filter((chip) => chip.getAttribute("aria-current") === "true").map((chip) => chip.textContent)).toEqual(["Todos40"]);
  });

  test("shows Esta tienda todavía no tiene productos publicados under the hero in an empty store", async () => {
    await renderHome(fixtureSectionsHome({ catalog: fixtureListing({ items: [], hasMore: false, categories: [], total: 0 }), front: { kind: "front", sections: null } }));
    const empty = part("catalog-empty")!;
    expect(empty.textContent).toBe("Esta tienda todavía no tiene productos publicados");
    expect(part("hero")!.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("renders the listing without hero or sections, and the grid with today's pages", async () => {
    await renderHome(fixtureSectionsHome({ front: { kind: "listing" } }));
    expect(part("hero")).toBeNull();
    expect(parts("home-section")).toHaveLength(0);
    expect(parts("catalog-card")).toHaveLength(8);
    expect(part("announcement")).not.toBeNull();
  });

  test("renders like Suave's home in the rosa look when the store has no content", async () => {
    await renderHome(fixtureSectionsHome({ content: null, front: { kind: "front", sections: null } }));
    expect(part("announcement")).toBeNull();
    expect(part("hero")).toBeNull();
    expect(part("chat-float")).toBeNull();
    expect(parts("home-section")).toHaveLength(0);
    expect(parts("catalog-card")).toHaveLength(8);
    expect(container.querySelector('[data-store-theme-id="rosa"]')).not.toBeNull();
  });
});

describe("chat controls", () => {
  const link = (element: HTMLElement) => new URL(element.getAttribute("href")!);

  test("names the floating button Escribir por WhatsApp (se abre en una pestaña nueva) and opens a new tab", async () => {
    await renderHome(fixtureSectionsHome());
    const button = part("chat-float") as HTMLAnchorElement;
    expect(button.getAttribute("aria-label")).toBe("Escribir por WhatsApp (se abre en una pestaña nueva)");
    expect(button.target).toBe("_blank");
    expect(button.rel).toContain("noopener");
    expect(link(button).origin + link(button).pathname).toBe("https://wa.me/51987654321");
    expect(link(button).searchParams.get("text")).toBe(`Hola, vi tu catálogo y tengo una consulta: ${fixtureStoreUrl}`);
  });

  test("renders no chat control without a chat number", async () => {
    await renderHome(fixtureSectionsHome({ content: { ...fixtureContent, chat: null } }));
    expect(part("chat-float")).toBeNull();
    act(() => root!.unmount());
    await renderProduct(fixtureProductData({ content: { ...fixtureContent, chat: null } }));
    expect(part("chat-order")).toBeNull();
  });

  test("gives the floating button its own focus ring and the primary fill with the text-color edge, never a green", async () => {
    await render(<CatalogFloatingChat chat={fixtureContent.chat!} />);
    const button = part("chat-float")!;
    expect(button.className).toMatch(/size-14|h-14/);
    expect(button.className).toContain("bg-primary");
    expect(button.className).toContain("text-primary-foreground");
    expect(button.className).toContain("border-foreground");
    expect(button.className).not.toMatch(/green|emerald|#25D366/i);
    const css = readFileSync(themeCssPath, "utf8");
    expect(css).toMatch(/data-store-part="chat-float"\]:focus-visible[^{]*\{[^}]*outline: 2px solid var\(--ring\)/);
  });

  test("gives Pedir por WhatsApp a hover state", () => {
    expect(readFileSync(themeCssPath, "utf8")).toMatch(/data-store-part="chat-order"\]:hover\s*\{[^}]*background-color/);
  });

  test("is hidden while the cart sheet is open", async () => {
    const css = readFileSync(themeCssPath, "utf8");
    document.head.appendChild(Object.assign(document.createElement("style"), { textContent: css }));
    await render(<CatalogShell appearance={{ logoUrl: null, theme: "rosa" }} storeName="Moda" chrome={fixtureContent} cart={<CatalogCartButton companyId="c1" />}><p>Productos</p></CatalogShell>);
    const button = part("chat-float")!;
    expect(getComputedStyle(button).display).not.toBe("none");
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-store-part="cart-button"]')!.click(); });
    expect(document.querySelector('[role="dialog"][data-state="open"]')).not.toBeNull();
    expect(getComputedStyle(button).display).toBe("none");
  });
});

describe("product page blocks", () => {
  test("shows Precio unitario directly above the price", async () => {
    await renderProduct();
    const caption = part("unit-price-caption")!;
    expect(caption.textContent).toBe("Precio unitario");
    expect(caption.nextElementSibling?.textContent).toMatch(/S\/\s?89[.,]90/);
  });

  test("shows Medios de pago: Yape · Transferencia BCP and no line without methods", async () => {
    await renderProduct();
    expect(part("payment-methods")!.textContent).toBe("Medios de pago: Yape · Transferencia BCP");
    act(() => root!.unmount());
    await renderProduct(fixtureProductData({ paymentMethods: null }));
    expect(part("payment-methods")).toBeNull();
    act(() => root!.unmount());
    await renderProduct(fixtureProductData({ paymentMethods: [] }));
    expect(part("payment-methods")).toBeNull();
  });

  test("renders the payment line and the caption blocks on their own", async () => {
    await render(<><CatalogUnitPriceCaption /><CatalogPaymentMethods methods={[{ kind: "transfer", bank: "BCP" }]} /></>);
    expect(container.textContent).toBe("Precio unitarioMedios de pago: Transferencia BCP");
  });

  test("opens WhatsApp with the product and its combination from an outlined button in a new tab, with no floating button", async () => {
    const product = fixtureProduct();
    const variant = product.variants[1]!;
    await renderProduct(fixtureProductData(), { ...noPurchase, selection: { Talla: "M" }, variant });
    const order = part("chat-order") as HTMLAnchorElement;
    expect(order.textContent).toBe("Pedir por WhatsApp");
    expect(order.getAttribute("aria-label")).toBe("Pedir por WhatsApp (se abre en una pestaña nueva)");
    expect(order.target).toBe("_blank");
    expect(order.getAttribute("data-variant")).toBe("outline");
    const url = new URL(order.href);
    expect(url.origin + url.pathname).toBe("https://wa.me/51987654321");
    expect(url.searchParams.get("text")).toBe(`Hola, me interesa Vestido Lila Midi en M · Azul: ${fixtureStoreUrl}productos/${product.id}`);
    expect(part("chat-float")).toBeNull();
    expect(part("announcement")).not.toBeNull();
  });

  test("prefills only the product when nothing is chosen", async () => {
    await render(<CatalogChatOrder chat={fixtureContent.chat!} product={fixtureProduct()} purchase={noPurchase} />);
    expect(new URL((part("chat-order") as HTMLAnchorElement).href).searchParams.get("text")).toBe(`Hola, me interesa Vestido Lila Midi: ${fixtureStoreUrl}productos/${fixtureProduct().id}`);
  });
});
