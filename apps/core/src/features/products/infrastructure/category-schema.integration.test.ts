import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { normalizeCategoryName } from "@core/src/features/products/domain/category";

const companyA = randomUUID();
const companyB = randomUUID();

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.productCategory.deleteMany();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
});

const category = (name: string) => ({ id: randomUUID(), name, normalizedName: normalizeCategoryName(name) });

test("rejects a second category with the same normalized name in one company and accepts it in another", async () => {
  await withTenantIsolation(companyA, async () => {
    await prisma.productCategory.create({ data: category("Polos") });
    await expect(prisma.productCategory.create({ data: category("pólos ") })).rejects.toThrow(/ProductCategory_companyId_normalizedName_key|Unique constraint/);
  });
  await withTenantIsolation(companyB, async () => {
    await prisma.productCategory.create({ data: category("Polos") });
    expect(await prisma.productCategory.count()).toBe(1);
  });
});

test("rejects an assignment that links a product of one company with a category of another", async () => {
  const mine = await withTenantIsolation(companyA, async () => await seedProduct({ variants: [{ stock: 1 }] }));
  const foreignCategory = category("Ajena");
  await withTenantIsolation(companyB, async () => { await prisma.productCategory.create({ data: foreignCategory }); });
  await withTenantIsolation(companyA, async () => {
    await expect(prisma.productCategoryAssignment.create({ data: { productId: mine.productId, categoryId: foreignCategory.id, position: 0 } })).rejects.toThrow(/ProductCategoryAssignment_companyId_categoryId_fkey|Foreign key/);
    expect(await prisma.productCategoryAssignment.count()).toBe(0);
  });
});

test("deleting a category removes its assignments and keeps the products", async () => {
  await withTenantIsolation(companyA, async () => {
    const products = [await seedProduct({ variants: [{ stock: 1 }] }), await seedProduct({ variants: [{ stock: 1 }] })];
    const doomed = category("Liquidación");
    const kept = category("Ofertas");
    await prisma.productCategory.createMany({ data: [doomed, kept] });
    await prisma.productCategoryAssignment.createMany({ data: products.flatMap((product) => [
      { productId: product.productId, categoryId: doomed.id, position: 0 },
      { productId: product.productId, categoryId: kept.id, position: 1 },
    ]) });
    await prisma.productCategory.delete({ where: { companyId_id: { companyId: companyA, id: doomed.id } } });
    const remaining = await prisma.productCategoryAssignment.findMany({ where: { productId: { in: products.map((product) => product.productId) } }, orderBy: { position: "asc" } });
    expect(remaining.map((row) => [row.categoryId, row.position])).toEqual([[kept.id, 1], [kept.id, 1]]);
    expect(await prisma.product.count({ where: { id: { in: products.map((product) => product.productId) } } })).toBe(2);
  });
});

test("a product cannot hold the same category twice or more than ten positions", async () => {
  await withTenantIsolation(companyA, async () => {
    const { productId } = await seedProduct({ variants: [{ stock: 1 }] });
    const categories = Array.from({ length: 11 }, (_, index) => category(`Tope ${index}`));
    await prisma.productCategory.createMany({ data: categories });
    await prisma.productCategoryAssignment.create({ data: { productId, categoryId: categories[0].id, position: 0 } });
    await expect(prisma.productCategoryAssignment.create({ data: { productId, categoryId: categories[0].id, position: 1 } })).rejects.toThrow(/ProductCategoryAssignment_companyId_productId_categoryId_key|Unique constraint/);
    await expect(prisma.productCategoryAssignment.create({ data: { productId, categoryId: categories[1].id, position: 0 } })).rejects.toThrow(/Unique constraint/);
    for (let position = 1; position < 10; position += 1) await prisma.productCategoryAssignment.create({ data: { productId, categoryId: categories[position].id, position } });
    await expect(prisma.productCategoryAssignment.create({ data: { productId, categoryId: categories[10].id, position: 10 } })).rejects.toThrow(/ProductCategoryAssignment_position_check|check constraint/);
  });
});

test("the tables enforce row level security with their company policy", async () => {
  const rows = await withTenantIsolation(companyA, async () => await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: number }[]>`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
      (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = c.relname AND p.policyname = CASE c.relname WHEN 'ProductCategory' THEN 'product_category_company_isolation' ELSE 'product_category_assignment_company_isolation' END) AS policies
    FROM pg_class c WHERE c.relname IN ('ProductCategory', 'ProductCategoryAssignment') ORDER BY c.relname`);
  expect(rows).toEqual([
    { relname: "ProductCategory", relrowsecurity: true, relforcerowsecurity: true, policies: 1 },
    { relname: "ProductCategoryAssignment", relrowsecurity: true, relforcerowsecurity: true, policies: 1 },
  ]);
});
