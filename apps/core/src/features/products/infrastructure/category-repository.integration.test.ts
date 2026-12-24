import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { productCategories } from "@core/src/features/products/product-categories";
import { insertCategories } from "@core/src/features/products/infrastructure/category-repository";
import { normalizeCategoryName, type CategoryId, type CategoryName } from "@core/src/features/products/domain/category";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller } from "@core/tests/support/test-seller";

const companyA = randomUUID();
const companyB = randomUUID();
const inCompany = <T>(id: string, work: () => Promise<T>) => withTenantIsolation(id, work);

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

const created = async (name: string) => {
  const result = await productCategories.create({ name }, testSeller());
  if (!result.success) throw new Error(`create failed: ${result.error.code}`);
  return result.data.category;
};
const wipe = () => prisma.productCategory.deleteMany();

test("two simultaneous creates of «Polos» and «polos» end with one category returned to both", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const [first, second] = await Promise.all([productCategories.create({ name: "Polos" }, testSeller()), productCategories.create({ name: "polos" }, testSeller())]);
    expect(first.success && second.success).toBe(true);
    if (!first.success || !second.success) return;
    expect(first.data.category.id).toBe(second.data.category.id);
    expect([first.data.kind, second.data.kind].sort()).toEqual(["created", "existing"]);
    expect(await prisma.productCategory.count()).toBe(1);
  });
});

test("the list orders categories A–Z with counts over every product, hidden and inactive included", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const polos = await created("Polos");
    const abrigos = await created("Álbumes");
    await created("Casacas");
    const products = [
      await seedProduct({ variants: [{ stock: 1 }] }),
      await seedProduct({ hidden: true, variants: [{ stock: 1 }] }),
      await seedProduct({ variants: [{ stock: 0, status: "inactive" }] }),
    ];
    await prisma.productCategoryAssignment.createMany({ data: products.map((product) => ({ productId: product.productId, categoryId: polos.id, position: 0 })) });
    await prisma.productCategoryAssignment.create({ data: { productId: products[0]!.productId, categoryId: abrigos.id, position: 1 } });
    const listed = await productCategories.list();
    expect(listed.success && listed.data.map((row) => [row.name, row.productCount])).toEqual([["Álbumes", 1], ["Casacas", 0], ["Polos", 3]]);
  });
});

test("deleting «Liquidación» with 8 products reports 8 removed assignments and leaves the 8 products in their other categories", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const liquidacion = await created("Liquidación");
    const polos = await created("Polos");
    const products = [];
    for (let index = 0; index < 8; index += 1) products.push(await seedProduct({ variants: [{ stock: 1 }] }));
    await prisma.productCategoryAssignment.createMany({ data: products.flatMap((product) => [
      { productId: product.productId, categoryId: liquidacion.id, position: 0 }, { productId: product.productId, categoryId: polos.id, position: 1 }]) });
    expect(await productCategories.delete({ categoryId: liquidacion.id }, testSeller())).toEqual({ success: true, data: { existed: true, removedAssignments: 8 } });
    expect(await prisma.productCategory.count({ where: { id: liquidacion.id } })).toBe(0);
    expect(await prisma.productCategoryAssignment.count({ where: { categoryId: polos.id } })).toBe(8);
    expect(await prisma.product.count({ where: { id: { in: products.map((product) => product.productId) } } })).toBe(8);
    expect(await productCategories.delete({ categoryId: liquidacion.id }, testSeller())).toEqual({ success: true, data: { existed: false, removedAssignments: 0 } });
  });
});

test("renaming to another category's name answers that category's stored name and leaves both unchanged", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const polos = await created("Polos");
    const casacas = await created("Casacas");
    const result = await productCategories.rename({ categoryId: casacas.id, name: "pólos" }, testSeller());
    expect(result).toMatchObject({ success: false, error: { code: "CATEGORY_NAME_TAKEN", name: "Polos" } });
    const rows = await prisma.productCategory.findMany({ orderBy: { name: "asc" } });
    expect(rows.map((row) => [row.id, row.name])).toEqual([[casacas.id, "Casacas"], [polos.id, "Polos"]]);
  });
});

test("renaming keeps the category id and its assignments, and a case change of its own name is allowed", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const category = await created("polos");
    const { productId } = await seedProduct({ variants: [{ stock: 1 }] });
    await prisma.productCategoryAssignment.create({ data: { productId, categoryId: category.id, position: 0 } });
    expect(await productCategories.rename({ categoryId: category.id, name: "Polos" }, testSeller())).toEqual({ success: true, data: { id: category.id, name: "Polos" } });
    expect(await productCategories.rename({ categoryId: category.id, name: "Remeras" }, testSeller())).toMatchObject({ success: true });
    const row = await prisma.productCategory.findUniqueOrThrow({ where: { companyId_id: { companyId: companyA, id: category.id } } });
    expect([row.name, row.normalizedName]).toEqual(["Remeras", "remeras"]);
    expect(await prisma.productCategoryAssignment.count({ where: { categoryId: category.id, productId } })).toBe(1);
    expect(await productCategories.rename({ categoryId: randomUUID(), name: "Nada" }, testSeller())).toMatchObject({ success: false, error: { code: "CATEGORY_NOT_FOUND" } });
  });
});

test("the 101st create is rejected at the company limit", async () => {
  await inCompany(companyB, async () => {
    await wipe();
    await prisma.productCategory.createMany({ data: Array.from({ length: 100 }, (_, index) => ({ id: randomUUID(), name: `Cat ${index}`, normalizedName: `cat ${index}` })) });
    expect(await productCategories.create({ name: "Una más" }, testSeller())).toMatchObject({ success: false, error: { code: "CATEGORY_LIMIT_REACHED", maximum: 100 } });
    expect(await productCategories.create({ name: "CAT 7" }, testSeller())).toMatchObject({ success: true, data: { kind: "existing" } });
    await wipe();
  });
});

test("one company's categories never appear in another company's list and its ids cannot be changed", async () => {
  const foreign = await inCompany(companyB, async () => { await wipe(); return await created("Ajena"); });
  await inCompany(companyA, async () => {
    await wipe();
    await created("Mía");
    const listed = await productCategories.list();
    expect(listed.success && listed.data.map((row) => row.name)).toEqual(["Mía"]);
    expect(await productCategories.rename({ categoryId: foreign.id, name: "Robada" }, testSeller())).toMatchObject({ success: false, error: { code: "CATEGORY_NOT_FOUND" } });
    expect(await productCategories.delete({ categoryId: foreign.id }, testSeller())).toEqual({ success: true, data: { existed: false, removedAssignments: 0 } });
  });
  await inCompany(companyB, async () => { expect(await prisma.productCategory.count({ where: { id: foreign.id } })).toBe(1); await wipe(); });
});

test("insertCategories answers the committed category when a name already exists", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const existing = await created("Polos");
    const now = new Date();
    const row = (name: string) => ({ id: randomUUID() as CategoryId, name: name as CategoryName, normalizedName: normalizeCategoryName(name), now });
    const result = await insertCategories([row("polos"), row("Gorras")]);
    expect(result.success && result.data.map((category) => category.name).sort()).toEqual(["Gorras", "Polos"]);
    expect(result.success && result.data.find((category) => category.name === "Polos")?.id).toBe(existing.id);
    expect(await prisma.productCategory.count()).toBe(2);
  });
});

test("a name of 27 code points and 43 UTF-16 units is created, renamed and listed", async () => {
  await inCompany(companyA, async () => {
    await wipe();
    const name = `Accesorios ${"🎀".repeat(16)}`;
    expect([[...name].length, name.length]).toEqual([27, 43]);
    const result = await productCategories.create({ name }, testSeller());
    expect(result).toMatchObject({ success: true, data: { kind: "created", category: { name } } });
    const other = `Accesorios ${"🎁".repeat(16)}`;
    const id = result.success ? result.data.category.id : "";
    expect(await productCategories.rename({ categoryId: id, name: other }, testSeller())).toMatchObject({ success: true, data: { name: other } });
    await productCategories.create({ name: name }, testSeller());
    const listed = await productCategories.list();
    expect(listed.success && listed.data.map((row) => row.name).sort()).toEqual([name, other].sort());
  });
});
