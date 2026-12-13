import { expect, test } from "vitest";
import { homeData, productData, storeHomeData, type CatalogLoaderPage, type FoundProductPage, type StoreHomePage } from "@core/app/storefront/storefront-data";
import type { CatalogCategory } from "@core/src/features/products/application/catalog-products";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";

const appearance = { logoUrl: null, theme: "noche" } as const;
const polos = { id: "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11" as CategoryId, name: "Polos", count: 4 } satisfies CatalogCategory;
const page: CatalogLoaderPage = {
  storeName: "Moda Lucía", appearance, hasMore: true, page: 2, q: "polo", total: 5, categoryId: polos.id, active: polos, categories: [polos],
  items: [{ id: "a", name: "Polo", imageUrl: null, price: { kind: "single", amount: { amount: 45, currency: "PEN" } }, soldOut: false }],
};

test("homeData builds the store profile and the listing from the home loader data", () => {
  expect(homeData(page)).toEqual({
    store: { name: "Moda Lucía", appearance },
    catalog: { items: page.items, hasMore: true, page: 2, q: "polo", categories: [polos], total: 5, active: polos, categoryId: polos.id },
    content: null,
  });
});

test("homeData reuses the loader's items, categories and active category by reference", () => {
  const { catalog, store } = homeData(page);
  expect(catalog.items).toBe(page.items);
  expect(catalog.categories).toBe(page.categories);
  expect(catalog.active).toBe(page.active);
  expect(store.appearance).toBe(page.appearance);
});

test("storeHomeData builds the store profile and keeps the content and the sections by reference", () => {
  const sections = { newest: [], sections: [], more: [] };
  const content = { announcement: null, hero: null, chat: null };
  const home: StoreHomePage = { storeName: "Moda Lucía", appearance, content, sections };
  const data = storeHomeData(home);
  expect(data.store).toEqual({ name: "Moda Lucía", appearance });
  expect(data.content).toBe(content);
  expect(data.sections).toBe(sections);
});

test("productData reuses the loader's product by reference", () => {
  const product = { id: "p", name: "Polo" } as unknown as CatalogProduct;
  const found: FoundProductPage = { storeName: "Moda Lucía", appearance, product };
  const data = productData(found);
  expect(data.product).toBe(product);
  expect(data.store).toEqual({ name: "Moda Lucía", appearance });
  expect(data.content).toBeNull();
  expect(data.paymentMethods).toBeNull();
});
