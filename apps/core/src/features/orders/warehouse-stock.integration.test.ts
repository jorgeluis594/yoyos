import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { restoreCancelledStock } from "@core/src/composition/event-handlers";
import { recordConfiguredStockAdjustment } from "@core/src/composition/stock-movements";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { orders, publishStockEvent, recoveryDependencies } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { findOrderPlaces } from "@core/src/features/orders/infrastructure/order-place-repository";
import { products } from "@core/src/features/products/composition";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { NonZeroInteger, StockAdjustmentId } from "@core/src/features/products/domain/stock-movement";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { applyStockMovements, setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { mainStock } from "@core/tests/support/main-stock";

const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

/** A store with one variant, `main` units in the main warehouse, and the branches and warehouses feature on unless said otherwise. */
async function store(main = 0) {
  const companyId = randomUUID() as CompanyId;
  const userId = randomUUID() as UserId;
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  const { productId, variantId, mainWarehouse } = await run(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Warehouses", country: "PE" } });
    await systemPrisma.user.create({ data: { id: userId, name: "Pedro", email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    const seeded = await seedProduct({ variants: [{ salePrice: 10, stock: main }] });
    return { productId: seeded.productId as ProductId, variantId: seeded.variantIds[0] as VariantId, mainWarehouse: (await mainStock()).warehouseId };
  });
  await switches.setFeature(companyId, branchesFeature, true);
  const context = { companyId, userId, userName: "Pedro", discountAuthority: "unlimited" as const };

  const warehouse = (name: string) => run(async () => (await prisma.warehouse.create({ data: { id: randomUUID(), name, nameKey: name.toLowerCase() } })).id as WarehouseId);
  const branch = (name: string, warehouseId: WarehouseId) => run(async () =>
    (await prisma.branch.create({ data: { id: randomUUID(), name, nameKey: name.toLowerCase(), warehouseId, isMain: false } })).id as BranchId);
  const moveBranch = (branchId: BranchId, warehouseId: WarehouseId) => run(async () => { await prisma.branch.update({ where: { id: branchId }, data: { warehouseId } }); });
  const count = (warehouseId: WarehouseId, stock: number) => run(async () => {
    const written = await withinTransaction(() => setVariantStock({ warehouseId, counts: [{ variantId, stock }] }, { companyId, userId }, setVariantStockDependencies));
    expect(written.success).toBe(true);
  });
  const stock = (warehouseId: WarehouseId) => run(async () => Number((await prisma.warehouseStock.findFirst({ where: { warehouseId, variantId } }))?.quantity ?? 0n));
  const create = (branchId: BranchId, quantity: number) => run(async () => {
    const id = randomUUID() as OrderId;
    const created = await orders.create({ place: { kind: "register", branchId }, pricing: "automatic_discounts", id, items: [{ variantId, quantity: quantity as PositiveInteger }] }, context);
    if (!created.success) throw new Error(created.error.message);
    return id;
  });
  const pay = (orderId: OrderId, amount: number) => run(() => orders.registerPayment({ orderId, paymentId: randomUUID() as PaymentId,
    amount: { amount, currency: "PEN" }, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, context));
  const order = (orderId: OrderId) => run(async () => await prisma.order.findUniqueOrThrow({ where: { id: orderId } }));
  const edit = (orderId: OrderId, quantity: number) => run(async () => {
    const found = await orders.getAggregate(orderId, context);
    if (!found.success) throw new Error(found.error.message);
    const edited = await orders.edit({ orderId, items: { base: orders.revisions(found.data).items, lines: [{ variantId, quantity: quantity as never }] } } as never, context);
    if (!edited.success) throw new Error(edited.error.message);
  });
  const cancel = async (orderId: OrderId) => {
    expect(await run(() => orders.cancel(orderId, context))).toMatchObject({ success: true });
    expect(await restoreCancelledStock.handler({ orderId, companyId, userId } as never, {} as never, {} as never)).toMatchObject({ success: true });
  };
  const restock = (warehouseId: WarehouseId, quantity: number) => run(() => withinTransaction(async () => {
    const moved = await applyStockMovements(warehouseId, [{ variantId, quantity: quantity as NonZeroInteger, cause: { kind: "initial_stock", userId: null } }]);
    if (!moved.success) throw new Error("Unable to restock");
    const published = await publishStockEvent("product_stock_increased", { companyId, warehouseId, variantIds: [variantId] });
    return published.success ? ok(published.data) : published;
  }));
  const adjust = (warehouseId: WarehouseId, quantity: number) => run(async () => {
    const recorded = await recordConfiguredStockAdjustment({ id: randomUUID() as StockAdjustmentId, note: null, warehouseId,
      lines: [{ variantId, quantity: quantity as NonZeroInteger }] }, { companyId, userId });
    expect(recorded).toMatchObject({ success: true });
  });
  const recover = (orderId: OrderId) => recoveryDependencies.publishOverdueInOwnTransaction(companyId, orderId);
  /** For every warehouse with a row or a movement, the movements add up to the stock. */
  const expectMovementsToAddUp = () => run(async () => {
    const rows = await prisma.warehouseStock.findMany({ where: { variantId } });
    const movements = await prisma.stockMovement.findMany({ where: { variantId } });
    const places = new Set([...rows.map((row) => row.warehouseId), ...movements.map((movement) => movement.warehouseId)]);
    for (const id of places) {
      const added = movements.filter((movement) => movement.warehouseId === id).reduce((total, movement) => total + Number(movement.quantity), 0);
      expect(added, id).toBe(Number(rows.find((row) => row.warehouseId === id)?.quantity ?? 0n));
    }
  });
  return { companyId, productId, variantId, mainWarehouse, context, run, warehouse, branch, moveBranch, count, stock, create, pay, order, edit, cancel, restock, adjust, recover, expectMovementsToAddUp };
}

test("an order deducted from one warehouse returns and adds units there after its branch moves", async () => {
  const s = await store();
  const miraflores = await s.warehouse("Miraflores");
  const surco = await s.warehouse("Surco");
  await s.count(miraflores, 5);
  await s.count(surco, 10);
  const branchId = await s.branch("Miraflores", miraflores);
  const id = await s.create(branchId, 2);
  expect(await s.pay(id, 20)).toMatchObject({ success: true, data: { order: { stockDeducted: true, stockWarehouseId: miraflores }, stockDue: null } });
  expect(await s.stock(miraflores)).toBe(3);
  await s.moveBranch(branchId, surco);
  await s.edit(id, 3);
  expect([await s.stock(miraflores), await s.stock(surco)]).toEqual([2, 10]);
  await s.cancel(id);
  expect([await s.stock(miraflores), await s.stock(surco)]).toEqual([5, 10]);
  expect((await s.order(id)).stockWarehouseId).toBe(miraflores);
  await s.expectMovementsToAddUp();
});

test("a restock serves only the orders of its warehouse", async () => {
  const s = await store();
  const miraflores = await s.warehouse("Miraflores");
  const branchId = await s.branch("Miraflores", miraflores);
  const mainOrder = await s.create(s.companyId as string as BranchId, 1);
  const first = await s.create(branchId, 1);
  const second = await s.create(branchId, 1);
  for (const id of [mainOrder, first, second]) await s.pay(id, 10);
  expect(await s.restock(miraflores, 1)).toMatchObject({ success: true, data: { deducted: 1 } });
  expect([(await s.order(mainOrder)).stockDeducted, (await s.order(first)).stockDeducted, (await s.order(second)).stockDeducted]).toEqual([false, true, false]);
  expect(await s.stock(miraflores)).toBe(0);
  await s.expectMovementsToAddUp();
});

test("the warehouse view answers only the company of the context", async () => {
  const [a, b] = [await store(), await store()];
  const seen = await a.run(async () => await prisma.$queryRaw<{ companyId: string }[]>`SELECT "companyId" FROM "BranchStockWarehouse"`);
  expect(seen).toEqual([{ companyId: a.companyId }]);
  const places = await a.run(() => findOrderPlaces([]));
  expect(places).toEqual(ok([]));
  expect(b.companyId).not.toBe(a.companyId);
});

test("the application role reads the warehouse view after provisioning", async () => {
  const rows = await systemPrisma.$queryRaw<{ granted: boolean; options: string[] }[]>`
    SELECT has_table_privilege('core_app', oid, 'SELECT') AS granted, reloptions AS options FROM pg_class WHERE relname = 'BranchStockWarehouse'`;
  expect(rows).toEqual([{ granted: true, options: ["security_invoker=true"] }]);
});

test("two branches sharing a warehouse cannot sell the same unit", async () => {
  const s = await store();
  const shared = await s.warehouse("Shared");
  await s.count(shared, 3);
  const gamarra = await s.branch("Gamarra", shared);
  const surco = await s.branch("Surco", shared);
  const [one, two] = [await s.create(gamarra, 2), await s.create(surco, 2)];
  await Promise.all([s.pay(one, 20), s.pay(two, 20)]);
  expect([(await s.order(one)).stockDeducted, (await s.order(two)).stockDeducted].filter(Boolean)).toHaveLength(1);
  expect(await s.stock(shared)).toBe(1);
  const read = await s.run(() => products.readStockByWarehouse(s.productId, [shared, s.mainWarehouse]));
  expect(read).toEqual(ok([{ variantId: s.variantId, units: [{ warehouseId: shared, quantity: 1 }, { warehouseId: s.mainWarehouse, quantity: 0 }] }]));
  await s.expectMovementsToAddUp();
});

test("a movement creates the missing stock row of an existing variant once", async () => {
  const s = await store();
  const empty = await s.warehouse("Empty");
  await Promise.all([s.restock(empty, 1), s.restock(empty, 2)]);
  expect(await s.run(async () => (await prisma.warehouseStock.findMany({ where: { warehouseId: empty } })).map((row) => Number(row.quantity)))).toEqual([3]);
  await s.expectMovementsToAddUp();
});

test("a waiting order is deducted from the new warehouse after its branch changes", async () => {
  const s = await store();
  const miraflores = await s.warehouse("Miraflores");
  const surco = await s.warehouse("Surco");
  await s.count(miraflores, 1);
  await s.count(surco, 10);
  const branchId = await s.branch("Miraflores", miraflores);
  const id = await s.create(branchId, 4);
  expect(await s.pay(id, 40)).toMatchObject({ success: true, data: { order: { stockDeducted: false }, stockDue: { kind: "waiting" } } });
  await s.moveBranch(branchId, surco);
  expect(await s.recover(id)).toMatchObject({ success: true, data: { kind: "deducted" } });
  expect([await s.stock(miraflores), await s.stock(surco)]).toEqual([1, 6]);
  expect((await s.order(id)).stockWarehouseId).toBe(surco);
  await s.expectMovementsToAddUp();
});

test("a waiting order uses the main warehouse after the feature is switched off", async () => {
  const s = await store(5);
  const miraflores = await s.warehouse("Miraflores");
  const branchId = await s.branch("Miraflores", miraflores);
  const id = await s.create(branchId, 2);
  expect(await s.pay(id, 20)).toMatchObject({ success: true, data: { stockDue: { kind: "waiting" } } });
  await switches.setFeature(s.companyId, branchesFeature, false);
  expect(await s.recover(id)).toMatchObject({ success: true, data: { kind: "deducted" } });
  expect(await s.stock(s.mainWarehouse)).toBe(3);
});

test("the companies with overdue deductions are found by the warehouse each order uses", async () => {
  const s = await store();
  const miraflores = await s.warehouse("Miraflores");
  const surco = await s.warehouse("Surco");
  const branchId = await s.branch("Miraflores", miraflores);
  const id = await s.create(branchId, 1);
  await s.pay(id, 10);
  // Units without a restock event: the recovery job is what finds the order.
  await s.count(miraflores, 1);
  const overdue = async () => {
    const found = await recoveryDependencies.listCompaniesWithOverdueStockDeductions();
    if (!found.success) throw new Error("expected companies");
    return found.data.includes(s.companyId);
  };
  expect(await overdue()).toBe(true);
  await s.moveBranch(branchId, surco);
  expect(await overdue()).toBe(false);
});

test("movements add up to the stock of every variant in every warehouse", async () => {
  const s = await store(6);
  const miraflores = await s.warehouse("Miraflores");
  await s.count(miraflores, 4);
  const branchId = await s.branch("Miraflores", miraflores);
  const sold = await s.create(branchId, 2);
  await s.pay(sold, 20);
  await s.edit(sold, 1);
  const cancelled = await s.create(s.companyId as string as BranchId, 3);
  await s.pay(cancelled, 30);
  await s.cancel(cancelled);
  await s.restock(miraflores, 5);
  await s.count(s.mainWarehouse, 2);
  await s.adjust(miraflores, -3);
  expect([await s.stock(s.mainWarehouse), await s.stock(miraflores)]).toEqual([2, 5]);
  await s.expectMovementsToAddUp();
});
