import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { productRepository } from "@core/src/features/products/infrastructure/repository";
import { findOfferedVariants, findSellableVariants, findVariantPricing, searchSaleCatalog } from "@core/src/features/products/infrastructure/order-stock";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const companyA = randomUUID();
const companyB = randomUUID();

/** Every statement the pg driver sends, whichever pool client carries it. Test-only: production does not count statements. */
const sent: string[] = [];
let counting = false;
const originalQuery = pg.Client.prototype.query;
(pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown }).query = function (this: unknown, ...args: unknown[]) {
  const first = args[0];
  const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text;
  if (counting && text) sent.push(text);
  return (originalQuery as unknown as (...rest: unknown[]) => unknown).apply(this, args);
};
async function countedStatements<T>(work: () => Promise<T>): Promise<{ result: T; statements: string[] }> {
  sent.length = 0;
  counting = true;
  try {
    const result = await work();
    return { result, statements: sent.filter((text) => !/^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)\b/i.test(text) && !/set_config\('app\.company_id'/.test(text)) };
  } finally { counting = false; }
}
const tierStatements = (statements: readonly string[]) => statements.filter((text) => text.includes('"ProductVariantVolumePrice"'));

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
});

const tiers = [{ minQuantity: 50, unitPrice: 6 }, { minQuantity: 10, unitPrice: 8 }];
const polo = (extra: Parameters<typeof seedProduct>[0] = {}) => seedProduct({ name: "Polo básico", options: [{ name: "Talla", values: ["M"] }],
  variants: [{ attributes: { Talla: "M" }, salePrice: 10, stock: 5, volumePrices: tiers }], ...extra });

test("stores and reloads tiers sorted by minimum", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await polo();
    const read = await productRepository.get(seeded.productId as ProductId);
    expect(read.success && read.data?.variants[0].volumePrices).toEqual([
      { minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }, { minQuantity: 50, unitPrice: { amount: 6, currency: "PEN" } }]);
  });
});

test("a variant without tiers reloads an empty list", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await seedProduct({ name: "Sin tramos" });
    const read = await productRepository.get(seeded.productId as ProductId);
    expect(read.success && read.data?.variants[0].volumePrices).toEqual([]);
  });
});

test("the database refuses two tiers with the same minimum for one variant", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await polo();
    const duplicate = prisma.productVariantVolumePrice.create({ data: { productId: seeded.productId, variantId: seeded.variantIds[0], minQuantity: 10, unitPrice: 7 } });
    await expect(duplicate).rejects.toMatchObject({ code: "P2002" });
  });
});

test("the database refuses a tier with minimum 1, minimum 10,000 or price 0", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await polo();
    const insert = (minQuantity: number, unitPrice: number) => prisma.productVariantVolumePrice.create({ data: { productId: seeded.productId, variantId: seeded.variantIds[0], minQuantity, unitPrice } });
    await expect(insert(1, 5)).rejects.toThrow();
    await expect(insert(10_000, 5)).rejects.toThrow();
    await expect(insert(20, 0)).rejects.toThrow();
    await expect(insert(2, 0.01)).resolves.toBeTruthy();
  });
});

test("the database refuses a tier whose product is not the variant's product", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await polo();
    const other = await seedProduct({ name: "Otro" });
    await expect(prisma.productVariantVolumePrice.create({ data: { productId: other.productId, variantId: seeded.variantIds[0], minQuantity: 20, unitPrice: 5 } })).rejects.toThrow();
  });
});

test("deleting a variant deletes its tiers", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await seedProduct({ name: "Dos tallas", options: [{ name: "Talla", values: ["S", "M"] }], variants: [
      { attributes: { Talla: "S" }, volumePrices: tiers }, { attributes: { Talla: "M" }, volumePrices: tiers }] });
    await prisma.warehouseStock.deleteMany({ where: { variantId: seeded.variantIds[0] } });
    await prisma.productVariant.delete({ where: { id: seeded.variantIds[0] } });
    expect(await prisma.productVariantVolumePrice.count({ where: { variantId: seeded.variantIds[0] } })).toBe(0);
    expect(await prisma.productVariantVolumePrice.count({ where: { variantId: seeded.variantIds[1] } })).toBe(2);
  });
});

test("sellable, offered and sale catalog reads carry each variant's tiers", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await polo({ name: `Catálogo ${companyA.slice(0, 8)}` });
    const [variantId] = seeded.variantIds;
    const expected = [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }, { minQuantity: 50, unitPrice: { amount: 6, currency: "PEN" } }];
    const sellable = await findSellableVariants([variantId]);
    expect(sellable.success && sellable.data[0].volumePrices).toEqual(expected);
    const offered = await findOfferedVariants([variantId]);
    expect(offered.success && offered.data[0].volumePrices).toEqual(expected);
    const catalog = await searchSaleCatalog("", [variantId]);
    expect(catalog.success && catalog.data[0].variants[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
  });
});

test("the sale reads add exactly one statement for the tiers, whatever the number of variants", async () => {
  await withTenantIsolation(companyA, async () => {
    const small = await polo({ name: `Pocos ${companyA.slice(0, 8)}` });
    const many = await seedProduct({ name: `Muchos ${companyA.slice(0, 8)}`, options: [{ name: "Talla", values: Array.from({ length: 30 }, (_, index) => `T${index}`) }],
      variants: Array.from({ length: 30 }, (_, index) => ({ attributes: { Talla: `T${index}` }, volumePrices: tiers })) });
    for (const read of [
      (ids: string[]): Promise<unknown> => findSellableVariants(ids),
      (ids: string[]): Promise<unknown> => findOfferedVariants(ids),
      (ids: string[]): Promise<unknown> => searchSaleCatalog("", ids),
    ]) {
      const one = await countedStatements(() => read([...small.variantIds]));
      const thirty = await countedStatements(() => read([...many.variantIds]));
      expect(tierStatements(one.statements)).toHaveLength(1);
      expect(tierStatements(thirty.statements)).toHaveLength(1);
      expect(thirty.statements.length).toBe(one.statements.length);
    }
  });
});

test("product reads keep their statement count whatever the number of variants", async () => {
  await withTenantIsolation(companyA, async () => {
    const small = await polo();
    const many = await seedProduct({ name: "Muchos", options: [{ name: "Talla", values: Array.from({ length: 30 }, (_, index) => `T${index}`) }],
      variants: Array.from({ length: 30 }, (_, index) => ({ attributes: { Talla: `T${index}` }, volumePrices: tiers })) });
    const one = await countedStatements(() => productRepository.get(small.productId as ProductId));
    const thirty = await countedStatements(() => productRepository.get(many.productId as ProductId));
    expect(tierStatements(thirty.statements)).toHaveLength(1);
    expect(thirty.statements.length).toBe(one.statements.length);
  });
});

test("findVariantPricing reads sale price and tiers of an inactive variant", async () => {
  await withTenantIsolation(companyA, async () => {
    const seeded = await seedProduct({ name: "Inactiva", options: [{ name: "Talla", values: ["S", "M"] }], variants: [
      { attributes: { Talla: "S" }, salePrice: 12.5, status: "inactive", volumePrices: tiers }, { attributes: { Talla: "M" }, salePrice: 9 }] });
    const [inactive, plain] = seeded.variantIds as VariantId[];
    const pricing = await findVariantPricing([inactive, plain]);
    expect(pricing.success && Object.fromEntries(pricing.data)).toEqual({
      [inactive]: { salePrice: { amount: 12.5, currency: "PEN" }, volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }, { minQuantity: 50, unitPrice: { amount: 6, currency: "PEN" } }] },
      [plain]: { salePrice: { amount: 9, currency: "PEN" }, volumePrices: [] },
    });
  });
});

test("findVariantPricing issues exactly one statement for one and for one hundred ids, and skips missing variants", async () => {
  await withTenantIsolation(companyA, async () => {
    const many = await seedProduct({ name: "Cien", options: [{ name: "Talla", values: Array.from({ length: 100 }, (_, index) => `T${index}`) }],
      variants: Array.from({ length: 100 }, (_, index) => ({ attributes: { Talla: `T${index}` }, volumePrices: tiers })) });
    const ids = many.variantIds as VariantId[];
    const one = await countedStatements(() => findVariantPricing([ids[0]]));
    const hundred = await countedStatements(() => findVariantPricing([...ids, randomUUID() as VariantId]));
    expect(one.statements).toHaveLength(1);
    expect(hundred.statements).toHaveLength(1);
    expect(hundred.result.success && hundred.result.data.size).toBe(100);
    expect(await findVariantPricing([])).toMatchObject({ success: true, data: new Map() });
  });
});

test("company B cannot read company A's tiers through any read, nor write a tier for A's variant", async () => {
  const seeded = await withTenantIsolation(companyA, () => polo({ name: `Aislado ${companyA.slice(0, 8)}` }));
  const [variantId] = seeded.variantIds as VariantId[];
  await withTenantIsolation(companyB, async () => {
    const sellable = await findSellableVariants([variantId]);
    expect(sellable).toMatchObject({ success: true, data: [] });
    const catalog = await searchSaleCatalog("", [variantId]);
    expect(catalog).toMatchObject({ success: true, data: [] });
    expect(await productRepository.get(seeded.productId as ProductId)).toMatchObject({ success: true, data: null });
    expect(await prisma.productVariantVolumePrice.findMany({})).toEqual([]);
    await expect(prisma.productVariantVolumePrice.create({ data: { productId: seeded.productId, variantId, minQuantity: 20, unitPrice: 5 } })).rejects.toThrow();
    await expect(prisma.productVariantVolumePrice.create({ data: { companyId: companyA, productId: seeded.productId, variantId, minQuantity: 20, unitPrice: 5 } })).rejects.toThrow();
  });
  expect(await withTenantIsolation(companyA, async () => await prisma.productVariantVolumePrice.count({ where: { variantId } }))).toBe(2);
});

test("findVariantPricing of A's variant ids under B returns nothing", async () => {
  const seeded = await withTenantIsolation(companyA, () => polo());
  await withTenantIsolation(companyB, async () => {
    const pricing = await findVariantPricing(seeded.variantIds as VariantId[]);
    expect(pricing).toMatchObject({ success: true, data: new Map() });
  });
});
