import type { CatalogCategory } from "@core/src/features/products/application/catalog-products";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CatalogListing, HomeData, ProductData, StoreHomeData, StorefrontCard, StorefrontContentData } from "@core/app/storefront/storefront-data";

/** Fixture data for the private layout's tests and stories; never imported by a route. */
const pen = (amount: number) => ({ amount, currency: "PEN" } as const);

export const fixtureStoreUrl = "https://tienda.yoyos.lat/";

export function fixtureCard(index: number, name = `Producto ${index}`): StorefrontCard {
  return { id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, name, imageUrl: null, price: { kind: "single", amount: pen(40 + index) }, soldOut: false };
}

const cards = (from: number, count: number, prefix: string) => Array.from({ length: count }, (_, offset) => fixtureCard(from + offset, `${prefix} ${offset + 1}`));
export const categoryOf = (id: string, name: string, count: number) => ({ id: id as CategoryId, name, count }) as CatalogCategory;

export const vestidos = categoryOf("11111111-1111-4111-8111-111111111111", "Vestidos", 12);
export const blusas = categoryOf("22222222-2222-4222-8222-222222222222", "Blusas", 9);
export const faldas = categoryOf("33333333-3333-4333-8333-333333333333", "Faldas", 4);

export const fixtureContent: StorefrontContentData = {
  announcement: "Envíos a todo el Perú 🚚",
  hero: { url: "https://img.test/hero.webp", alt: "Colección de primavera" },
  chat: { phone: "51987654321", storeUrl: fixtureStoreUrl },
};

export function fixtureListing(overrides: Partial<CatalogListing> = {}): CatalogListing {
  return { items: cards(1, 24, "Producto"), hasMore: true, page: 1, q: "", categories: [vestidos, blusas, faldas], total: 40, active: null, categoryId: null, ...overrides };
}

export const fixtureAppearance = { logoUrl: null, theme: "rosa" } as const;

/** The listing at `/productos` in the private look: the chrome (announcement and chat) and the first page of every product. */
export function fixtureListingHome(overrides: Partial<HomeData> = {}): HomeData {
  const chrome = { announcement: fixtureContent.announcement, chat: fixtureContent.chat };
  return { store: { name: "Moda Lucía", appearance: fixtureAppearance }, catalog: fixtureListing(), content: chrome, ...overrides };
}

/** The store home: «Nuevo ingreso» with 4 cards and one carousel per qualifying category with 6. */
export function fixtureStoreHome(overrides: Partial<StoreHomeData> = {}): StoreHomeData {
  return {
    store: { name: "Moda Lucía", appearance: fixtureAppearance },
    content: fixtureContent,
    sections: { newest: cards(1, 4, "Nuevo"), sections: [vestidos, blusas, faldas].map((category, index) => ({ category, items: cards(20 + index * 6, 6, category.name) })), more: [] },
    ...overrides,
  };
}

export function fixtureProduct(): CatalogProduct {
  const variant = (id: string, attributes: Record<string, string>) => ({ id: id as VariantId, attributes, price: pen(89.9), maxQuantity: 5, volumePrices: [], photoIndex: null });
  return {
    id: "00000000-0000-4000-8000-0000000000aa" as ProductId, name: "Vestido Lila Midi", description: "Vestido de tela fresca.", photoUrls: [], price: { kind: "single", amount: pen(89.9) }, soldOut: false,
    attributes: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Azul"] }],
    variants: [variant("v1", { Talla: "S", Color: "Azul" }), variant("v2", { Talla: "M", Color: "Azul" })],
    categories: [],
  };
}

export function fixtureProductData(overrides: Partial<ProductData> = {}): ProductData {
  return {
    store: { name: "Moda Lucía", appearance: fixtureAppearance }, product: fixtureProduct(),
    content: fixtureContent, paymentMethods: [{ kind: "wallet", provider: "Yape" }, { kind: "transfer", bank: "BCP" }], ...overrides,
  };
}
