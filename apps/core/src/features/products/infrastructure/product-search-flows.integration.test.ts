import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, type SeedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { assistantSnapshot } from "@core/src/features/products/infrastructure/assistant-read";
import { readVocabulary, searchPage } from "@core/src/features/products/infrastructure/product-search-repository";
import { readAssistantCategories } from "@core/src/features/products/infrastructure/assistant-categories";
import { searchForAssistant, type AssistantProductSearch, type ProductSearchPage } from "@core/src/features/products/application/search-for-assistant";

const store = randomUUID();
const stores = [store];
const deps = { snapshot: assistantSnapshot("search"), readCategories: readAssistantCategories, readVocabulary, searchPage };

const newStore = async () => {
  const id = randomUUID();
  stores.push(id);
  await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: id, country: "PE" } }));
  return id;
};
beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await withTenantIsolation(store, async () => await prisma.company.create({ data: { id: store, name: store, country: "PE" } }));
});
afterAll(async () => {
  for (const id of stores) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.productCategory.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
});

const search = (companyId: string, input: Partial<AssistantProductSearch> = {}) =>
  withTenantIsolation(companyId, () => searchForAssistant({ sort: "recent", page: 1, ...input }, deps));
const seed = (companyId: string, product: SeedProduct) => withTenantIsolation(companyId, () => seedProduct(product));
const pageOf = async (companyId: string, input: Partial<AssistantProductSearch> = {}): Promise<ProductSearchPage> => {
  const found = await search(companyId, input);
  if (!found.success) throw new Error(`search failed: ${found.error.code}`);
  if ("kind" in found.data) throw new Error("unknown category");
  return found.data;
};

test("the search criteria are refused one by one without reading the store", async () => {
  expect(await search(store, { page: 0 })).toEqual({ success: false, error: { code: "INVALID_PAGE", message: "The page must be a whole number from 1" } });
  expect(await search(store, { page: 1.5 })).toMatchObject({ success: false, error: { code: "INVALID_PAGE" } });
  expect(await search(store, { sort: "price" as never })).toEqual({ success: false, error: { code: "INVALID_SORT", message: "The sort must be recent or name" } });
  expect(await search(store, { priceFromCents: 10.5 })).toEqual({ success: false, error: { code: "INVALID_PRICE", message: "The price must be a whole number of cents" } });
  expect(await search(store, { priceToCents: -1 })).toEqual({ success: false, error: { code: "INVALID_PRICE", message: "The price cannot be negative" } });
  expect(await search(store, { priceToCents: 100_000_000_000 })).toEqual({ success: false, error: { code: "INVALID_PRICE", message: "The price is above the stored maximum" } });
  expect(await search(store, { priceFromCents: 2000, priceToCents: 1999 })).toEqual({ success: false, error: { code: "PRICE_RANGE_REVERSED", message: "The minimum price is above the maximum price" } });
  expect((await search(store, { priceFromCents: 0, priceToCents: 99_999_999_999 })).success).toBe(true);
  expect((await search(store, { priceFromCents: 2000, priceToCents: 2000 })).success).toBe(true);
});

test("a category the store does not have answers the store's categories A to Z, or none", async () => {
  const id = await newStore();
  expect(await search(id, { category: "polos" })).toEqual({ success: true, data: { kind: "unknown_category", categories: [] } });
  await withTenantIsolation(id, async () => {
    await prisma.productCategory.createMany({ data: [{ id: randomUUID(), name: "Zapatos", normalizedName: "zapatos" }, { id: randomUUID(), name: "Álbumes", normalizedName: "albumes" }, { id: randomUUID(), name: "Bolsos", normalizedName: "bolsos" }] });
  });
  expect(await search(id, { category: "polos" })).toEqual({ success: true, data: { kind: "unknown_category", categories: ["Álbumes", "Bolsos", "Zapatos"] } });
  const known = await search(id, { category: "  ALBUMES " });
  expect(known).toMatchObject({ success: true, data: { items: [], total: 0 } });
});

test("a value written for the wrong option or an unknown option is refused with the store's vocabulary", async () => {
  const id = await newStore();
  await seed(id, { name: "Polo", options: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Rojo"] }],
    variants: [{ attributes: { Talla: "S", Color: "Rojo" }, salePrice: 10, stock: 2 }, { attributes: { Talla: "M", Color: "Rojo" }, salePrice: 10, stock: 2 }] });
  const wrongOption = await search(id, { values: ["Color: S"] });
  expect(wrongOption).toMatchObject({ success: false, error: { code: "VALUE_REJECTED", message: "Value not found in the store's vocabulary", rejection: { kind: "value_in_other_option", written: "S", option: "Color" } } });
  const unknownOption = await search(id, { values: ["Material: Seda"] });
  expect(unknownOption).toMatchObject({ success: false, error: { code: "VALUE_REJECTED", rejection: { kind: "unknown_option", option: "Material" } } });
  const unknownValue = await search(id, { values: ["Talla: XXL"] });
  expect(unknownValue).toMatchObject({ success: false, error: { rejection: { kind: "unknown_value", written: "XXL" } } });
  const second = await search(id, { values: ["Rojo", "Verde"] });
  expect(second).toMatchObject({ success: false, error: { rejection: { kind: "unknown_value", written: "Verde" } } });
  const vocabulary = !wrongOption.success && wrongOption.error.code === "VALUE_REJECTED" && "vocabulary" in wrongOption.error.rejection ? wrongOption.error.rejection.vocabulary : [];
  expect(vocabulary.map((option) => option.name)).toEqual(["Color", "Talla"]);
  expect((await pageOf(id, { values: ["TALLA: s", "rojo"] })).items[0]?.matching?.variants).toHaveLength(1);
});

test("each product summarizes its active variants: count, lowest price, stock levels, sku and the level of a lone variant", async () => {
  const id = await newStore();
  await seed(id, { name: "Tres", options: [{ name: "Talla", values: ["S", "M", "L", "XL"] }], variants: [
    { attributes: { Talla: "S" }, sku: "T-S", salePrice: 30, stock: 0 }, { attributes: { Talla: "M" }, sku: "T-M", salePrice: 20, stock: 3 },
    { attributes: { Talla: "L" }, sku: "T-L", salePrice: 20, stock: 4 }, { attributes: { Talla: "XL" }, sku: "T-XL", salePrice: 50, stock: 9, status: "inactive" }] });
  await seed(id, { name: "Uno", variants: [{ sku: "SOLO", salePrice: 12.5, stock: 3 }] });
  await seed(id, { name: "Ninguna", variants: [{ sku: "OFF", salePrice: 8, stock: 7, status: "inactive" }] });
  const { items, total, storeHasProducts } = await pageOf(id, { sort: "name" });
  expect([total, storeHasProducts]).toEqual([3, true]);
  expect(items.map((item) => item.name)).toEqual(["Ninguna", "Tres", "Uno"]);
  const [none, tres, uno] = items;
  expect(tres).toMatchObject({ hidden: false, currency: "PEN", variantCount: 4, inactiveCount: 1, categories: [], matching: null,
    active: { kind: "some", count: 3, minSalePrice: { amount: 20, currency: "PEN" }, hasDifferentPrices: true, totalStock: 7, soldOut: 1, low: 1, onlyLevel: null, sku: { kind: "several" } } });
  expect(uno).toMatchObject({ variantCount: 1, inactiveCount: 0, active: { kind: "some", count: 1, hasDifferentPrices: false, totalStock: 3, soldOut: 0, low: 1, onlyLevel: "low", sku: { kind: "single", sku: "SOLO" } } });
  expect(none).toMatchObject({ variantCount: 1, inactiveCount: 1, active: { kind: "none", sku: { kind: "single", sku: "OFF" } } });
});

test("a variant filter lists at most 10 matching variants and reports the real total, each with its level", async () => {
  const id = await newStore();
  const sizes = Array.from({ length: 12 }, (_, index) => `T${String(index).padStart(2, "0")}`);
  await seed(id, { name: "Muchas", options: [{ name: "Talla", values: sizes }], variants: sizes.map((size, index) => ({ attributes: { Talla: size }, salePrice: 10 + index, stock: index === 0 ? 0 : index === 1 ? 2 : 10 })) });
  const found = await pageOf(id, { stock: "in_stock" });
  const matching = found.items[0]!.matching!;
  expect(matching.total).toBe(11);
  expect(matching.variants).toHaveLength(10);
  expect(matching.variants.map((variant) => variant.level)).toContain("low");
  expect(matching.variants.every((variant) => variant.stock > 0)).toBe(true);
  expect(matching.variants[0]).toMatchObject({ values: expect.any(Array), salePrice: { currency: "PEN" } });
  const soldOut = await pageOf(id, { stock: "sold_out" });
  expect(soldOut.items[0]!.matching).toMatchObject({ total: 1, variants: [{ values: ["T00"], stock: 0, level: "sold_out" }] });
});

test("hidden products and the catalog filter are told apart in the summary", async () => {
  const id = await newStore();
  await seed(id, { name: "Visible", variants: [{ salePrice: 5, stock: 1 }] });
  await seed(id, { name: "Oculto", hidden: true, variants: [{ salePrice: 5, stock: 1 }] });
  expect((await pageOf(id, { inCatalog: true })).items.map((item) => [item.name, item.hidden])).toEqual([["Visible", false]]);
  expect((await pageOf(id, { inCatalog: false })).items.map((item) => [item.name, item.hidden])).toEqual([["Oculto", true]]);
  expect((await pageOf(id, { sort: "name" })).items.map((item) => item.name)).toEqual(["Oculto", "Visible"]);
});
