import { randomUUID } from "node:crypto";
import { afterAll, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { CompanyId } from "@shared/identity";
import { getCompanyId, prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, setTestStock } from "@core/src/features/products/infrastructure/product-seed";
import { findSellableVariantStock, findVariantStock, searchSaleCatalog } from "@core/src/features/products/infrastructure/order-stock";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import { deductStockBulk, lockVariantStock, setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import { resetCompanyStock } from "@core/tests/support/admin-sql";
import { productEditing } from "@core/src/features/products/product-editing";
import { listCompaniesWithOverdueStockDeductions } from "@core/src/features/orders/infrastructure/order-repository";
import { cleanupCompanies, newCompany, newOrder } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller } from "@core/tests/support/test-seller";

const companies: string[] = [];
async function store() {
  const companyId = randomUUID();
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await createTestCompanyWithSeller({ data: { id: companyId, name: companyId, country: "PE" } }); });
  return companyId;
}

afterAll(async () => {
  await cleanupCompanies();
  for (const id of companies) await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await deleteTestSeller();
    await prisma.company.deleteMany({ where: { id } });
  });
});

const newProduct = (stock: number) => ({ id: randomUUID() as ProductId, name: "Polo", currency: "PEN" as const, photoIds: [], options: [], variants: [{ values: [], salePrice: 20, initialStock: stock }] as const });
const secondWarehouse = async (variantId: string, quantity: number) => {
  const id = randomUUID();
  await prisma.warehouse.create({ data: { id, name: "Secundario", nameKey: "secundario", isMain: false } });
  await prisma.warehouseStock.create({ data: { warehouseId: id, variantId, quantity: BigInt(quantity) } });
};

test("creating a product writes its variants' initial stock in the main warehouse", async () => {
  const companyId = await store();
  await withTenantIsolation(companyId, async () => {
    const created = await productEditing.create(newProduct(5), testSeller());
    expect(created.success).toBe(true);
    const rows = await prisma.warehouseStock.findMany({ include: { warehouse: true } });
    expect(rows.map((row) => [row.quantity, row.warehouse.isMain])).toEqual([[5n, true]]);
    expect((await prisma.stockMovement.findMany()).map((row) => [row.kind, Number(row.quantity), Number(row.resultingStock), row.userId])).toEqual([["initial_stock", 5, 5, testSeller()]]);
  });
});

test("creating a product fails with INVALID_STORED_DATA and logs main_warehouse_missing when the company has no main warehouse", async () => {
  const companyId = await store();
  const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    await withTenantIsolation(companyId, async () => {
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      const created = await productEditing.create(newProduct(5), testSeller());
      expect(created).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
      expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ event: "main_warehouse_missing", companyId, stage: "write_stock" }), "main_warehouse_missing");
      expect(await prisma.product.count()).toBe(0);
    });
  } finally { errorLog.mockRestore(); }
});

test("a deduction on a company without a main warehouse is a contained failure", async () => {
  const companyId = await store();
  const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    await withTenantIsolation(companyId, async () => {
      const seeded = await seedProduct({ variants: [{ stock: 3 }] });
      await resetCompanyStock(companyId);
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      const variantId = seeded.variantIds[0] as VariantId;
      const outcome = await withinTransaction(async () => ok(await deductStockBulk([{ variantId, quantity: 1, orderId: randomUUID() as OrderId }])));
      expect(outcome).toMatchObject({ success: true, data: { success: false, error: { code: "CONTAINED_FAILURE", errorCode: "INVALID_STORED_DATA", stage: "main_warehouse" } } });
      expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ event: "main_warehouse_missing", companyId, stage: "apply_stock_moves" }), "main_warehouse_missing");
    });
  } finally { errorLog.mockRestore(); }
});

test("stock rows of a non-main warehouse are ignored by reads, writes and deductions", async () => {
  const companyId = await store();
  await withTenantIsolation(companyId, async () => {
    const seeded = await seedProduct({ variants: [{ stock: 2 }] });
    const variantId = seeded.variantIds[0] as VariantId;
    await secondWarehouse(variantId, 50);
    const quantities = await findVariantStock([variantId]);
    expect(quantities.success && Number(quantities.data.get(variantId))).toBe(2);
    const sellable = await findSellableVariantStock([variantId]);
    expect(sellable.success && sellable.data.get(variantId)).toBe(2);
    const catalog = await searchSaleCatalog("", [variantId]);
    expect(catalog.success && catalog.data[0]?.variants[0]?.stock).toBe(2);
    const short = await withinTransaction(async () => ok(await deductStockBulk([{ variantId, quantity: 3, orderId: randomUUID() as OrderId }])));
    expect(short).toMatchObject({ success: true, data: { success: true, data: 0 } });
    const locked = await withinTransaction(async () => ok(await lockVariantStock([variantId], "wait")));
    expect(locked.success && locked.data.success && [...locked.data.data.values()].map(Number)).toEqual([2]);
    const written = await withinTransaction(() => setVariantStock({ counts: [{ variantId, stock: 9 }] }, { companyId: getCompanyId() as CompanyId, userId: testSeller() }, setVariantStockDependencies));
    expect(written.success).toBe(true);
    expect((await prisma.warehouseStock.findMany({ where: { warehouse: { isMain: false } } })).map((row) => row.quantity)).toEqual([50n]);
    expect((await prisma.warehouseStock.findMany({ where: { warehouse: { isMain: true } } })).map((row) => row.quantity)).toEqual([9n]);
  });
});

test("list_companies_with_overdue_stock_deductions follows the main warehouse stock only", async () => {
  const company = await newCompany();
  await newOrder(company, { quantity: 4 });
  await withTenantIsolation(company.id, async () => {
    await setTestStock(company.variantId, 3);
    await secondWarehouse(company.variantId, 50);
  });
  const before = await listCompaniesWithOverdueStockDeductions();
  expect(before.success && before.data).not.toContain(company.id);
  await withTenantIsolation(company.id, () => setTestStock(company.variantId, 4));
  const after = await listCompaniesWithOverdueStockDeductions();
  expect(after.success && after.data).toContain(company.id);
});

test("a company never reads or writes another company's warehouse or warehouse stock", async () => {
  const a = await store();
  const b = await store();
  const { variantId, warehouseId } = await withTenantIsolation(a, async () => {
    const seeded = await seedProduct({ variants: [{ stock: 3 }] });
    const main = await prisma.warehouse.findFirstOrThrow({ where: { isMain: true } });
    return { variantId: seeded.variantIds[0] as VariantId, warehouseId: main.id };
  });
  await withTenantIsolation(b, async () => {
    expect(await prisma.warehouseStock.findMany({ where: { companyId: a } })).toEqual([]);
    const seen = await findVariantStock([variantId]);
    expect(seen.success && seen.data.size).toBe(0);
    expect((await prisma.warehouseStock.updateMany({ where: { variantId }, data: { quantity: 99n } })).count).toBe(0);
    await expect(prisma.warehouseStock.create({ data: { companyId: a, warehouseId, variantId, quantity: 1n } })).rejects.toThrow();
  });
  await withTenantIsolation(a, async () => {
    expect((await prisma.warehouseStock.findMany()).map((row) => row.quantity)).toEqual([3n]);
  });
});
