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
import { fixtureContent, fixtureListing, fixtureListingHome, fixtureProduct, fixtureProductData, fixtureStoreHome, fixtureStoreUrl, vestidos } from "@core/app/storefront/storefront-fixtures";
import type { HomeData, StoreHomeData } from "@core/app/storefront/storefront-data";
import { CatalogChatOrder, CatalogFloatingChat, CatalogHero, CatalogPaymentMethods, CatalogUnitPriceCaption } from "@core/app/components/catalog-storefront-blocks";
import { CatalogSearchField, CatalogShell } from "@core/app/components/catalog-sections";
import { CatalogProductCategories } from "@core/app/components/catalog-categories";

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

const search: CatalogSearchControl = { typed: "", type: () => {}, clear: () => {}, active: "", searching: false, turning: false, attachField: () => {}, pageLink: (page) => `?page=${page}`, categoryLink: (id) => (id ? `?categoria=${id}` : "?") };
const live: HomeView = { kind: "live", companyId: "c1", search };
const renderListing = (data: HomeData = fixtureListingHome()) => { const Home = storefrontLayouts.rosa.home; return render(<Home data={data} view={live} />); };
const renderStoreHome = (data: StoreHomeData = fixtureStoreHome()) => { const StoreHome = storefrontLayouts.rosa.storeHome!; return render(<StoreHome data={data} companyId="c1" search={{ typed: "", type: () => {} }} />); };
const noPurchase: ProductPurchase = { selection: {}, select: () => {}, variant: null, quantity: 1, max: 0, setQuantity: () => {}, add: () => {}, notice: { text: "", id: 0 } };
const renderProduct = (data = fixtureProductData(), purchase = noPurchase) => { const Product = storefrontLayouts.rosa.product; return render(<Product data={data} companyId="c1" purchase={purchase} />); };

describe("announcement bar", () => {
  test("shows the announcement on the primary color and no bar without text", async () => {
    await renderStoreHome(fixtureStoreHome());
    const bar = part("announcement")!;
    expect(bar.textContent).toBe("Envíos a todo el Perú 🚚");
    expect(bar.className).toContain("bg-primary");
    expect(bar.className).toContain("text-primary-foreground");
    act(() => root!.unmount());
    await renderStoreHome(fixtureStoreHome({ content: { ...fixtureContent, announcement: null } }));
    expect(part("announcement")).toBeNull();
  });

  test("gives the announcement bar its accessible name", async () => {
    await renderStoreHome(fixtureStoreHome());
    expect(part("announcement")!.getAttribute("aria-label")).toBe("Anuncio de la tienda");
    // A `section` with an accessible name is a region landmark.
    expect(part("announcement")!.tagName).toBe("SECTION");
  });

  test("sits above the header and scrolls away with the page", async () => {
    await renderStoreHome(fixtureStoreHome());
    expect(part("announcement")!.compareDocumentPosition(part("rosa-header")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(part("announcement")!.className).not.toMatch(/fixed|sticky/);
  });
});

describe("hero", () => {
  test("renders the hero eagerly with high priority, its description as alternative text and a reserved 4:3 box", async () => {
    await render(<CatalogHero hero={fixtureContent.hero!} />);
    const image = part("hero")!.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("https://img.test/hero.webp");
    expect(image.getAttribute("alt")).toBe("Colección de primavera");
    expect(image.getAttribute("loading")).toBe("eager");
    expect(image.getAttribute("fetchpriority")).toBe("high");
    expect([image.getAttribute("width"), image.getAttribute("height")]).toEqual(["1600", "1200"]);
    expect(part("hero")!.className).toContain("aspect-[4/3]");
  });

  test("renders no hero without an image", async () => {
    await renderStoreHome(fixtureStoreHome({ content: { ...fixtureContent, hero: null } }));
    expect(part("hero")).toBeNull();
  });

  test("removes the hero and its space when the image fails to load", async () => {
    await renderStoreHome(fixtureStoreHome());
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

describe("store home", () => {
  test("shows Nuevo ingreso first and one titled section per category with Ver más to its filtered listing", async () => {
    const data = fixtureStoreHome();
    await renderStoreHome(data);
    const sections = parts("home-section");
    expect(sections.map((section) => section.querySelector("h2")!.textContent)).toEqual(["Nuevo ingreso", "Vestidos", "Blusas", "Faldas"]);
    expect(sections[0]!.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(4);
    for (const section of sections.slice(1)) expect(section.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(6);
    const links = sections.slice(1).map((section) => section.querySelector("a[data-store-part=home-section-more]")!.getAttribute("href"));
    expect(links).toEqual(data.sections.sections.map(({ category }) => `/productos?categoria=${category.id}`));
  });

  test("gives Ver más a tappable area at least 44 px high", async () => {
    await renderStoreHome();
    const more = parts("home-section-more")[0]!;
    expect(more.textContent).toBe("Ver más");
    expect(more.className).toContain("min-h-11");
  });

  test("links Ver más on Nuevo ingreso to the whole listing", async () => {
    await renderStoreHome();
    expect(parts("home-section-more")[0]!.getAttribute("href")).toBe("/productos");
  });

  test("renders no category row and no grid, and the section cards link to their product", async () => {
    await renderStoreHome();
    expect(parts("catalog-chip")).toHaveLength(0);
    expect(part("catalog-categories")).toBeNull();
    expect(part("catalog-more")).toBeNull();
    expect(parts("catalog-card")).toHaveLength(4 + 18);
    expect(parts("catalog-card")[0]!.getAttribute("href")).toMatch(/^\/productos\/[0-9a-f-]+$/);
  });

  test("renders the bar, the header with the search, the hero and the sections in that order, with the tab bar and the floating button", async () => {
    await renderStoreHome();
    const order = ["announcement", "rosa-header", "hero", "home-section"].map((name) => part(name)!);
    for (let index = 1; index < order.length; index++) expect(order[index - 1]!.compareDocumentPosition(order[index]!) & Node.DOCUMENT_POSITION_FOLLOWING, order[index]!.dataset.storePart).toBeTruthy();
    expect(part("rosa-header")!.contains(part("catalog-search"))).toBe(true);
    expect(part("rosa-tabs")).not.toBeNull();
    expect(part("chat-float")).not.toBeNull();
    expect(part("rosa-made-with")!.textContent).toBe("Tienda creada con Yoyos");
    expect(part("rosa-made-with")!.querySelector("a")!.getAttribute("href")).toBe("https://yoyos.lat");
  });

  test("a store that offers nothing shows the banner and its empty message instead of the sections", async () => {
    const data = fixtureStoreHome({ content: { ...fixtureContent, hero: null } });
    await renderStoreHome({ ...data, sections: { newest: [], sections: [], more: [] } });
    expect(part("rosa-hero")).not.toBeNull();
    expect(part("catalog-empty")!.textContent).toBe("Esta tienda todavía no tiene productos publicados");
    expect(part("home-section")).toBeNull();
    expect(part("rosa-footer")).not.toBeNull();
  });

  test("without category sections shows the banner, Nuevo ingreso and Más productos, and no category tiles", async () => {
    const data = fixtureStoreHome({ content: { ...fixtureContent, hero: null } });
    await renderStoreHome({ ...data, sections: { newest: data.sections.newest, sections: [], more: data.sections.sections[0]!.items } });
    expect(part("rosa-hero")!.querySelector("h2")!.textContent).toBe("Lo nuevo en maquillaje");
    expect(part("rosa-categories")).toBeNull();
    expect(parts("home-section").map((section) => section.querySelector("h2")!.textContent)).toEqual(["Nuevo ingreso", "Más productos"]);
    expect(part("rosa-promo")).not.toBeNull();
  });

  test("renders no hero without an image and no bar without text", async () => {
    await renderStoreHome(fixtureStoreHome({ content: { ...fixtureContent, hero: null, announcement: null } }));
    expect(part("hero")).toBeNull();
    expect(part("announcement")).toBeNull();
    expect(parts("home-section")).toHaveLength(4);
  });
});

describe("listing", () => {
  test("renders the grid with the category row and no hero or sections, and keeps the bar", async () => {
    await renderListing();
    expect(part("hero")).toBeNull();
    expect(parts("home-section")).toHaveLength(0);
    expect(parts("catalog-card")).toHaveLength(24);
    expect(part("announcement")).not.toBeNull();
    expect(part("catalog-categories")).not.toBeNull();
  });

  test("marks Todos current, linking to the bare listing, when no category is applied, a search included", async () => {
    await renderListing(fixtureListingHome({ catalog: fixtureListing({ q: "polo" }) }));
    const todos = parts("catalog-chip")[0]!;
    // The test router sits at "/", where the relative link resolves; on /productos it resolves to the listing.
    expect(todos.getAttribute("href")).toBe("/");
    expect(todos.getAttribute("aria-current")).toBe("true");
    expect(parts("catalog-chip").filter((chip) => chip.getAttribute("aria-current") === "true")).toHaveLength(1);
  });

  test("marks the category current and not Todos on a category page", async () => {
    await renderListing(fixtureListingHome({ catalog: fixtureListing({ categoryId: vestidos.id, active: vestidos }) }));
    const current = parts("catalog-chip").filter((chip) => chip.getAttribute("aria-current") === "true");
    expect(current.map((chip) => chip.getAttribute("href"))).toEqual([`/?categoria=${vestidos.id}`]);
  });

  test("shows Esta tienda todavía no tiene productos publicados in an empty store", async () => {
    await renderListing(fixtureListingHome({ catalog: fixtureListing({ items: [], hasMore: false, categories: [], total: 0 }) }));
    expect(part("catalog-empty")!.textContent).toBe("Esta tienda todavía no tiene productos publicados");
  });

  test("shows the floating WhatsApp button on the rosa listing when the store has a number", async () => {
    await renderListing();
    expect(part("chat-float")).not.toBeNull();
    act(() => root!.unmount());
    await renderListing(fixtureListingHome({ content: { announcement: null, chat: null } }));
    expect(part("chat-float")).toBeNull();
  });

  test("renders like Suave's home in the rosa look when the store has no content", async () => {
    await renderListing(fixtureListingHome({ content: null }));
    expect(part("announcement")).toBeNull();
    expect(part("hero")).toBeNull();
    expect(part("chat-float")).toBeNull();
    expect(parts("home-section")).toHaveLength(0);
    expect(parts("catalog-card")).toHaveLength(24);
    expect(container.querySelector('[data-store-theme-id="rosa"]')).not.toBeNull();
  });
});

describe("catalog texts", () => {
  test("reads the search field's placeholder and accessible name from the catalog texts", async () => {
    await render(<CatalogSearchField />);
    expect(container.querySelector("input")!.placeholder).toBe(resources.es.translation.catalogStorefront.searchPlaceholder);
    expect(container.querySelector("input")!.getAttribute("aria-label")).toBe(resources.es.translation.catalogStorefront.searchLabel);
    // Changing the catalog's text changes the field: nothing is written in the component.
    const other = createInstance();
    await other.use(initReactI18next).init({ lng: "es", resources: { es: { translation: { catalogStorefront: { searchPlaceholder: "Busca aquí", searchLabel: "Campo de búsqueda" } } } } });
    act(() => root!.unmount());
    root = createRoot(container);
    await act(async () => root!.render(<I18nextProvider i18n={other}><CatalogSearchField /></I18nextProvider>));
    expect(container.querySelector("input")!.placeholder).toBe("Busca aquí");
    expect(container.querySelector("input")!.getAttribute("aria-label")).toBe("Campo de búsqueda");
  });

  test("links each category of the product page categories line to /productos?categoria=<id>", async () => {
    await render(<CatalogProductCategories categories={[{ id: vestidos.id, name: "Vestidos" }, { id: "b" as never, name: "Blusas" }]} />);
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([`/productos?categoria=${vestidos.id}`, "/productos?categoria=b"]);
  });
});

describe("chat controls", () => {
  const link = (element: HTMLElement) => new URL(element.getAttribute("href")!);

  test("names the floating button Escribir por WhatsApp (se abre en una pestaña nueva) and opens a new tab", async () => {
    await renderStoreHome();
    const button = part("chat-float") as HTMLAnchorElement;
    expect(button.getAttribute("aria-label")).toBe("Escribir por WhatsApp (se abre en una pestaña nueva)");
    expect(button.target).toBe("_blank");
    expect(button.rel).toContain("noopener");
    expect(link(button).origin + link(button).pathname).toBe("https://wa.me/51987654321");
    expect(link(button).searchParams.get("text")).toBe(`Hola, vi tu catálogo y tengo una consulta: ${fixtureStoreUrl}`);
  });

  test("renders no chat control without a chat number", async () => {
    await renderStoreHome(fixtureStoreHome({ content: { ...fixtureContent, chat: null } }));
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

  test("shows Métodos de pago: Yape · Transferencia BCP and no card without methods", async () => {
    await renderProduct();
    expect(part("rosa-payments")!.textContent).toBe("Métodos de pagoYape · Transferencia BCP");
    act(() => root!.unmount());
    await renderProduct(fixtureProductData({ paymentMethods: null }));
    expect(part("rosa-payments")).toBeNull();
    act(() => root!.unmount());
    await renderProduct(fixtureProductData({ paymentMethods: [] }));
    expect(part("rosa-payments")).toBeNull();
  });

  test("lists the price per quantity of the chosen variant, marks the buyer's row and prices the unit by it; nothing without tiers", async () => {
    const pen = (amount: number) => ({ amount, currency: "PEN" as const });
    const base = fixtureProduct();
    const tiered = { ...base.variants[0]!, price: pen(6), volumePrices: [{ minQuantity: 6, unitPrice: pen(5.5) }, { minQuantity: 12, unitPrice: pen(5) }] };
    const product = { ...base, variants: [tiered, base.variants[1]!] };
    await renderProduct(fixtureProductData({ product }), { ...noPurchase, variant: tiered, quantity: 7, max: 20 });
    const rows = [...part("rosa-volume-prices")!.querySelectorAll("tbody tr")].map((row) => row.textContent?.replace(/\s/g, " "));
    expect(rows).toEqual(["1 a 5 unidadesS/ 6.00", "6 a 11 unidadesTu precioS/ 5.50", "12 a másS/ 5.00"].map((row) => row.replace(/\s/g, " ")));
    expect(part("rosa-volume-prices")!.querySelector("[aria-current]")!.textContent).toContain("6 a 11 unidades");
    expect(part("unit-price-caption")!.nextElementSibling!.textContent).toMatch(/S\/\s?5[.,]50/);
    act(() => root!.unmount());
    await renderProduct(fixtureProductData({ product }));
    expect(part("rosa-volume-prices")).toBeNull();
    act(() => root!.unmount());
    await renderProduct(fixtureProductData(), { ...noPurchase, variant: base.variants[0]!, max: 5 });
    expect(part("rosa-volume-prices")).toBeNull();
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
