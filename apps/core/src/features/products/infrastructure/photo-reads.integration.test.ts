import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import type { ProductId } from "@core/src/features/products/domain/product";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { assistantReadBudget, assistantSnapshot } from "@core/src/features/products/infrastructure/assistant-read";
import { findSkuOwner } from "@core/src/features/products/infrastructure/product-search-repository";
import { readAssistantProductCategories } from "@core/src/features/products/infrastructure/assistant-categories";
import { lockProduct, readProductInSnapshot } from "@core/src/features/products/infrastructure/repository";
import { findForAssistant } from "@core/src/features/products/application/find-for-assistant";
import { mainStock } from "@core/tests/support/main-stock";

const company = randomUUID();
const productId = randomUUID();
const images = [randomUUID(), randomUUID(), randomUUID()];
const findDeps = { snapshot: assistantSnapshot("detail"), findSkuOwner, readProduct: async (id: Parameters<typeof readProductInSnapshot>[0]) => readProductInSnapshot(id, (await mainStock()).scope), readCategories: readAssistantProductCategories };

beforeAll(async () => {
  await withTenantIsolation(company, async () => {
    await createTestCompany({ data: { id: company, name: "Tienda", country: "PE" } });
    await prisma.image.create({ data: { id: images[0]!, storageKey: `images/${images[0]}`, sourceUrl: "https://cdn.example.test/1.jpg" } });
    await prisma.image.create({ data: { id: images[1]!, storageKey: `images/${images[1]}` } });
    await prisma.image.create({ data: { id: images[2]!, storageKey: `images/${images[2]}` } });
    await seedProduct({ id: productId, name: "Polo", photoIds: images, variants: [{ salePrice: 10, sku: "POL-1" }] });
  });
});

afterAll(async () => {
  await withTenantIsolation(company, async () => {
    await deleteSeededProducts();
    await prisma.image.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id: company } });
  });
  await systemPrisma.$disconnect();
});

async function statementsOf(work: () => Promise<unknown>) {
  const pg = await import("pg");
  const original = pg.Client.prototype.query;
  const statements: string[] = [];
  const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "";
    if (!/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET TRANSACTION)/i.test(text)) statements.push(text);
    return (original as (...rest: unknown[]) => unknown).apply(this, args);
  } as never);
  try {
    await work();
  } finally {
    spy.mockRestore();
  }
  return statements;
}

test("Ver producto by id and by SKU stays at 12 statements with photos", async () => {
  const storefront = 1;
  const unlimited = (read: () => Promise<never>) => withinTransaction(read as never);
  const byId = await statementsOf(() => withTenantIsolation(company, () => findForAssistant({ by: "id", id: productId as ProductId }, { ...findDeps, snapshot: unlimited as never })));
  const bySku = await statementsOf(() => withTenantIsolation(company, () => findForAssistant({ by: "sku", sku: "POL-1" }, { ...findDeps, snapshot: unlimited as never })));
  const photoStatements = (list: string[]) => list.filter((text) => /"ProductPhoto"/.test(text));
  expect(photoStatements(byId)).toHaveLength(1);
  expect(photoStatements(byId)[0]).toContain('"storageKey"');
  // The same count as a product without photos: the photo statement replaces the Prisma one instead of adding to it.
  expect(byId.length + storefront).toBeLessThanOrEqual(assistantReadBudget.maxStatements);
  expect(bySku.length + storefront).toBeLessThanOrEqual(assistantReadBudget.maxStatements);
  expect(assistantReadBudget.maxStatements).toBe(12);
  const found = await withTenantIsolation(company, () => findForAssistant({ by: "id", id: productId as ProductId }, findDeps));
  expect(found.success && found.data && [...found.data.photoSources.keys()]).toEqual(images);
  expect(found.success && found.data?.photoSources.get(images[0] as never)).toEqual({ storageKey: `images/${images[0]}`, sourceUrl: "https://cdn.example.test/1.jpg" });
});

test("a form save and a variant action do not read photo sources", async () => {
  const { scope } = await withTenantIsolation(company, mainStock);
  const statements = await statementsOf(() => withTenantIsolation(company, () => withinTransaction(async () => lockProduct(productId as ProductId, scope))));
  expect(statements.filter((text) => /"storageKey"|"sourceUrl"/.test(text))).toEqual([]);
  expect(statements.some((text) => /"ProductPhoto"/.test(text))).toBe(true);
});
