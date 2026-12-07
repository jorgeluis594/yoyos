import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, expect, test, vi } from "vitest";
import type { CompanyId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { catalogStorefront } from "@core/src/features/catalog/composition";
import type { PublishedStorefront } from "@core/src/features/catalog/application/resolve-storefront";
import type { CatalogSearch } from "@core/src/features/catalog/domain/catalog";
import type { Result } from "@shared/result";
import type { BrowseCatalogError, BrowseCatalogResult } from "@core/src/features/catalog/application/browse-catalog";
import { normalizeCategoryName, type CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import { products } from "@core/src/features/products/composition";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";

type VariantSeed = { attributes?: Record<string, string>; sku?: string; price: number; purchasePrice?: number; stock: number; status?: "active" | "inactive" };
const companies: string[] = [];
let clock = Date.parse("2026-01-01T00:00:00.000Z");

const subdomainOf = (id: string) => `s${id.replaceAll("-", "").slice(0, 20)}` as CatalogSubdomain;
const resolve = (subdomain: CatalogSubdomain) => catalogStorefront.resolve({ kind: "store", subdomain });
/** What the brand host middleware hands the loaders: the company's resolved, published storefront. */
async function storefront(companyId: string): Promise<PublishedStorefront> {
  const resolved = await resolve(subdomainOf(companyId));
  if (!resolved.success || resolved.data.kind !== "published") throw new Error("Company is not published");
  return resolved.data;
}

async function createCompany(published: boolean) {
  const id = randomUUID() as CompanyId;
  companies.push(id);
  await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Moda Lucía", country: "PE", catalogPublished: published, catalogSubdomain: published ? subdomainOf(id) : null } }));
  return id;
}

/** Each product is newer than the previous one. */
function addProduct(companyId: string, name: string, variants: VariantSeed[], options: { currency?: string; hidden?: boolean; options?: { name: string; values: string[] }[] } = {}) {
  return withTenantIsolation(companyId, async () => {
    const id = randomUUID() as ProductId;
    const when = new Date(clock += 1000);
    await seedProduct({ id, name, currency: options.currency ?? "PEN", hidden: options.hidden, createdAt: when, updatedAt: when, options: options.options, variants: variants.map((variant) => ({
      attributes: variant.attributes ?? {}, sku: variant.sku, salePrice: variant.price, purchasePrice: variant.purchasePrice, stock: variant.stock, status: variant.status })) });
    return id;
  });
}

type BrowsedPage = Extract<BrowseCatalogResult, { kind: "page" }>;
/** The page of the store; a result that is not a page fails the test. */
const browse = async (companyId: CompanyId, search: string | null = null, page = 1, categoryId: CategoryId | null = null) => {
  const result = await catalogBrowse.browse({ search: search as CatalogSearch | null, page, categoryId }, await storefront(companyId));
  if (result.success && result.data.kind !== "page") throw new Error(`Expected a page, got ${result.data.kind}`);
  return result as Result<BrowsedPage, BrowseCatalogError>;
};

function addCategory(companyId: string, name: string) {
  return withTenantIsolation(companyId, async () => {
    const id = randomUUID() as CategoryId;
    await prisma.productCategory.create({ data: { id, name, normalizedName: normalizeCategoryName(name) } });
    return id;
  });
}
/** The categories of a product in position order. */
const assign = (companyId: string, productId: string, categoryIds: readonly string[]) => withTenantIsolation(companyId, async () => {
  await prisma.productCategoryAssignment.createMany({ data: categoryIds.map((categoryId, position) => ({ productId, categoryId, position })) });
});

afterAll(async () => {
  for (const id of companies) await withTenantIsolation(id, async () => {
    await prisma.productCategory.deleteMany();
    await deleteSeededProducts();
    await prisma.company.deleteMany({ where: { id } });
  });
});

test("catalog projection never contains SKU, cost or stock quantity", async () => {
  const companyId = await createCompany(true);
  const productId = await addProduct(companyId, "Polo básico", [
    { attributes: { Color: "Negro", Talla: "M" }, sku: "SKU-SECRET-M", price: 45, purchasePrice: 12.34, stock: 150 },
    { attributes: { Color: "Negro", Talla: "L" }, sku: "SKU-SECRET-L", price: 49, purchasePrice: 13.57, stock: 0 },
  ]);
  await addProduct(companyId, "Producto en dólares", [{ price: 10, stock: 1 }], { currency: "USD" });

  const page = await browse(companyId);
  const detail = await catalogBrowse.getProduct(productId, await storefront(companyId));
  expect(page).toMatchObject({ success: true, data: { storeName: "Moda Lucía", hasMore: false, items: [{ id: productId }] } });
  expect(page.success && page.data.items).toHaveLength(1);
  expect(detail).toMatchObject({ success: true, data: { kind: "found", product: {
    price: { kind: "from", amount: { amount: 45, currency: "PEN" } }, soldOut: false,
    attributes: [{ name: "Color", values: ["Negro"] }, { name: "Talla", values: expect.arrayContaining(["M", "L"]) }],
  } } });
  if (!detail.success || detail.data.kind !== "found") return;
  expect(detail.data.product.variants.map(({ maxQuantity }) => maxQuantity).sort()).toEqual([0, 99]);
  const list = JSON.stringify(page);
  for (const detailOnly of ["maxQuantity", "variants", "attributes", "description"]) expect(list).not.toContain(detailOnly);
  for (const projection of [list, JSON.stringify(detail)])
    for (const secret of ["SKU-SECRET", "12.34", "13.57", "qrCode", "sku", "purchasePrice", "stock"]) expect(projection).not.toContain(secret);
});

test("the public catalog does not offer a deactivated variant", async () => {
  const companyId = await createCompany(true);
  const productId = await addProduct(companyId, "Polo básico", [
    { attributes: { Talla: "M" }, price: 45, stock: 3 },
    { attributes: { Talla: "L" }, price: 10, stock: 5, status: "inactive" },
  ]);
  const only = await addProduct(companyId, "Casaca", [{ attributes: { Talla: "S" }, price: 80, stock: 2, status: "inactive" }]);
  const detail = await catalogBrowse.getProduct(productId, await storefront(companyId));
  expect(detail).toMatchObject({ success: true, data: { kind: "found", product: { price: { kind: "single", amount: { amount: 45 } }, attributes: [{ name: "Talla", values: ["M"] }] } } });
  expect(detail.success && detail.data.kind === "found" && detail.data.product.variants).toHaveLength(1);
  const page = await browse(companyId);
  expect(page.success && page.data.items.map(({ id }) => id)).toEqual([productId]);
  expect(await catalogBrowse.getProduct(only, await storefront(companyId))).toMatchObject({ success: true, data: { kind: "unavailable" } });
});

test("products with only deactivated variants take no place in a page and the pages stay complete", async () => {
  const companyId = await createCompany(true);
  const visible: string[] = [];
  for (let index = 0; index < 30; index++) {
    visible.push(await addProduct(companyId, `Visible ${index}`, [{ attributes: { Talla: "S" }, price: 1 + index, stock: 1 }, { attributes: { Talla: "L" }, price: 100, stock: 0, status: "inactive" }]));
    await addProduct(companyId, `Oculto ${index}`, [{ attributes: { Talla: "S" }, price: 5, stock: 1, status: "inactive" }]);
  }
  const first = await browse(companyId);
  const second = await browse(companyId, null, 2);
  expect(first.success && first.data.items.map(({ id }) => id)).toEqual(visible.slice(6).reverse());
  expect(first).toMatchObject({ success: true, data: { hasMore: true } });
  expect(second.success && second.data.items.map(({ id }) => id)).toEqual(visible.slice(0, 6).reverse());
  expect(second).toMatchObject({ success: true, data: { hasMore: false } });
  // The card shows the active variants only: the inactive L at 100 is not the highest price.
  expect(first.success && first.data.items[0]).toMatchObject({ name: "Visible 29", price: { kind: "single", amount: { amount: 30 } }, soldOut: false });
});

test("search finds «POLO OVERSIZE» and «Polo básico» for «polo» and ignores accents", async () => {
  const companyId = await createCompany(true);
  const basico = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  await addProduct(companyId, "Casaca negra", [{ price: 120, stock: 1 }]);
  const oversize = await addProduct(companyId, "POLO OVERSIZE", [{ price: 59.9, stock: 0 }]);
  await addProduct(companyId, "Polo 100%_algodón", [{ price: 30, stock: 2 }]);

  const polo = await browse(companyId, "polo");
  expect(polo.success && polo.data.items.map(({ name }) => name)).toEqual(["Polo 100%_algodón", "POLO OVERSIZE", "Polo básico"]);
  expect(await browse(companyId, "BASICO")).toMatchObject({ success: true, data: { items: [{ id: basico }] } });
  expect(await browse(companyId, "óvérsízé")).toMatchObject({ success: true, data: { items: [{ id: oversize, soldOut: true }] } });
  expect(await browse(companyId, "%_")).toMatchObject({ success: true, data: { items: [{ name: "Polo 100%_algodón" }] } });
  expect(await browse(companyId, "polo rojo")).toMatchObject({ success: true, data: { items: [], hasMore: false } });

  for (let index = 0; index < 22; index++) await addProduct(companyId, `Producto ${index}`, [{ price: 1, stock: 1 }]);
  const first = await browse(companyId);
  expect(first).toMatchObject({ success: true, data: { hasMore: true } });
  expect(first.success && first.data.items).toHaveLength(24);
  expect(first.success && first.data.items[0].name).toBe("Producto 21");
  const second = await browse(companyId, null, 2);
  expect(second.success && second.data.items).toHaveLength(2);
  expect(second).toMatchObject({ success: true, data: { hasMore: false } });
});

const setHidden = (companyId: string, productId: string, hidden: boolean) =>
  withTenantIsolation(companyId, async () => await prisma.product.update({ where: { id: productId }, data: { hidden } }));

test("a hidden product is not listed, not found by search and its page is not found", async () => {
  const companyId = await createCompany(true);
  const shown = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  const hidden = await addProduct(companyId, "Polo oculto", [{ price: 45, stock: 3 }], { hidden: true });
  const page = await browse(companyId);
  expect(page.success && page.data.items.map(({ id }) => id)).toEqual([shown]);
  expect(await browse(companyId, "oculto")).toMatchObject({ success: true, data: { items: [] } });
  expect(await catalogBrowse.getProduct(hidden, await storefront(companyId))).toMatchObject({ success: true, data: { kind: "unavailable" } });
  expect(await catalogBrowse.getProduct(shown, await storefront(companyId))).toMatchObject({ success: true, data: { kind: "found" } });
});

test("a store whose products are all hidden lists no products", async () => {
  const companyId = await createCompany(true);
  await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }], { hidden: true });
  await addProduct(companyId, "Casaca jean", [{ price: 120, stock: 1 }], { hidden: true });
  expect(await browse(companyId)).toMatchObject({ success: true, data: { items: [], hasMore: false } });
});

test("showing a hidden product again lists it and opens its page", async () => {
  const companyId = await createCompany(true);
  const product = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }], { hidden: true });
  expect(await browse(companyId)).toMatchObject({ success: true, data: { items: [] } });
  await setHidden(companyId, product, false);
  expect(await browse(companyId)).toMatchObject({ success: true, data: { items: [{ id: product }] } });
  expect(await catalogBrowse.getProduct(product, await storefront(companyId))).toMatchObject({ success: true, data: { kind: "found" } });
});

test("an unpublished catalog and an unknown company return the same unavailable result", async () => {
  const hidden = await createCompany(false);
  await withTenantIsolation(hidden, async () => await prisma.company.update({ where: { id: hidden }, data: { catalogSubdomain: subdomainOf(hidden) } }));
  const released = await resolve("liberado" as CatalogSubdomain);
  const results = [await resolve(subdomainOf(hidden)), await resolve(subdomainOf(randomUUID())), await resolve("tienda" as CatalogSubdomain), released];
  for (const result of results) expect(result).toEqual({ success: true, data: { kind: "unavailable" } });
});

test("a product id of another company is unavailable inside the published store", async () => {
  const other = await createCompany(true);
  const productId = await addProduct(other, "Polo básico", [{ price: 45, stock: 3 }]);
  const published = await createCompany(true);
  expect(await catalogBrowse.getProduct(productId, await storefront(published))).toEqual({ success: true, data: { kind: "unavailable", storeName: "Moda Lucía" } });
  expect(await browse(published)).toMatchObject({ success: true, data: { items: [] } });
});

test("preview cards read a hidden catalog's products only for the seller's company", async () => {
  const hidden = await createCompany(false);
  const other = await createCompany(true);
  await addProduct(other, "Producto ajeno", [{ price: 5, stock: 1 }]);
  expect(await catalogBrowse.previewCards({ companyId: hidden })).toEqual({ success: true, data: [] });

  await addProduct(hidden, "Antiguo", [{ price: 10, stock: 1 }]);
  await addProduct(hidden, "Agotado", [{ price: 20, stock: 0 }]);
  await addProduct(hidden, "Medio", [{ price: 30, stock: 2 }]);
  await addProduct(hidden, "Nuevo", [{ price: 40, stock: 2 }]);
  const cards = await catalogBrowse.previewCards({ companyId: hidden });
  expect(cards.success && cards.data.map(({ name }) => name)).toEqual(["Nuevo", "Medio", "Agotado"]);
  expect(cards.success && cards.data.find(({ name }) => name === "Agotado")?.soldOut).toBe(true);
  expect(await resolve(subdomainOf(hidden))).toEqual({ success: true, data: { kind: "unavailable" } });
});

test("the appearance preview leaves hidden products out", async () => {
  const companyId = await createCompany(false);
  await addProduct(companyId, "Visible", [{ price: 10, stock: 1 }]);
  await addProduct(companyId, "Oculto", [{ price: 20, stock: 1 }], { hidden: true });
  const cards = await catalogBrowse.previewCards({ companyId });
  expect(cards.success && cards.data.map(({ name }) => name)).toEqual(["Visible"]);
});

test("the appearance preview of a store with every product hidden gets no cards", async () => {
  const companyId = await createCompany(false);
  await addProduct(companyId, "Oculto", [{ price: 20, stock: 1 }], { hidden: true });
  expect(await catalogBrowse.previewCards({ companyId })).toEqual({ success: true, data: [] });
});

test("public catalog product hides inactive variants and orders selectors by saved order", async () => {
  const companyId = await createCompany(true);
  // Color is saved before Talla; Azul only has the inactive L / Azul and XL has no variant at all.
  const productId = await addProduct(companyId, "Polo básico", [
    { attributes: { Color: "Negro", Talla: "S" }, price: 45, stock: 3 },
    { attributes: { Color: "Negro", Talla: "L" }, price: 45, stock: 2 },
    { attributes: { Color: "Azul", Talla: "L" }, price: 45, stock: 5, status: "inactive" },
  ], { options: [{ name: "Color", values: ["Negro", "Azul"] }, { name: "Talla", values: ["S", "M", "L", "XL"] }] });
  const detail = await catalogBrowse.getProduct(productId, await storefront(companyId));
  expect(detail).toMatchObject({ success: true, data: { kind: "found", product: {
    attributes: [{ name: "Color", values: ["Negro"] }, { name: "Talla", values: ["S", "L"] }] } } });
  if (!detail.success || detail.data.kind !== "found") return;
  const combinations = detail.data.product.variants.map(({ attributes }) => JSON.stringify(Object.entries(attributes)));
  expect(combinations).toHaveLength(2);
  expect(combinations).toEqual(expect.arrayContaining([JSON.stringify([["Color", "Negro"], ["Talla", "S"]]), JSON.stringify([["Color", "Negro"], ["Talla", "L"]])]));
});

test("public catalog list computes price and sold out from active variants without loading variant rows", async () => {
  const companyId = await createCompany(true);
  const cheapRetired = await addProduct(companyId, "Casaca", [
    { attributes: { Talla: "S" }, price: 10, stock: 9, status: "inactive" },
    { attributes: { Talla: "M" }, price: 80, stock: 0 },
    { attributes: { Talla: "L" }, price: 80, stock: 0 },
  ]);
  const mixed = await addProduct(companyId, "Polo", [
    { attributes: { Talla: "S" }, price: 45, stock: 0 },
    { attributes: { Talla: "M" }, price: 49, stock: 2 },
  ]);
  const findMany = vi.spyOn(prisma.productVariant, "findMany");
  const page = await browse(companyId);
  expect(findMany).not.toHaveBeenCalled();
  findMany.mockRestore();
  expect(page.success && page.data.items).toEqual([
    expect.objectContaining({ id: mixed, soldOut: false, price: { kind: "from", amount: { amount: 45, currency: "PEN" } } }),
    expect.objectContaining({ id: cheapRetired, soldOut: true, price: { kind: "single", amount: { amount: 80, currency: "PEN" } } }),
  ]);
});

const idsOf = (page: Awaited<ReturnType<typeof browse>>) => (page.success ? page.data.items.map(({ id }) => id) : []);

test("each category count equals the number of products its filter returns and a hidden product is not counted", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const casacas = await addCategory(companyId, "Casacas");
  const [a, b, c] = [await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]), await addProduct(companyId, "Polo oversize", [{ price: 50, stock: 3 }]),
    await addProduct(companyId, "Casaca negra", [{ price: 90, stock: 1 }])];
  const hidden = await addProduct(companyId, "Polo oculto", [{ price: 45, stock: 3 }], { hidden: true });
  const dollars = await addProduct(companyId, "Polo en dólares", [{ price: 10, stock: 1 }], { currency: "USD" });
  const retired = await addProduct(companyId, "Polo retirado", [{ price: 10, stock: 1, status: "inactive" }]);
  for (const id of [a, b, hidden, dollars, retired]) await assign(companyId, id, [polos]);
  await assign(companyId, c, [casacas, polos]);

  const page = await browse(companyId);
  expect(page).toMatchObject({ success: true, data: { total: 3, categories: expect.arrayContaining([{ id: polos, name: "Polos", count: 3 }, { id: casacas, name: "Casacas", count: 1 }]) } });
  for (const { id, count } of page.success ? page.data.categories : []) {
    const filtered = await browse(companyId, null, 1, id);
    expect(idsOf(filtered)).toHaveLength(count);
  }
  expect(idsOf(await browse(companyId, null, 1, polos)).sort()).toEqual([a, b, c].sort());
  expect(idsOf(await browse(companyId, null, 1, polos))).not.toContain(hidden);
});

test("a category whose only product is hidden is not listed but its link shows the empty category", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const shown = await addCategory(companyId, "Casacas");
  const hidden = await addProduct(companyId, "Polo oculto", [{ price: 45, stock: 3 }], { hidden: true });
  const casaca = await addProduct(companyId, "Casaca", [{ price: 90, stock: 3 }]);
  await assign(companyId, hidden, [polos]);
  await assign(companyId, casaca, [shown]);
  const page = await browse(companyId, null, 1, polos);
  expect(page).toMatchObject({ success: true, data: { items: [], hasMore: false, categories: [{ id: shown, name: "Casacas", count: 1 }], active: { id: polos, name: "Polos", count: 0 } } });
});

test("filtering «Polos» with «casaca» returns no product outside «Polos»", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const casacas = await addCategory(companyId, "Casacas");
  const polo = await addProduct(companyId, "Polo casaca", [{ price: 45, stock: 3 }]);
  const casaca = await addProduct(companyId, "Casaca negra", [{ price: 90, stock: 3 }]);
  await assign(companyId, polo, [polos]);
  await assign(companyId, casaca, [casacas]);
  expect(idsOf(await browse(companyId, "casaca"))).toEqual([casaca, polo]);
  expect(idsOf(await browse(companyId, "casaca", 1, polos))).toEqual([polo]);
  expect(idsOf(await browse(companyId, "polo", 1, casacas))).toEqual([]);
});

test("a store without assigned categories returns no categories and the same page as before", async () => {
  const companyId = await createCompany(true);
  await addCategory(companyId, "Polos");
  const polo = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  expect(await browse(companyId)).toMatchObject({ success: true, data: { categories: [], active: null, hasMore: false, items: [{ id: polo }] } });
});

test("a store without categories gets an empty category list and shows no row", async () => {
  const companyId = await createCompany(true);
  await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  expect(await browse(companyId)).toMatchObject({ success: true, data: { total: 0, categories: [], active: null } });
});

test("company A's «Polos» never counts or returns a product of company B's «Polos»", async () => {
  const [a, b] = [await createCompany(true), await createCompany(true)];
  const polosA = await addCategory(a, "Polos");
  const polosB = await addCategory(b, "Polos");
  const productA = await addProduct(a, "Polo de A", [{ price: 45, stock: 3 }]);
  const productB = await addProduct(b, "Polo de B", [{ price: 45, stock: 3 }]);
  await assign(a, productA, [polosA]);
  await assign(b, productB, [polosB]);
  expect(await browse(a)).toMatchObject({ data: { total: 1, categories: [{ id: polosA, count: 1 }] } });
  expect(idsOf(await browse(a, null, 1, polosA))).toEqual([productA]);
  // B's category id is unknown inside A's store.
  const foreign = await catalogBrowse.browse({ search: null, page: 1, categoryId: polosB }, await storefront(a));
  expect(foreign).toEqual({ success: true, data: { kind: "unknown_category" } });
});

test("a deleted category answers unknown_category", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  await withTenantIsolation(companyId, async () => await prisma.productCategory.delete({ where: { companyId_id: { companyId, id: polos } } }));
  expect(await catalogBrowse.browse({ search: null, page: 1, categoryId: polos }, await storefront(companyId))).toEqual({ success: true, data: { kind: "unknown_category" } });
});

test("a link copied before a rename filters the same products and shows the new name", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const polo = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  await assign(companyId, polo, [polos]);
  await withTenantIsolation(companyId, async () => await prisma.productCategory.update({ where: { companyId_id: { companyId, id: polos } }, data: { name: "Camisetas", normalizedName: "camisetas" } }));
  expect(await browse(companyId, null, 1, polos)).toMatchObject({ success: true, data: { items: [{ id: polo }], active: { id: polos, name: "Camisetas", count: 1 } } });
});

test("the product page reads every category in position order in the same statement count", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const liquidacion = await addCategory(companyId, "Liquidación");
  const casacas = await addCategory(companyId, "Casacas");
  const polo = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  const bare = await addProduct(companyId, "Sin categoría", [{ price: 45, stock: 3 }]);
  await assign(companyId, polo, [liquidacion, polos, casacas]);
  const target = await storefront(companyId);
  const statements = async (id: string) => {
    const sent: string[] = [];
    const original = pg.Client.prototype.query;
    const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
      const first = args[0];
      const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text;
      if (text) sent.push(text);
      return (original as unknown as (...rest: unknown[]) => unknown).apply(this, args);
    } as never);
    try {
      const detail = await catalogBrowse.getProduct(id as ProductId, target);
      return { sent: sent.length, categories: detail.success && detail.data.kind === "found" ? detail.data.product.categories : "missing" };
    } finally { spy.mockRestore(); }
  };
  const withThree = await statements(polo);
  const withNone = await statements(bare);
  expect(withThree.categories).toEqual([{ id: liquidacion, name: "Liquidación" }, { id: polos, name: "Polos" }, { id: casacas, name: "Casacas" }]);
  expect(withNone.categories).toEqual([]);
  expect(withThree.sent).toBe(withNone.sent);
});

test("after renaming and deleting a category the product page shows the new name and the remaining ones", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const liquidacion = await addCategory(companyId, "Liquidación");
  const polo = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  await assign(companyId, polo, [polos, liquidacion]);
  const categoriesOf = async () => {
    const detail = await catalogBrowse.getProduct(polo, await storefront(companyId));
    return detail.success && detail.data.kind === "found" ? detail.data.product.categories : "missing";
  };
  await withTenantIsolation(companyId, async () => await prisma.productCategory.update({ where: { companyId_id: { companyId, id: polos } }, data: { name: "Polos y camisetas", normalizedName: "polos y camisetas" } }));
  expect(await categoriesOf()).toEqual([{ id: polos, name: "Polos y camisetas" }, { id: liquidacion, name: "Liquidación" }]);
  await withTenantIsolation(companyId, async () => await prisma.productCategory.delete({ where: { companyId_id: { companyId, id: polos } } }));
  expect(await categoriesOf()).toEqual([{ id: liquidacion, name: "Liquidación" }]);
});

test("the catalog index runs one statement more than before with a category filter", async () => {
  const companyId = await createCompany(true);
  const polos = await addCategory(companyId, "Polos");
  const polo = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  await assign(companyId, polo, [polos]);
  const target = await storefront(companyId);
  const sent: string[] = [];
  const original = pg.Client.prototype.query;
  const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text;
    if (text) sent.push(text);
    return (original as unknown as (...rest: unknown[]) => unknown).apply(this, args);
  } as never);
  try {
    await catalogBrowse.browse({ search: null, page: 1, categoryId: polos }, target);
  } finally { spy.mockRestore(); }
  // The page statement (with the filter inside it) and the counts statement; nothing else reads products.
  expect(sent.filter((text) => /"Product"/.test(text))).toHaveLength(2);
  expect(sent.filter((text) => /"ProductCategory"/.test(text))).toHaveLength(1);
});

test("a 40-character category name with an emoji lists in the row and shows on the product page", async () => {
  const companyId = await createCompany(true);
  const name = `${"a".repeat(39)}🌞`;
  expect([...name]).toHaveLength(40);
  const sunny = await addCategory(companyId, name);
  const polo = await addProduct(companyId, "Polo básico", [{ price: 45, stock: 3 }]);
  await assign(companyId, polo, [sunny]);
  expect(await browse(companyId)).toMatchObject({ success: true, data: { categories: [{ id: sunny, name, count: 1 }] } });
  const detail = await catalogBrowse.getProduct(polo, await storefront(companyId));
  expect(detail).toMatchObject({ success: true, data: { kind: "found", product: { categories: [{ id: sunny, name }] } } });
});

/** The sections statement as the browse runs it: inside the tenant, under the restricted role. */
const newestPerCategory = (companyId: string, categoryIds: readonly CategoryId[], currency: "PEN" | "USD" = "PEN") =>
  withTenantIsolation(companyId, () => products.listNewestPerCategory({ currency, categoryIds, perCategory: 4 }));

test("lists the 4 newest offered products of each requested category in the requested order", async () => {
  const companyId = await createCompany(true);
  const [vestidos, blusas] = [await addCategory(companyId, "Vestidos"), await addCategory(companyId, "Blusas")];
  const inVestidos: string[] = [];
  for (let index = 0; index < 6; index++) {
    const id = await addProduct(companyId, `Vestido ${index}`, [{ price: 50, stock: 1 }]);
    inVestidos.push(id);
    await assign(companyId, id, [vestidos]);
  }
  const inBlusas: string[] = [];
  for (let index = 0; index < 5; index++) {
    const id = await addProduct(companyId, `Blusa ${index}`, [{ price: 20 + index, stock: 0 }, { price: 40, stock: 0 }]);
    inBlusas.push(id);
    await assign(companyId, id, [blusas]);
  }
  const result = await newestPerCategory(companyId, [blusas, vestidos]);
  expect(result.success && [...result.data.keys()]).toEqual([blusas, vestidos]);
  expect(result.success && result.data.get(blusas)?.map(({ id }) => id)).toEqual(inBlusas.slice(1).reverse());
  expect(result.success && result.data.get(vestidos)?.map(({ id }) => id)).toEqual(inVestidos.slice(2).reverse());
  expect(result.success && result.data.get(blusas)?.[0]).toMatchObject({ name: "Blusa 4", price: { kind: "from", amount: { amount: 24 } }, soldOut: true, imageUrl: null });
  expect(await newestPerCategory(companyId, [])).toEqual({ success: true, data: new Map() });
});

test("leaves hidden, inactive, other-currency and variant-less products out of the sections", async () => {
  const companyId = await createCompany(true);
  const category = await addCategory(companyId, "Faldas");
  const kept = await addProduct(companyId, "Falda visible", [{ price: 30, stock: 1 }]);
  const others = [
    await addProduct(companyId, "Falda oculta", [{ price: 30, stock: 1 }], { hidden: true }),
    await addProduct(companyId, "Falda en dólares", [{ price: 30, stock: 1 }], { currency: "USD" }),
    await addProduct(companyId, "Falda con todas las variantes inactivas", [{ price: 30, stock: 1, status: "inactive" }]),
  ];
  const inactive = await addProduct(companyId, "Falda inactiva", [{ price: 30, stock: 1 }]);
  await withTenantIsolation(companyId, () => prisma.product.update({ where: { id: inactive }, data: { status: "inactive" } }));
  for (const id of [kept, inactive, ...others]) await assign(companyId, id, [category]);
  const result = await newestPerCategory(companyId, [category]);
  expect(result.success && result.data.get(category)?.map(({ id }) => id)).toEqual([kept]);
});

test("lists a product in two categories in both sections", async () => {
  const companyId = await createCompany(true);
  const [faldas, vestidos] = [await addCategory(companyId, "Faldas"), await addCategory(companyId, "Vestidos")];
  const both = await addProduct(companyId, "Conjunto", [{ price: 80, stock: 1 }]);
  await assign(companyId, both, [faldas, vestidos]);
  const result = await newestPerCategory(companyId, [faldas, vestidos]);
  expect(result.success && result.data.get(faldas)?.map(({ id }) => id)).toEqual([both]);
  expect(result.success && result.data.get(vestidos)?.map(({ id }) => id)).toEqual([both]);
});

test("the browse returns the sections of the bare first page only for a caller that wants them", async () => {
  const companyId = await createCompany(true);
  const [faldas, vestidos] = [await addCategory(companyId, "Faldas"), await addCategory(companyId, "Vestidos")];
  for (const category of [faldas, vestidos]) for (let index = 0; index < 4; index++) await assign(companyId, await addProduct(companyId, `Producto ${index}`, [{ price: 10, stock: 1 }]), [category]);
  const input = { search: null, page: 1, categoryId: null };
  const wanted = await catalogBrowse.browse(input, await storefront(companyId), async () => true);
  expect(wanted.success && wanted.data.kind === "page" && wanted.data.sections?.map(({ category }) => category.name)).toEqual(["Faldas", "Vestidos"]);
  const all = await catalogBrowse.browse({ ...input, all: true }, await storefront(companyId), async () => true);
  expect(all).toMatchObject({ success: true, data: { sections: null } });
  const plain = await catalogBrowse.browse(input, await storefront(companyId));
  expect(plain).toMatchObject({ success: true, data: { sections: null } });
});
