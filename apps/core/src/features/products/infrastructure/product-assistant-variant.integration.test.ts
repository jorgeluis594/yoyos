import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { ProductId } from "@core/src/features/products/domain/product";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller } from "@core/tests/support/test-seller";
import { mainStock, productAssistantVariant } from "@core/tests/support/main-stock";
import { productAssistantVariant as assistantVariant } from "@core/src/features/products/product-assistant-variant";

const companyId = randomUUID();

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await withTenantIsolation(companyId, async () => { await createTestCompanyWithSeller({ data: { id: companyId, name: companyId, country: "PE" } }); });
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await deleteSeededProducts();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await deleteTestSeller();
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.$disconnect();
});

const polo = (sku: string) => seedProduct({ name: "Polo", variants: [
  { attributes: { Talla: "M", Color: "Negro" }, sku: `${sku}-MN`, stock: 2, salePrice: 20 },
  { attributes: { Talla: "M", Color: "Azul" }, sku: `${sku}-MA`, stock: 1 },
] });

test("edits a variant's price, SKU, stock and status in one transaction", async () => {
  await withTenantIsolation(companyId, async () => {
    const seeded = await polo("ED");
    const productId = seeded.productId as ProductId;
    const result = await withinTransaction(() => productAssistantVariant.edit({
      ref: { productId, combination: "negro / m" }, changes: { priceCents: 2590, sku: null, stock: 5, purchasePriceCents: 1000, active: false },
    }, testSeller()));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.before).toMatchObject({ sku: "ED-MN", status: "active", salePrice: { amount: 20 }, stock: { quantity: 2 } });
    expect(result.data.after).toMatchObject({ status: "inactive", salePrice: { amount: 25.9 }, purchasePrice: { amount: 10 }, stock: { quantity: 5 } });
    expect(result.data.after.sku).toBeUndefined();
    const stored = await prisma.productVariant.findUnique({ where: { id: seeded.variantIds[0] }, include: { stocks: true } });
    expect(stored).toMatchObject({ sku: null, status: "inactive", stocks: [{ quantity: 5n }] });
    expect(Number(stored?.salePrice)).toBe(25.9);

    const bySku = await withinTransaction(() => productAssistantVariant.edit({ ref: { sku: " ed-ma " }, changes: { stock: 9 } }, testSeller()));
    expect(bySku).toMatchObject({ success: true, data: { before: { id: seeded.variantIds[1], stock: { quantity: 1 } }, after: { stock: { quantity: 9 } } } });
  });
});

test("rolls back every write of the call when a later action fails", async () => {
  await withTenantIsolation(companyId, async () => {
    const seeded = await polo("RB");
    const outcome = await withinTransaction(async () => {
      const edited = await productAssistantVariant.edit({ ref: { productId: seeded.productId as ProductId, combination: "M / Azul" }, changes: { stock: 7, active: false } }, testSeller());
      expect(edited.success).toBe(true);
      return err({ code: "AUDIT_FAILED", message: "audit failed" });
    });
    expect(outcome.success).toBe(false);
    expect(await prisma.warehouseStock.findFirst({ where: { variantId: seeded.variantIds[1] } })).toMatchObject({ quantity: 1n });
    expect(await prisma.productVariant.findUnique({ where: { id: seeded.variantIds[1] } })).toMatchObject({ status: "active" });
  });
});

/** The statements of one call, without the transaction control ones. */
async function countStatements(run: () => Promise<unknown>): Promise<string[]> {
  const pg = await import("pg");
  const original = pg.Client.prototype.query;
  const statements: string[] = [];
  vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "";
    if (!/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET TRANSACTION|SET LOCAL|SELECT set_config)/i.test(text)) statements.push(text);
    return (original as (...rest: unknown[]) => unknown).apply(this, args);
  } as never);
  await run();
  vi.restoreAllMocks();
  return statements;
}

// The measured number is pinned so later changes cannot grow it silently.
const measured = 41; // 38, plus the insert of missing stock rows before the lock, plus the count edit split into lock-and-read, update and insert

test("a variant edit with price, stock and status runs at most 41 statements under the product lock", async () => {
  await withTenantIsolation(companyId, async () => {
    const seeded = await polo("ST");
    const stock = await mainStock();
    const statements = await countStatements(async () => {
      const result = await withinTransaction(() => assistantVariant.edit({ ref: { productId: seeded.productId as ProductId, combination: "M / Negro" }, changes: { priceCents: 3000, stock: 8, active: false } }, testSeller(), stock));
      expect(result.success).toBe(true);
    });
    expect(statements.length).toBeLessThanOrEqual(41);
    expect(statements.length).toBe(measured);
  });
});
