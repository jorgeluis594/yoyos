import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { getCompanyId, prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { adminSql } from "@core/tests/support/admin-sql";
import { createTestCompany, deleteSeededProducts, seedProduct as seedProductWithMovements } from "@core/src/features/products/infrastructure/product-seed";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import { deleteEmptyStockRows, setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import type { OrderId } from "@core/src/features/orders";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { NonZeroInteger, StockAdjustmentId, StockMove } from "@core/src/features/products/domain/stock-movement";
import { applyStockMovements, insertStockRows, mainStock } from "@core/tests/support/main-stock";

const companies: string[] = [];
const users: string[] = [];
async function store() {
  const companyId = randomUUID() as CompanyId;
  const userId = `stock-user-${randomUUID()}`;
  companies.push(companyId);
  users.push(userId);
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: companyId, country: "PE" } }); });
  await systemPrisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test`, companyId, companyRole: "admin" } });
  return { companyId, userId: userId as UserId };
}

afterAll(async () => {
  await adminSql(`DELETE FROM "StockMovement" WHERE "companyId" = ANY($1::uuid[])`, [companies]);
  await adminSql(`DELETE FROM "StockAdjustment" WHERE "companyId" = ANY($1::uuid[])`, [companies]);
  await systemPrisma.user.deleteMany({ where: { id: { in: users } } });
  for (const id of companies) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
});

/** These tests count the movements their own calls write, so the initial-stock movements of the seed are cleared. */
async function seedProduct(...args: Parameters<typeof seedProductWithMovements>) {
  const seeded = await seedProductWithMovements(...args);
  await adminSql('DELETE FROM "StockMovement" WHERE "companyId" = $1::uuid', [getCompanyId()]);
  return seeded;
}

const sale = (variantId: string, quantity: number): StockMove => ({ variantId: variantId as VariantId, quantity: quantity as NonZeroInteger, cause: { kind: "sale", orderId: randomUUID() as OrderId } });
const apply = (moves: readonly StockMove[]) => withinTransaction(async () => applyStockMovements(moves));
const stockOf = async (variantId: string) => Number((await prisma.warehouseStock.findFirstOrThrow({ where: { variantId } })).quantity);
const movements = (variantId?: string) => prisma.stockMovement.findMany({ where: variantId ? { variantId } : {}, orderBy: { position: "asc" } });

test("applying moves writes the stock and one movement per line with its resulting stock", async () => {
  const { companyId, userId } = await store();
  await withTenantIsolation(companyId, async () => {
    const seeded = await seedProduct({ variants: [{ attributes: { Talla: "S" }, stock: 10 }, { attributes: { Talla: "M" }, stock: 4 }] });
    const [s, m] = seeded.variantIds as [string, string];
    const adjustmentId = randomUUID() as StockAdjustmentId;
    await prisma.stockAdjustment.create({ data: { id: adjustmentId, userId, note: null, createdAt: new Date() } });
    const orderId = randomUUID() as OrderId;
    const result = await apply([
      { variantId: s as VariantId, quantity: -3 as NonZeroInteger, cause: { kind: "cancellation", orderId, userId } },
      { variantId: m as VariantId, quantity: 6 as NonZeroInteger, cause: { kind: "adjustment", adjustmentId, userId } },
    ]);
    expect(result.success && result.data.kind === "applied" && result.data.movements.map((movement) => [movement.variantId, movement.quantity, movement.resultingStock])).toEqual([[s, -3, 7], [m, 6, 10]]);
    expect(await stockOf(s)).toBe(7);
    expect(await stockOf(m)).toBe(10);
    expect((await movements()).map((row) => [row.kind, row.quantity, row.resultingStock, row.orderId, row.adjustmentId, row.userId])).toEqual([
      ["cancellation", -3n, 7n, orderId, null, userId], ["adjustment", 6n, 10n, null, adjustmentId, userId]]);
  });
});

test("two lines of the same variant get consecutive resulting stocks", async () => {
  const { companyId } = await store();
  await withTenantIsolation(companyId, async () => {
    const [variantId] = (await seedProduct({ variants: [{ stock: 5 }] })).variantIds as [string];
    const result = await apply([sale(variantId, -2), sale(variantId, -1)]);
    expect(result.success && result.data.kind === "applied" && result.data.movements.map((movement) => movement.resultingStock)).toEqual([3, 2]);
    expect((await movements(variantId)).map((row) => [row.quantity, row.resultingStock])).toEqual([[-2n, 3n], [-1n, 2n]]);
    expect(await stockOf(variantId)).toBe(2);
  });
});

test("a short line writes neither stock nor movements", async () => {
  const { companyId } = await store();
  await withTenantIsolation(companyId, async () => {
    const [a, b] = (await seedProduct({ variants: [{ attributes: { Talla: "S" }, stock: 5 }, { attributes: { Talla: "M" }, stock: 5 }] })).variantIds as [string, string];
    const result = await apply([sale(a, -2), sale(b, -6)]);
    expect(result).toEqual({ success: true, data: { kind: "short", variantIds: [b], stock: new Map([[b, 5]]) } });
    expect(await stockOf(a)).toBe(5);
    expect(await stockOf(b)).toBe(5);
    expect(await movements()).toEqual([]);
    const missing = await apply([sale(randomUUID(), -1)]);
    expect(missing.success && missing.data.kind).toBe("short");
  });
});

test("a count edit records the difference against the stock at save time and nothing when equal", async () => {
  const { companyId, userId } = await store();
  await withTenantIsolation(companyId, async () => {
    const [variantId] = (await seedProduct({ variants: [{ stock: 10 }] })).variantIds as [VariantId];
    expect(await withinTransaction(async () => setVariantStock({ warehouseId: (await mainStock()).warehouseId, counts: [{ variantId, stock: 12 }] }, { companyId, userId }, setVariantStockDependencies))).toEqual({ success: true, data: undefined });
    expect((await movements(variantId)).map((row) => [row.kind, row.quantity, row.resultingStock, row.userId])).toEqual([["count_edit", 2n, 12n, userId]]);
    expect(await withinTransaction(async () => setVariantStock({ warehouseId: (await mainStock()).warehouseId, counts: [{ variantId, stock: 12 }] }, { companyId, userId }, setVariantStockDependencies))).toEqual({ success: true, data: undefined });
    expect(await movements(variantId)).toHaveLength(1);
    expect(await stockOf(variantId)).toBe(12);
    await expect(setVariantStock({ warehouseId: (await mainStock()).warehouseId, counts: [{ variantId, stock: 3 }] }, { companyId, userId }, setVariantStockDependencies)).rejects.toThrow(/active transaction/);
    expect(await stockOf(variantId)).toBe(12);
  });
});

test("inserting stock rows records initial stock only above zero", async () => {
  const { companyId, userId } = await store();
  await withTenantIsolation(companyId, async () => {
    const seeded = await seedProduct({ variants: [{ attributes: { Talla: "S" }, stock: 0 }, { attributes: { Talla: "M" }, stock: 0 }] });
    const [a, b] = seeded.variantIds as [VariantId, VariantId];
    await prisma.warehouseStock.deleteMany();
    expect(await withinTransaction(async () => insertStockRows([{ variantId: a, quantity: 5 }, { variantId: b, quantity: 0 }], userId))).toEqual({ success: true, data: undefined });
    expect(await stockOf(a)).toBe(5);
    expect(await stockOf(b)).toBe(0);
    expect((await movements()).map((row) => [row.variantId, row.kind, row.quantity, row.resultingStock, row.userId])).toEqual([[a, "initial_stock", 5n, 5n, userId]]);
  });
});

test("deleting a stock row with units is refused", async () => {
  const { companyId } = await store();
  await withTenantIsolation(companyId, async () => {
    const [full, empty] = (await seedProduct({ variants: [{ attributes: { Talla: "S" }, stock: 5 }, { attributes: { Talla: "M" }, stock: 0 }] })).variantIds as [VariantId, VariantId];
    expect(await withinTransaction(async () => deleteEmptyStockRows([full, empty]))).toEqual({ success: true, data: false });
    expect(await stockOf(full)).toBe(5);
    expect(await prisma.warehouseStock.count({ where: { variantId: empty } })).toBe(1);
    expect(await withinTransaction(async () => deleteEmptyStockRows([empty]))).toEqual({ success: true, data: true });
    expect(await prisma.warehouseStock.count({ where: { variantId: empty } })).toBe(0);
  });
});

test("another company's variant is neither moved nor listed", async () => {
  const a = await store();
  const b = await store();
  const variantId = await withTenantIsolation(a.companyId, async () => (await seedProduct({ variants: [{ stock: 5 }] })).variantIds[0] as string);
  await withTenantIsolation(b.companyId, async () => {
    expect(await apply([sale(variantId, -1)])).toEqual({ success: true, data: { kind: "short", variantIds: [variantId], stock: new Map() } });
    expect(await withinTransaction(async () => setVariantStock({ warehouseId: (await mainStock()).warehouseId, counts: [{ variantId: variantId as VariantId, stock: 9 }] }, b, setVariantStockDependencies)))
      .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await movements()).toEqual([]);
  });
  await withTenantIsolation(a.companyId, async () => {
    expect(await stockOf(variantId)).toBe(5);
    expect(await movements()).toEqual([]);
  });
});

function provision() {
  const url = new URL(process.env.MIGRATION_TEST_DATABASE_URL!);
  execFileSync("psql", [url.toString(), "-q", "-v", "ON_ERROR_STOP=1", "-v", "app_password=core_app_local", "-v", `dbname=${url.pathname.slice(1)}`, "-f", "scripts/provision-role.sql"], { stdio: "pipe" });
}

test("the app role cannot update or delete a movement or an adjustment after provision-role.sql has run", async () => {
  const { companyId, userId } = await store();
  provision();
  await withTenantIsolation(companyId, async () => {
    const [variantId] = (await seedProduct({ variants: [{ stock: 5 }] })).variantIds as [string];
    await apply([sale(variantId, -1)]);
    await prisma.stockAdjustment.create({ data: { id: randomUUID(), userId, createdAt: new Date() } });
    await expect(prisma.$executeRaw`UPDATE "StockMovement" SET quantity = 7`).rejects.toThrow(/permission denied/);
    await expect(prisma.$executeRaw`DELETE FROM "StockMovement"`).rejects.toThrow(/permission denied/);
    await expect(prisma.$executeRaw`UPDATE "StockAdjustment" SET note = 'x'`).rejects.toThrow(/permission denied/);
    await expect(prisma.$executeRaw`DELETE FROM "StockAdjustment"`).rejects.toThrow(/permission denied/);
    expect(await movements()).toHaveLength(1);
  });
});

test("the app role can still insert movements and adjustments after provision-role.sql has run", async () => {
  const { companyId, userId } = await store();
  provision();
  await withTenantIsolation(companyId, async () => {
    const [variantId] = (await seedProduct({ variants: [{ stock: 5 }] })).variantIds as [string];
    const adjustment = await prisma.stockAdjustment.create({ data: { id: randomUUID(), userId, note: "Conteo", createdAt: new Date() } });
    const result = await apply([{ variantId: variantId as VariantId, quantity: 2 as NonZeroInteger, cause: { kind: "adjustment", adjustmentId: adjustment.id as StockAdjustmentId, userId } }]);
    expect(result.success && result.data.kind).toBe("applied");
    expect(await stockOf(variantId)).toBe(7);
  });
});

test("deleting a variant removes its movements by cascade although the app role cannot delete movements", async () => {
  const { companyId } = await store();
  await withTenantIsolation(companyId, async () => {
    const [variantId] = (await seedProduct({ variants: [{ stock: 5 }] })).variantIds as [string];
    await apply([sale(variantId, -1)]);
    await prisma.warehouseStock.deleteMany({ where: { variantId } });
    await prisma.productVariant.deleteMany({ where: { id: variantId } });
    expect(await movements()).toEqual([]);
  });
});
