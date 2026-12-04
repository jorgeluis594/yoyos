import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { products } from "@core/src/features/products/composition";
import { deleteSeededProducts, seedProduct, type SeedProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CategoryId } from "@core/src/features/products/domain/category";

const store = randomUUID();
const otherStore = randomUUID();

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [store, otherStore]) await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [store, otherStore]) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.company.deleteMany({ where: { id } });
  });
});

const inStore = <T>(work: () => Promise<T>) => withTenantIsolation(store, work);
const seed = (product: SeedProduct, company = store) => withTenantIsolation(company, () => seedProduct(product));
const pid = (seeded: { productId: string }) => seeded.productId as ProductId;
const unwrap = <T>(result: { success: true; data: T } | { success: false; error: { code: string } }): T => {
  if (!result.success) throw new Error(`failed: ${result.error.code}`);
  return result.data;
};

/** Three sizes with three colors, created newest-last, so positions and creation order are both known. */
async function clothes(name: string, extra: Partial<SeedProduct> = {}, tag = randomUUID().slice(0, 6)) {
  return seed({ name, options: [{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Rojo", "Azul"] }],
    variants: [
      { attributes: { Talla: "L", Color: "Azul" }, sku: `${tag}-L-AZ`, salePrice: 40, stock: 3 },
      { attributes: { Talla: "S", Color: "Azul" }, sku: `${tag}-S-AZ`, salePrice: 30, stock: 0 },
      { attributes: { Talla: "M", Color: "Rojo" }, sku: `${tag}-M-RO`, salePrice: 30, stock: 120 },
      { attributes: { Talla: "S", Color: "Rojo" }, sku: `${tag}-S-RO`, salePrice: 30, stock: 1, status: "inactive" },
    ], ...extra });
}

test("the reader sees each product with its active variants in saved order, its attributes by position, and nothing for an absent product", async () => {
  const tag = randomUUID().slice(0, 6);
  const polo = await clothes("Polo", {}, tag);
  const hidden = await seed({ name: "Oculto", hidden: true, variants: [{ salePrice: 5, stock: 2 }] });
  const absent = randomUUID() as ProductId;
  const found = unwrap(await inStore(() => products.findProductsForReading([pid(polo), absent, pid(hidden), pid(polo)])));
  expect(found.map((product) => product.productId)).toEqual([pid(polo), pid(hidden)]);
  const [first, second] = found;
  expect(first).toMatchObject({ name: "Polo", hidden: false, sellable: true,
    attributes: [{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Rojo", "Azul"] }] });
  // Variants follow the saved value positions of the first option, then the second.
  expect(first!.variants.map((variant) => variant.sku)).toEqual([`${tag}-S-AZ`, `${tag}-M-RO`, `${tag}-L-AZ`]);
  expect(first!.variants[0]).toMatchObject({ productName: "Polo", unitPrice: { amount: 30, currency: "PEN" }, variantAttributes: { Talla: "S", Color: "Azul" } });
  expect(second).toMatchObject({ name: "Oculto", hidden: true, sellable: false, variants: [], attributes: [] });
  expect(unwrap(await inStore(() => products.findProductsForReading([])))).toEqual([]);
});

test("a product of another company is absent from the reader", async () => {
  const mine = await clothes("Mio");
  const theirs = await seed({ name: "Ajeno", variants: [{ salePrice: 5, stock: 1 }] }, otherStore);
  const found = unwrap(await inStore(() => products.findProductsForReading([pid(mine), pid(theirs)])));
  expect(found.map((product) => product.productId)).toEqual([pid(mine)]);
});

test("a product without options is sellable with empty attributes", async () => {
  const plain = await seed({ name: "Sin opciones", variants: [{ salePrice: 12.5, stock: 1, sku: "PLAIN" }] });
  const [product] = unwrap(await inStore(() => products.findProductsForReading([pid(plain)])));
  expect(product).toMatchObject({ sellable: true, attributes: [], variants: [{ sku: "PLAIN", unitPrice: { amount: 12.5 }, variantAttributes: {} }] });
});

test("the catalog lists the offered products of the company currency, newest first, with their price kind and sold-out state", async () => {
  const shop = randomUUID();
  await withTenantIsolation(shop, async () => await prisma.company.create({ data: { id: shop, name: shop, country: "PE" } }));
  try {
    const at = <T>(work: () => Promise<T>) => withTenantIsolation(shop, work);
    const base = new Date("2026-03-01T00:00:00Z");
    const at2 = (seconds: number) => new Date(base.getTime() + seconds * 1000);
    const polo = await at(() => seedProduct({ name: "Polo Ñandú", createdAt: at2(1), options: [{ name: "Talla", values: ["S", "M"] }],
      variants: [{ attributes: { Talla: "S" }, salePrice: 20, stock: 0 }, { attributes: { Talla: "M" }, salePrice: 30, stock: 2 }] }));
    const soldOut = await at(() => seedProduct({ name: "Agotada", createdAt: at2(2), variants: [{ salePrice: 15, stock: 0 }] }));
    const single = await at(() => seedProduct({ name: "Gorra", createdAt: at2(3), variants: [{ salePrice: 9.9, stock: 5 }] }));
    await at(() => seedProduct({ name: "Oculta", createdAt: at2(4), hidden: true, variants: [{ salePrice: 1, stock: 1 }] }));
    await at(() => seedProduct({ name: "Dolares", createdAt: at2(6), currency: "USD", variants: [{ salePrice: 1, stock: 1 }] }));
    await at(() => seedProduct({ name: "Sin activas", createdAt: at2(7), variants: [{ salePrice: 1, stock: 1, status: "inactive" }] }));
    const criteria = { currency: "PEN" as const, search: null, categoryId: null, offset: 0, limit: 20 };
    const page = unwrap(await at(() => products.listForCatalog(criteria)));
    expect(page.hasMore).toBe(false);
    expect(page.items.map((item) => item.name)).toEqual(["Gorra", "Agotada", "Polo Ñandú"]);
    expect(page.items).toEqual([
      { id: pid(single), name: "Gorra", imageUrl: null, soldOut: false, price: { kind: "single", amount: { amount: 9.9, currency: "PEN" } } },
      { id: pid(soldOut), name: "Agotada", imageUrl: null, soldOut: true, price: { kind: "single", amount: { amount: 15, currency: "PEN" } } },
      { id: pid(polo), name: "Polo Ñandú", imageUrl: null, soldOut: false, price: { kind: "from", amount: { amount: 20, currency: "PEN" } } },
    ]);
    const dollars = unwrap(await at(() => products.listForCatalog({ ...criteria, currency: "USD" })));
    expect(dollars.items.map((item) => item.name)).toEqual(["Dolares"]);
    const searched = unwrap(await at(() => products.listForCatalog({ ...criteria, search: "NANDU" })));
    expect(searched.items.map((item) => item.name)).toEqual(["Polo Ñandú"]);
    const wild = unwrap(await at(() => products.listForCatalog({ ...criteria, search: "%" })));
    expect(wild.items).toEqual([]);
    const firstPage = unwrap(await at(() => products.listForCatalog({ ...criteria, limit: 2 })));
    expect(firstPage).toMatchObject({ hasMore: true, items: [{ name: "Gorra" }, { name: "Agotada" }] });
    const secondPage = unwrap(await at(() => products.listForCatalog({ ...criteria, limit: 2, offset: 2 })));
    expect(secondPage).toMatchObject({ hasMore: false, items: [{ name: "Polo Ñandú" }] });
    const exact = unwrap(await at(() => products.listForCatalog({ ...criteria, limit: 3 })));
    expect(exact.hasMore).toBe(false);
  } finally {
    await withTenantIsolation(shop, async () => {
      await deleteSeededProducts();
      await prisma.company.deleteMany({ where: { id: shop } });
    });
  }
});

test("the catalog detail hides what the buyer must not see, caps the quantity at 99 and keeps only the values an active variant uses", async () => {
  const tag = randomUUID().slice(0, 6);
  const polo = await clothes("Detalle", { description: "Algodon peruano" }, tag);
  const found = unwrap(await inStore(() => products.findForCatalog(pid(polo), "PEN")));
  expect(found).not.toBeNull();
  expect(found).toMatchObject({ id: pid(polo), name: "Detalle", description: "Algodon peruano", photoUrls: [], mainCategory: null, soldOut: false, price: { kind: "from", amount: { amount: 30, currency: "PEN" } } });
  expect(found!.attributes).toEqual([{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Rojo", "Azul"] }]);
  expect(found!.variants.map((variant) => [variant.attributes, variant.price.amount, variant.maxQuantity]).sort((a, b) => (a[2] as number) - (b[2] as number))).toEqual([
    [{ Talla: "S", Color: "Azul" }, 30, 0], [{ Talla: "L", Color: "Azul" }, 40, 3], [{ Talla: "M", Color: "Rojo" }, 30, 99],
  ]);
  expect(JSON.stringify(found)).not.toContain(tag);
  expect(unwrap(await inStore(() => products.findForCatalog(pid(polo), "USD")))).toBeNull();
  expect(unwrap(await inStore(() => products.findForCatalog(randomUUID() as ProductId, "PEN")))).toBeNull();
  const hidden = await seed({ name: "Oculto", hidden: true, variants: [{ salePrice: 5, stock: 1 }] });
  expect(unwrap(await inStore(() => products.findForCatalog(pid(hidden), "PEN")))).toBeNull();
});

test("the catalog detail is sold out when no variant has stock, and a single price when every variant costs the same", async () => {
  const sold = await seed({ name: "Sin stock", options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" }, salePrice: 10, stock: 0 }, { attributes: { Talla: "M" }, salePrice: 10, stock: 0 }] });
  const found = unwrap(await inStore(() => products.findForCatalog(pid(sold), "PEN")));
  expect(found).toMatchObject({ soldOut: true, price: { kind: "single", amount: { amount: 10 } } });
  const other = await seed({ name: "Ajeno", variants: [{ salePrice: 5, stock: 1 }] }, otherStore);
  expect(unwrap(await inStore(() => products.findForCatalog(pid(other), "PEN")))).toBeNull();
});

test("the catalog categories answer the total of offered products and no category when none is assigned", async () => {
  const shop = randomUUID();
  await withTenantIsolation(shop, async () => await prisma.company.create({ data: { id: shop, name: shop, country: "PE" } }));
  try {
    await withTenantIsolation(shop, () => seedProduct({ name: "Uno", variants: [{ salePrice: 5, stock: 1 }] }));
    await withTenantIsolation(shop, () => seedProduct({ name: "Dos", hidden: true, variants: [{ salePrice: 5, stock: 1 }] }));
    const result = unwrap(await withTenantIsolation(shop, () => products.listCatalogCategories({ currency: "PEN", requestedId: null })));
    // A store without categories has no total to show: the catalog skips the count.
    expect(result).toEqual({ total: 0, categories: [], requested: null });
    const uno = await withTenantIsolation(shop, async () => (await prisma.product.findFirstOrThrow({ where: { name: "Uno" } })).id);
    const dos = await withTenantIsolation(shop, async () => (await prisma.product.findFirstOrThrow({ where: { name: "Dos" } })).id);
    const [full, empty] = [randomUUID(), randomUUID()];
    await withTenantIsolation(shop, async () => {
      await prisma.productCategory.createMany({ data: [{ id: full, name: "Polos", normalizedName: "polos" }, { id: empty, name: "Vacia", normalizedName: "vacia" }] });
      await prisma.productCategoryAssignment.createMany({ data: [{ productId: uno, categoryId: full, position: 0 }, { productId: dos, categoryId: empty, position: 0 }] });
    });
    const withCategories = unwrap(await withTenantIsolation(shop, () => products.listCatalogCategories({ currency: "PEN", requestedId: empty as CategoryId })));
    expect(withCategories).toEqual({ total: 1, categories: [{ id: full, name: "Polos", count: 1 }], requested: { id: empty, name: "Vacia", count: 0 } });
    const missing = unwrap(await withTenantIsolation(shop, () => products.listCatalogCategories({ currency: "PEN", requestedId: randomUUID() as CategoryId })));
    expect(missing.requested).toBeNull();
  } finally {
    await withTenantIsolation(shop, async () => {
      await deleteSeededProducts();
      await prisma.productCategory.deleteMany();
      await prisma.company.deleteMany({ where: { id: shop } });
    });
  }
});

test("variant photos are empty for no variants and absent for variants whose product has no photo", async () => {
  const polo = await clothes("Sin foto");
  expect(unwrap(await inStore(() => products.findVariantPhotos([])))).toEqual(new Map());
  expect(unwrap(await inStore(() => products.findVariantPhotos([polo.variantIds[0] as VariantId, randomUUID() as VariantId])))).toEqual(new Map());
});
