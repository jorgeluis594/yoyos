import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { productEditing } from "@core/src/features/products/product-editing";
import { productCategories } from "@core/src/features/products/product-categories";
import type { CategoryDraft, CategoryName } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller } from "@core/tests/support/test-seller";

const companyA = randomUUID();
const companyB = randomUUID();
const inCompany = <T>(id: string, work: () => Promise<T>) => withTenantIsolation(id, work);
const named = (...names: string[]): CategoryDraft => names.map((name) => ({ kind: "named", name: name as CategoryName }));

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyA, companyB]) await inCompany(id, async () => await createTestCompanyWithSeller({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [companyA, companyB]) await inCompany(id, async () => {
    await deleteSeededProducts();
    await prisma.productCategory.deleteMany();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await deleteTestSeller();
    await prisma.company.deleteMany({ where: { id } });
  });
});

const newProduct = (categories?: CategoryDraft) => ({
  id: randomUUID() as ProductId, name: "Polo", currency: "PEN" as const, photoIds: [], options: [], variants: [{ values: [], salePrice: 20 }] as const,
  ...categories === undefined ? {} : { categories },
});
const namesOf = async (productId: string) => (await prisma.productCategoryAssignment.findMany({ where: { productId }, orderBy: { position: "asc" }, include: { category: true } })).map((row) => row.category.name);
async function form(productId: ProductId) {
  const detail = await productEditing.get(productId);
  if (!detail.success || !detail.data) throw new Error("product not found");
  const { product } = detail.data;
  return { productId, structureVersion: product.structureVersion, name: product.name, description: null, options: [],
    variants: product.variants.map((variant) => ({ id: variant.id, sku: null, salePrice: variant.salePrice.amount, purchasePrice: null })), newVariants: [], deletedVariantIds: [] };
}
const wipe = async () => { await deleteSeededProducts(); await prisma.productCategory.deleteMany(); };

test("creating a product with two new categories creates them and assigns them in order", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const input = newProduct(named("Polos", "Liquidación"));
    const created = await productEditing.create(input, testSeller());
    expect(created.success).toBe(true);
    expect(await namesOf(input.id)).toEqual(["Polos", "Liquidación"]);
    const detail = await productEditing.get(input.id);
    expect(detail.success && detail.data?.categories.map((category) => category.name)).toEqual(["Polos", "Liquidación"]);
  });
});

test("a save without categories keeps the stored categories and does not change structureVersion", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const input = newProduct(named("Polos"));
    await productEditing.create(input, testSeller());
    const base = await form(input.id);
    const saved = await productEditing.save({ ...base, name: "Polo nuevo" }, testSeller());
    expect(saved.success).toBe(true);
    expect(await namesOf(input.id)).toEqual(["Polos"]);
    const before = await prisma.product.findUniqueOrThrow({ where: { companyId_id: { companyId: companyA, id: input.id } } });
    const noChange = await productEditing.save({ ...await form(input.id), categories: named("polos", "Casacas") }, testSeller());
    expect(noChange.success).toBe(true);
    const after = await prisma.product.findUniqueOrThrow({ where: { companyId_id: { companyId: companyA, id: input.id } } });
    expect(after.structureVersion).toBe(before.structureVersion);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(await namesOf(input.id)).toEqual(["Polos", "Casacas"]);
  });
});

test("a save that only changes categories never answers PRODUCT_CHANGED to another open form", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const input = newProduct();
    await productEditing.create(input, testSeller());
    const stale = await form(input.id);
    expect((await productEditing.save({ ...stale, categories: named("Polos") }, testSeller())).success).toBe(true);
    expect((await productEditing.save({ ...stale, name: "Otro" }, testSeller())).success).toBe(true);
    expect(await namesOf(input.id)).toEqual(["Polos"]);
  });
});

test("a rejected save creates no category", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const input = newProduct();
    await productEditing.create(input, testSeller());
    const rejected = await productEditing.save({ ...await form(input.id), name: " ", categories: named("Fantasma") }, testSeller());
    expect(rejected).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
    expect(await prisma.productCategory.count()).toBe(0);
  });
});

test("a save above ten categories, or one whose entries are all new names at the company limit, is rejected with the typed issue", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const input = newProduct();
    await productEditing.create(input, testSeller());
    const base = await form(input.id);
    const many = await productEditing.save({ ...base, categories: named(...Array.from({ length: 11 }, (_, n) => `C${n}`)) }, testSeller());
    expect(many).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [expect.objectContaining({ field: "categories", reason: "TOO_MANY_CATEGORIES", maximum: 10 })] } });
    await prisma.productCategory.createMany({ data: Array.from({ length: 100 }, (_, n) => ({ id: randomUUID(), name: `L${n}`, normalizedName: `l${n}` })) });
    const full = await productEditing.save({ ...base, categories: named("Una más") }, testSeller());
    expect(full).toMatchObject({ success: false, error: { issues: [expect.objectContaining({ reason: "CATEGORY_LIMIT_REACHED", maximum: 100 })] } });
    expect(await prisma.productCategory.count()).toBe(100);
    expect(await namesOf(input.id)).toEqual([]);
    const reuse = await productEditing.save({ ...base, categories: named("l5") }, testSeller());
    expect(reuse.success).toBe(true);
    expect(await namesOf(input.id)).toEqual(["L5"]);
  });
});

test("two saves creating the same new name in two products end with one category", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const [first, second] = [newProduct(), newProduct()];
    await productEditing.create(first, testSeller());
    await productEditing.create(second, testSeller());
    const [a, b] = await Promise.all([
      withTenantIsolation(companyA, async () => productEditing.save({ ...await form(first.id), categories: named("Polos") }, testSeller())),
      withTenantIsolation(companyA, async () => productEditing.save({ ...await form(second.id), categories: named("polos") }, testSeller())),
    ]);
    expect(a.success && b.success).toBe(true);
    expect(await prisma.productCategory.count()).toBe(1);
    expect(await namesOf(first.id)).toHaveLength(1);
    expect(await namesOf(second.id)).toHaveLength(1);
  });
});

test("a draft id of another company is skipped and its category is never read", async () => {
  const foreign = await inCompany(companyB, async () => {
    const result = await productCategories.create({ name: "Ajena" }, testSeller());
    if (!result.success) throw new Error("setup failed");
    return result.data.category;
  });
  await inCompany(companyA, async () => {
    await wipe();
    const input = newProduct();
    await productEditing.create(input, testSeller());
    const saved = await productEditing.save({ ...await form(input.id), categories: [{ kind: "existing", id: foreign.id }] }, testSeller());
    expect(saved.success).toBe(true);
    expect(await namesOf(input.id)).toEqual([]);
  });
  await inCompany(companyA, async () => { await seedProduct({}); });
});
