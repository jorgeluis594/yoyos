import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { readPhotoSources } from "@core/src/features/products/infrastructure/photo-sources";

const company = randomUUID();
const other = randomUUID();
afterAll(async () => {
  for (const id of [company, other]) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.image.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
  await systemPrisma.$disconnect();
});

test("readPhotoSources returns each photo with its storage key and source link in one statement", async () => {
  await withTenantIsolation(company, async () => await createTestCompany({ data: { id: company, name: "Tienda", country: "PE" } }));
  await withTenantIsolation(other, async () => await createTestCompany({ data: { id: other, name: "Otra", country: "PE" } }));
  const imported = randomUUID();
  const uploaded = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  await withTenantIsolation(company, async () => {
    await prisma.image.create({ data: { id: imported, storageKey: `images/${imported}`, sourceUrl: "https://cdn.example.test/polo.jpg" } });
    await prisma.image.create({ data: { id: uploaded, storageKey: `images/${uploaded}` } });
    await seedProduct({ id: first, name: "Polo", photoIds: [uploaded, imported], variants: [{ salePrice: 10 }] });
    await seedProduct({ id: second, name: "Taza", photoIds: [imported], variants: [{ salePrice: 10 }] });
  });

  const pg = await import("pg");
  const original = pg.Client.prototype.query;
  const statements: string[] = [];
  const { vi } = await import("vitest");
  vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "";
    if (!/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET TRANSACTION)/i.test(text)) statements.push(text);
    return (original as (...rest: unknown[]) => unknown).apply(this, args);
  } as never);
  const read = await withTenantIsolation(company, () => readPhotoSources([first, second]));
  vi.restoreAllMocks();

  expect(read).toEqual({ success: true, data: [first, second].sort().flatMap((productId) => productId === first
    ? [{ productId, imageId: uploaded, position: 0, storageKey: `images/${uploaded}`, sourceUrl: null }, { productId, imageId: imported, position: 1, storageKey: `images/${imported}`, sourceUrl: "https://cdn.example.test/polo.jpg" }]
    : [{ productId, imageId: imported, position: 0, storageKey: `images/${imported}`, sourceUrl: "https://cdn.example.test/polo.jpg" }]) });
  expect(statements.filter((text) => /ProductPhoto/.test(text))).toHaveLength(1);
  expect(statements).toHaveLength(2); // the tenant context plus the one read
  expect(await withTenantIsolation(other, () => readPhotoSources([first, second]))).toEqual({ success: true, data: [] });
});
