import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { err } from "@shared/functional";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { editProductForAssistant } from "@core/src/features/products/application/edit-product-for-assistant";
import { productAssistantEdit, productAssistantEditDependencies } from "@core/src/features/products/product-assistant-edit";
import { deleteSeededProducts, seedProduct, type SeededProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller } from "@core/tests/support/test-seller";
import { mainStock } from "@core/tests/support/main-stock";

const company = randomUUID();
const other = randomUUID();
const images = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as ImageId[];
const categories = { blusas: randomUUID(), faldas: randomUUID() };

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

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [company, other]) await withTenantIsolation(id, async () => await createTestCompanyWithSeller({ data: { id, name: id, country: "PE" } }));
  await withTenantIsolation(company, async () => {
    for (const id of images) await prisma.image.create({ data: { id, storageKey: `images/${id}`, ...id === images[1] ? { sourceUrl: "https://cdn.example.test/polo-2.jpg" } : {} } });
    await prisma.productCategory.create({ data: { id: categories.blusas, name: "Blusas", normalizedName: "blusas" } });
    await prisma.productCategory.create({ data: { id: categories.faldas, name: "Faldas", normalizedName: "faldas" } });
  });
});

afterAll(async () => {
  for (const id of [company, other]) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.productCategoryAssignment.deleteMany({});
    await prisma.productCategory.deleteMany({});
    await prisma.productPhoto.deleteMany({});
    await prisma.image.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await deleteTestSeller();
    await prisma.company.deleteMany({ where: { id } });
  });
  await systemPrisma.$disconnect();
  (pg.Client.prototype as unknown as { query: unknown }).query = originalQuery;
});

function polo(): Promise<SeededProduct> {
  return withTenantIsolation(company, () => seedProduct({
    name: "Polo", description: "Algodón", photoIds: images.slice(0, 3),
    variants: [
      { attributes: { Talla: "M" }, sku: `POLO-M-${randomUUID().slice(0, 6)}`, salePrice: 50, purchasePrice: 20, stock: 4 },
      { attributes: { Talla: "L" }, salePrice: 12, stock: 1, status: "inactive" },
    ],
  }));
}

const asCompany = <T>(work: () => Promise<T>) => withTenantIsolation(company, work);
const patch = { name: "Polo premium", priceCents: 5990, photos: { mode: "replace" as const, entries: [{ kind: "existing" as const, imageId: images[2]! }, { kind: "new" as const, imageId: images[3]! }] }, categoryNames: ["blusas"] };

test("edits name, price and photos through saveProduct without touching a stock sold meanwhile", async () => {
  const seeded = await polo();
  const productId = seeded.productId as ProductId;
  await asCompany(async () => {
    const base = productAssistantEditDependencies(productId, testSeller(), await mainStock());
    // A sale lands after the edit locked the product and read its stock: the save must not write the stock it read.
    const deps = { ...base, lockProduct: async (id: ProductId) => {
      const locked = await base.lockProduct(id);
      await prisma.warehouseStock.updateMany({ where: { variantId: seeded.variantIds[0]! }, data: { quantity: 2n } });
      return locked;
    } };
    const edited = await withinTransaction(async () => editProductForAssistant({ productId, patch }, deps));
    expect(edited.success).toBe(true);
    if (!edited.success) return;
    expect(edited.data.before.name).toBe("Polo");
    expect(edited.data.after.name).toBe("Polo premium");
    expect(edited.data.afterCategories).toEqual(["Blusas"]);
    expect(edited.data.after.photoIds).toEqual([images[2], images[3]]);
    const stored = await prisma.productVariant.findMany({ where: { productId }, include: { stocks: true }, orderBy: { id: "asc" } });
    const byId = new Map(stored.map((row) => [row.id, row] as const));
    expect(Number(byId.get(seeded.variantIds[0]!)!.salePrice)).toBe(59.9);
    expect(Number(byId.get(seeded.variantIds[1]!)!.salePrice)).toBe(12);
    expect(byId.get(seeded.variantIds[0]!)!.stocks[0]?.quantity).toBe(2n);
    expect(byId.get(seeded.variantIds[1]!)!.stocks[0]?.quantity).toBe(1n);
    expect((await prisma.productPhoto.findMany({ where: { productId }, orderBy: { position: "asc" } })).map((photo) => photo.imageId)).toEqual([images[2], images[3]]);
  });
});

test("an assistant edit that removes a chosen photo clears the choice of its variants", async () => {
  const seeded = await asCompany(() => seedProduct({
    name: "Polo", photoIds: images.slice(0, 3),
    variants: [{ attributes: { Talla: "M" }, salePrice: 50, photoId: images[0]! }, { attributes: { Talla: "L" }, salePrice: 50, photoId: images[2]! }, { attributes: { Talla: "S" }, salePrice: 50 }],
  }));
  const productId = seeded.productId as ProductId;
  await asCompany(async () => {
    const edited = await withinTransaction(async () => editProductForAssistant({ productId, patch: { photos: { mode: "replace", entries: [{ kind: "existing", imageId: images[1]! }, { kind: "existing", imageId: images[2]! }] } } }, productAssistantEditDependencies(productId, testSeller(), await mainStock())));
    expect(edited.success).toBe(true);
    const stored = await prisma.productVariant.findMany({ where: { productId }, select: { id: true, photoId: true } });
    expect(Object.fromEntries(stored.map((row) => [row.id, row.photoId]))).toEqual({ [seeded.variantIds[0]!]: null, [seeded.variantIds[1]!]: images[2], [seeded.variantIds[2]!]: null });
    expect((await prisma.productPhoto.findMany({ where: { productId }, orderBy: { position: "asc" } })).map((photo) => photo.imageId)).toEqual([images[1], images[2]]);
  });
});

test("rolls back the edit when the caller's transaction fails after it", async () => {
  const seeded = await polo();
  const productId = seeded.productId as ProductId;
  await asCompany(async () => {
    const outcome = await withinTransaction(async () => {
      const edited = await productAssistantEdit.edit({ productId, patch: { name: "Nunca", categoryNames: ["faldas"] } }, testSeller(), await mainStock());
      expect(edited.success).toBe(true);
      return err({ code: "AUDIT_FAILED", message: "audit failed" });
    });
    expect(outcome.success).toBe(false);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).name).toBe("Polo");
    expect(await prisma.productCategoryAssignment.count({ where: { productId } })).toBe(0);
  });
});

// Measured 32 (name, price, one photo) and 34 (with categories); the design ceiling is 36. A later change that adds a statement must be deliberate.
test("an edit with name, price and photos runs at most 32 statements under the product lock (ceiling 36)", async () => {
  const seeded = await polo();
  const productId = seeded.productId as ProductId;
  const stock = await asCompany(() => mainStock());
  const measured = await asCompany(() => countedStatements(() => withinTransaction(async () => productAssistantEdit.edit({
    productId, patch: { name: "Polo medido", priceCents: 6990, photos: { mode: "append", entries: [{ kind: "new", imageId: images[3]! }] } } }, testSeller(), stock))));
  expect(measured.result.success).toBe(true);
  expect(measured.statements.length, measured.statements.join("\n")).toBeLessThanOrEqual(32);
  const withCategories = await asCompany(() => countedStatements(() => withinTransaction(async () => productAssistantEdit.edit({
    productId, patch: { name: "Polo con categorías", priceCents: 7990, categoryNames: ["faldas", "blusas"] } }, testSeller(), stock))));
  expect(withCategories.result.success).toBe(true);
  expect(withCategories.statements.length, withCategories.statements.join("\n")).toBeLessThanOrEqual(34);
});

test("readForWrite lists the photos with storage key, source link and place, and answers null for another store's product", async () => {
  const seeded = await polo();
  const productId = seeded.productId as ProductId;
  const read = await asCompany(() => productAssistantEdit.readForWrite(productId));
  expect(read).toEqual({ success: true, data: { categories: [], photos: [
    { imageId: images[0], storageKey: `images/${images[0]}`, sourceUrl: null, placement: { kind: "general", position: 0 } },
    { imageId: images[1], storageKey: `images/${images[1]}`, sourceUrl: "https://cdn.example.test/polo-2.jpg", placement: { kind: "general", position: 1 } },
    { imageId: images[2], storageKey: `images/${images[2]}`, sourceUrl: null, placement: { kind: "general", position: 2 } },
  ] } });
  expect(await withTenantIsolation(other, () => productAssistantEdit.readForWrite(productId))).toEqual({ success: true, data: null });
});

test("refuses a price below a stored volume price naming the variant and writes nothing", async () => {
  const seeded = await withTenantIsolation(company, () => seedProduct({ name: "Taza", variants: [
    { attributes: { Color: "Rojo" }, salePrice: 50, volumePrices: [{ minQuantity: 6, unitPrice: 45 }] }, { attributes: { Color: "Azul" }, salePrice: 50 }] }));
  const productId = seeded.productId as ProductId;
  await asCompany(async () => {
    const edited = await withinTransaction(async () => productAssistantEdit.edit({ productId, patch: { priceCents: 4000 } }, testSeller(), await mainStock()));
    expect(edited).toMatchObject({ success: false, error: { code: "ASSISTANT_INVALID", issues: [{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", variantIndex: expect.any(Number) }] } });
    if (!edited.success && edited.error.code === "ASSISTANT_INVALID") expect(edited.error.issues[0]!.variantValues).toEqual(["Rojo"]);
    const prechecked = await productAssistantEdit.precheck({ productId, patch: { priceCents: 4000 } }, (await mainStock()).scope);
    expect(prechecked).toMatchObject({ success: true, data: [{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" }] });
    expect(Number((await prisma.productVariant.findFirstOrThrow({ where: { productId, sku: null }, orderBy: { id: "asc" } })).salePrice)).toBe(50);
  });
});
