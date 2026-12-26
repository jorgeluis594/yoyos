import { orderDiscountDependencies } from "@core/src/features/orders/discount-composition";
import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { restoreCancelledStock } from "@core/src/composition/event-handlers";
import { editCustomerDependencies, orders, publishStockEvent } from "@core/src/features/orders/composition";
import { editOrder, type EditOrderDependencies, type EditOrderInput } from "@core/src/features/orders/application/edit-order";
import { findOrderAggregate, findOrderForUpdate, saveDelivery, saveDispatchSchedule, saveItemChanges, saveOrderBilling, saveOrderCustomer } from "@core/src/features/orders/infrastructure/order-repository";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import { orderStateMachine, parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { DeliveryEdit, OrderLineQuantity, OrderLineRequest, OrderPart } from "@core/src/features/orders/domain/order-edit";
import { findProductIdsOfVariants, findVariantPricing } from "@core/src/features/products";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { prisma, systemPrisma, withLockedForUpdate, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import type { CompanyId, OrderId, OrderItemId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { findSellableVariants, mainStock } from "@core/tests/support/main-stock";
import { findVariantStock as findWarehouseStock } from "@core/src/features/products";
import { orderStockReader } from "@core/src/features/orders/infrastructure/order-stock-reader";

const readOrderStock = orderStockReader(findWarehouseStock);

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const ana = { name: "Ana", phone: "999", identity: { kind: "absent" as const } };
const storedHome = { method: "home", recipient: ana, destination: { address: "Av. Lima 123", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: "Timbre roto" },
  pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "buyer" } };

/** Order 1042 of the design: two «Traje» lines at S/ 89.00 and «Deadpool · M» at S/ 120.00, with a S/ 150.00 payment. */
async function shop(stocks = { traje: 5, deadpool: 4 }) {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID() as UserId;
  const seeded = await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Edit order", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    const traje = await seedProduct({ name: "Traje", variants: [{ attributes: { Talla: "S" }, salePrice: 89, stock: stocks.traje }, { attributes: { Talla: "M" }, salePrice: 89, stock: stocks.traje }] });
    const deadpool = await seedProduct({ name: "Deadpool", variants: [{ attributes: { Talla: "M" }, salePrice: 120, stock: stocks.deadpool }] });
    return { traje: traje.variantIds as VariantId[], deadpool: deadpool.variantIds as VariantId[] };
  });
  const [trajeS, trajeM] = seeded.traje as [VariantId, VariantId];
  const [deadpool] = seeded.deadpool as [VariantId];
  const context = { companyId, userId: sellerId, userName: "Seller", discountAuthority: "unlimited" as const };
  // `async` so a lazy Prisma promise runs inside the tenant scope.
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => work());
  const q = (n: number) => n as PositiveInteger;
  const create = (items: [VariantId, number][] = [[trajeS, 1], [trajeM, 1], [deadpool, 1]]) => run(async () => {
    const id = randomUUID() as OrderId;
    const [first, ...rest] = items.map(([variantId, quantity]) => ({ variantId, quantity: q(quantity) }));
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id, items: [first!, ...rest] }, context);
    if (!created.success) throw new Error(created.error.message);
    return id;
  });
  const pay = (orderId: OrderId, amount: number) => run(() => orders.registerPayment({ orderId, paymentId: randomUUID() as PaymentId, amount: pen(amount), choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, context));
  const load = (orderId: OrderId) => run(async () => {
    const found = await orders.getAggregate(orderId, context);
    if (!found.success) throw new Error(found.error.message);
    return { order: found.data, revisions: orders.revisions(found.data) };
  });
  const stock = (variantId: VariantId) => run(async () => Number((await prisma.warehouseStock.findFirstOrThrow({ where: { variantId } })).quantity));
  const edit = async (orderId: OrderId, parts: Partial<Record<OrderPart, object>>, base?: Awaited<ReturnType<typeof load>>["revisions"]) => {
    const revisions = base ?? (await load(orderId)).revisions;
    const input: Record<string, unknown> = { orderId };
    for (const [part, value] of Object.entries(parts)) input[part] = { base: revisions[part as OrderPart], ...value };
    return run(() => orders.edit(input as EditOrderInput, context));
  };
  const lines = (...entries: [VariantId, number][]) => ({ lines: entries.map(([variantId, quantity]): OrderLineRequest => ({ variantId, quantity: quantity as OrderLineQuantity })) });
  const cleanup = () => run(async () => {
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.contact.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.deliveryRate.deleteMany();
    await prisma.quotation.deleteMany();
    await prisma.deliveryOption.deleteMany();
    await prisma.deliveryZoneDistrict.deleteMany();
    await prisma.deliveryZone.deleteMany();
    await prisma.companyDeliverySettings.deleteMany();
    const { deleteSeededProducts } = await import("@core/src/features/products/infrastructure/product-seed");
    await deleteSeededProducts();
    await systemPrisma.user.delete({ where: { id: sellerId } });
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
  return { companyId, sellerId, context, trajeS, trajeM, deadpool, run, create, pay, load, stock, edit, lines, cleanup };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function inShop(work: (s: Shop) => Promise<void>, stocks?: Parameters<typeof shop>[0]) {
  const s = await shop(stocks);
  try { await work(s); } finally { await s.cleanup(); }
}
const unwrap = <T>(result: { success: true; data: T } | { success: false; error: unknown }) => { if (!result.success) throw new Error(JSON.stringify(result.error)); return result.data; };

const hideProductOf = (s: Shop, variantId: VariantId) => s.run(async () => {
  const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
  await prisma.product.update({ where: { id: variant.productId }, data: { hidden: true } });
});

test("Nueva venta sells a hidden product and deducts its stock", async () => {
  await inShop(async (s) => {
    await hideProductOf(s, s.deadpool);
    const id = await s.create([[s.deadpool, 1]]);
    const paid = unwrap(await s.pay(id, 120));
    expect(paid.order.stockDeducted).toBe(true);
    expect(await s.stock(s.deadpool)).toBe(3);
  });
});

test("the order editor adds a hidden product", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1]]);
    await hideProductOf(s, s.deadpool);
    const edited = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 1]) }));
    expect(edited.applied).toEqual(["items"]);
    expect((await s.load(id)).order.items.map((item) => item.variantId).sort()).toEqual([s.trajeS, s.deadpool].sort());
  });
});

test("raises a quantity of order 1042 to a total of 418.00 keeping the 150.00 Yape payment unchanged", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 150));
    const before = await s.load(id);
    const edited = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.trajeM, 1], [s.deadpool, 2]) }));
    expect(edited.applied).toEqual(["items"]);
    expect(edited.order).toMatchObject({ itemsTotal: pen(418), total: pen(418), stockDeducted: false });
    expect(orderStateMachine.getPaymentSummary(edited.order)).toMatchObject({ success: true, data: { balanceDue: pen(268) } });
    const after = await s.load(id);
    expect(after.order.payments).toEqual(before.order.payments);
    expect(after.order.items.map((item) => [item.variantId, item.quantity, item.subtotal.amount]).sort()).toEqual([[s.trajeS, 1, 89], [s.trajeM, 1, 89], [s.deadpool, 2, 240]].sort());
    expect(after.revisions.customer).toBe(before.revisions.customer);
  });
});

test("removes two lines so payments cover the total and deducts stock in the same response", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 150));
    const edited = unwrap(await s.edit(id, { items: s.lines([s.deadpool, 1]) }));
    expect(edited.order).toMatchObject({ itemsTotal: pen(120), stockDeducted: true });
    expect(edited.stockDue).toBeNull();
    expect(orderStateMachine.getPaymentSummary(edited.order)).toMatchObject({ success: true, data: { overpaidAmount: pen(30) } });
    expect(await s.stock(s.deadpool)).toBe(3);
    expect((await s.load(id)).order.stockDeducted).toBe(true);
  });
});

test("removes two lines with short stock and leaves the order waiting", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 150));
    const edited = unwrap(await s.edit(id, { items: s.lines([s.deadpool, 1]) }));
    expect(edited.order.stockDeducted).toBe(false);
    expect(edited.stockDue).toMatchObject({ kind: "waiting" });
    expect(await s.stock(s.deadpool)).toBe(0);
  }, { traje: 5, deadpool: 0 });
});

test("edits the items of an order a restock already served and settles only the difference", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 150));
    const stale = await s.load(id);
    expect(unwrap(await s.edit(id, { items: s.lines([s.deadpool, 1]) }, stale.revisions)).stockDue).toMatchObject({ kind: "waiting" });
    const restocked = await s.run(() => withinTransaction(async () => {
      await prisma.warehouseStock.updateMany({ where: { variantId: s.deadpool }, data: { quantity: { increment: 5n } } });
      const published = await publishStockEvent("product_stock_increased", { companyId: s.companyId, warehouseId: (await mainStock()).warehouseId, variantIds: [s.deadpool] });
      return published.success ? ok(published.data) : published;
    }));
    expect(restocked).toMatchObject({ success: true, data: { deducted: 1 } });
    const fresh = await s.load(id);
    unwrap(await s.edit(id, { items: s.lines([s.deadpool, 3]) }, fresh.revisions));
    expect((await s.load(id)).order.items.map((item) => item.quantity)).toEqual([3]);
    expect(await s.stock(s.deadpool)).toBe(2);
  }, { traje: 5, deadpool: 0 });
});

test("saves a customer edit after a covering payment from another session deducted the stock", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const loaded = await s.load(id);
    unwrap(await s.pay(id, 298));
    expect((await s.load(id)).order.stockDeducted).toBe(true);
    const edited = unwrap(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } }, loaded.revisions));
    expect(edited).toMatchObject({ applied: ["customer"], order: { buyer: { name: "Marta", phone: "+51999000111" }, stockDeducted: true } });
    expect(await s.edit(id, { items: s.lines([s.deadpool, 2]) }, loaded.revisions)).toMatchObject({ success: true });
  });
});

const deducted = (s: Shop, orderId: OrderId) => s.run(async () => (await prisma.orderItem.findMany({ where: { orderId }, orderBy: { id: "asc" } }))
  .map((item) => [item.variantId, Number(item.quantity), Number(item.stockDeductedQuantity)] as const));
const restock = (s: Shop, variantId: VariantId, units: bigint) => s.run(() => withinTransaction(async () => {
  await prisma.warehouseStock.updateMany({ where: { variantId }, data: { quantity: { increment: units } } });
  const published = await publishStockEvent("product_stock_increased", { companyId: s.companyId, warehouseId: (await mainStock()).warehouseId, variantIds: [variantId] });
  return published.success ? ok(published.data) : published;
}));

test("raising a line of a deducted order takes only the added units from the stock", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    expect(await s.stock(s.deadpool)).toBe(3);
    const edited = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    expect(edited.order.stockDeducted).toBe(true);
    expect(edited.stockDue).toBeNull();
    expect(await s.stock(s.deadpool)).toBe(1);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 3]]);
    expect((await s.load(id)).order.payments).toHaveLength(1);
  });
});

test("lowering a line and removing another of a deducted order return their units to the stock", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 2], [s.trajeM, 1], [s.deadpool, 3]]);
    unwrap(await s.pay(id, 627));
    expect([await s.stock(s.trajeS), await s.stock(s.trajeM), await s.stock(s.deadpool)]).toEqual([3, 4, 1]);
    unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    expect([await s.stock(s.trajeS), await s.stock(s.trajeM), await s.stock(s.deadpool)]).toEqual([4, 5, 1]);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 3]]);
  });
});

test("a short increase is saved, stays pending, and a later cancellation returns exactly what was deducted", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    expect(await s.stock(s.deadpool)).toBe(0);
    const edited = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    expect(edited.stockDue).toMatchObject({ kind: "partial_waiting", shortItems: [{ variantId: s.deadpool, available: 0 }] });
    expect(edited.order.stockDeducted).toBe(true);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 1]]);
    expect(unwrap(await s.run(() => orders.cancel(id, s.context)))).toMatchObject({ cancelled: true });
    expect(await restoreCancelledStock.handler({ orderId: id, companyId: s.companyId, userId: s.context.userId } as never, {} as never, {} as never)).toMatchObject({ success: true });
    expect(await s.stock(s.deadpool)).toBe(1);
    expect(await s.stock(s.trajeS)).toBe(5);
  }, { traje: 5, deadpool: 1 });
});

test("the pending units of a deducted order are taken when the stock comes back", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    expect(await restock(s, s.deadpool, 5n)).toMatchObject({ success: true, data: { deducted: 1 } });
    expect(await s.stock(s.deadpool)).toBe(3);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 3]]);
    expect((await s.load(id)).order.stockDeducted).toBe(true);
  }, { traje: 5, deadpool: 1 });
});

/** Adds stock straight in the table: no event is published, so no listener takes the pending units. */
const restockSilently = (s: Shop, variantId: VariantId, quantity: number) => s.run(() => prisma.warehouseStock.updateMany({ where: { variantId }, data: { quantity: { increment: BigInt(quantity) } } }));

test("shipping a deducted order with a pending part takes only that part", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    expect(await s.stock(s.deadpool)).toBe(0);
    await restockSilently(s, s.deadpool, 5);
    expect(unwrap(await s.run(() => orders.ship(id, s.context)))).toMatchObject({ deliveryStatus: "shipped" });
    expect(await s.stock(s.deadpool)).toBe(3);
    expect(await s.stock(s.trajeS)).toBe(4);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 3]]);
  }, { traje: 5, deadpool: 1 });
});

test("delivering through PATCH /shipping takes the pending part, or fails short and persists nothing", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    unwrap(await s.pay(id, 240));
    const short = await s.run(() => orders.updateShipping({ orderId: id, status: "delivered" }, s.context));
    expect(short).toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK" } });
    expect((await s.load(id)).order.deliveryStatus).toBe("pending");
    expect(await s.stock(s.deadpool)).toBe(0);
    await restockSilently(s, s.deadpool, 2);
    expect(unwrap(await s.run(() => orders.updateShipping({ orderId: id, status: "delivered" }, s.context)))).toMatchObject({ deliveryStatus: "delivered" });
    expect(await s.stock(s.deadpool)).toBe(0);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 3]]);
  }, { traje: 5, deadpool: 1 });
});

test("delivering a deducted order with a pending part and only a partial payment takes the part and leaves the balance due", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }));
    await restockSilently(s, s.deadpool, 5);
    const delivered = unwrap(await s.run(() => orders.deliver(id, s.context)));
    expect(delivered).toMatchObject({ deliveryStatus: "delivered", completedAt: null });
    expect(await s.stock(s.deadpool)).toBe(3);
    expect((await deducted(s, id)).map(([, quantity, units]) => [quantity, units]).sort()).toEqual([[1, 1], [3, 3]]);
  }, { traje: 5, deadpool: 1 });
});

test("two simultaneous edits of a deducted order leave the stock consistent with the winning lines", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.trajeS, 1], [s.deadpool, 1]]);
    unwrap(await s.pay(id, 209));
    const { revisions } = await s.load(id);
    const results = await Promise.all([
      s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 3]) }, revisions),
      s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 2]) }, revisions),
    ]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.find((result) => !result.success)).toMatchObject({ error: { code: "ORDER_CHANGED" } });
    const lines = await deducted(s, id);
    const units = lines.find(([variantId]) => variantId === s.deadpool)![2];
    expect(await s.stock(s.deadpool)).toBe(4 - units);
    expect(lines.every(([, quantity, taken]) => quantity === taken)).toBe(true);
  });
});

test("refuses the items edit when a chat message changed the items of the same order", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const loaded = await s.load(id);
    // What a chat message does to the items: a quantity change on the stored row.
    await s.run(async () => {
      await prisma.orderItem.updateMany({ where: { orderId: id, variantId: s.deadpool }, data: { quantity: 2n, subtotal: 240 } });
      await prisma.order.update({ where: { id }, data: { itemsTotal: 418, total: 418 } });
    });
    expect(await s.edit(id, { items: s.lines([s.trajeS, 2]) }, loaded.revisions)).toMatchObject({ success: false, error: { code: "ORDER_CHANGED", parts: ["items"] } });
    expect(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } }, loaded.revisions)).toMatchObject({ success: true, data: { applied: ["customer"] } });
  });
});

test("serializes two simultaneous item saves: one succeeds, the other answers ORDER_CHANGED", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const { revisions } = await s.load(id);
    const results = await Promise.all([s.edit(id, { items: s.lines([s.deadpool, 2]) }, revisions), s.edit(id, { items: s.lines([s.deadpool, 3]) }, revisions)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toMatchObject([{ error: { code: "ORDER_CHANGED", parts: ["items"] } }]);
    const quantity = (await s.load(id)).order.items.find((item) => item.variantId === s.deadpool)?.quantity;
    expect([2, 3]).toContain(quantity);
  });
});

test("sending the same request twice succeeds with applied empty and does not double the quantities", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 150));
    const { revisions } = await s.load(id);
    const first = unwrap(await s.edit(id, { items: s.lines([s.deadpool, 1]) }, revisions));
    expect(first.order.stockDeducted).toBe(true);
    const again = unwrap(await s.edit(id, { items: s.lines([s.deadpool, 1]) }, revisions));
    expect(again.applied).toEqual([]);
    expect((await s.load(id)).order.items.map((item) => item.quantity)).toEqual([1]);
    expect(await s.stock(s.deadpool)).toBe(3);
  });
});

async function seedStoredDelivery(s: Shop, id: OrderId) {
  await s.run(() => prisma.order.update({ where: { id }, data: { delivery: storedHome, deliveryCost: 10, deliveryCharge: 10, total: 308 } }));
}

test("keeps the buyer-chosen delivery untouched when only a quantity changes", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await seedStoredDelivery(s, id);
    const before = await s.run(() => prisma.order.findUniqueOrThrow({ where: { id } }));
    unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.trajeM, 1], [s.deadpool, 2]) }));
    const after = await s.run(() => prisma.order.findUniqueOrThrow({ where: { id } }));
    expect(after.delivery).toEqual(before.delivery);
    expect(JSON.stringify(after.delivery)).toBe(JSON.stringify(before.delivery));
    expect([after.deliveryCost!.toNumber(), after.deliveryCharge.toNumber(), after.total.toNumber()]).toEqual([10, 10, 428]);
  });
});

test("changes only the reference of a buyer-chosen delivery at the old price without quoting", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await seedStoredDelivery(s, id);
    const change: DeliveryEdit = { kind: "amend", amendment: { method: "home", recipient: ana, address: "Av. Lima 123", instructions: "Portón azul" } };
    const edited = unwrap(await s.edit(id, { delivery: { change } }));
    expect(edited.order).toMatchObject({ deliveryCharge: pen(10), extraFeeCharge: pen(0), total: pen(308), delivery: { destination: { instructions: "Portón azul" }, pricing: storedHome.pricing, recordedBy: { kind: "seller", userId: s.sellerId } } });
  });
});

test("refuses a district change after the rate price changed and keeps the item edits unsaved", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.run(async () => {
      expect(await deliverySettings.save({ expectedVersion: 0, agency: { enabled: false }, home: { enabled: true }, store: { enabled: false, pickupPoint: null } }, s.context)).toMatchObject({ success: true });
      expect(await deliverySettings.saveZones({ expectedVersion: 1, zones: [{ kind: "new", name: "Zona", enabled: true, districtCodes: ["150122"],
        options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: pen(12), deliveryPayment: "prepaid" as const, extraFee: null }] }] }, s.context)).toMatchObject({ success: true });
    });
    const quote = await s.run(() => deliverySettings.createQuotation({ companyId: s.companyId, country: "PE", districtCode: "150122", address: null, instructions: null }));
    if (!quote.success || !quote.data.rates[0]) throw new Error("Missing rate");
    const selection = parseRatedDeliverySelection({ method: "home", rateId: quote.data.rates[0].rate.id, recipient: ana, destination: { districtCode: "150122", address: "Av. Lima 123", instructions: null } });
    if (!selection.success) throw new Error(selection.error.message);
    const stale: DeliveryEdit = { kind: "replace", selection: selection.data, expectedPrice: pen(10) };
    expect(await s.edit(id, { items: s.lines([s.deadpool, 2]), delivery: { change: stale } }))
      .toMatchObject({ success: false, error: { code: "TOTAL_CHANGED", currentPrice: pen(12) } });
    expect((await s.load(id)).order).toMatchObject({ itemsTotal: pen(298), delivery: null });
    const current: DeliveryEdit = { kind: "replace", selection: selection.data, expectedPrice: pen(12) };
    expect(unwrap(await s.edit(id, { items: s.lines([s.deadpool, 2]), delivery: { change: current } })).order).toMatchObject({ itemsTotal: pen(240), deliveryCharge: pen(12), extraFeeCharge: pen(0), total: pen(252) });
  });
});

test("clears the customer of a manual order so the list shows general public", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.run(() => prisma.orderBuyer.create({ data: { orderId: id, name: "Ana", phone: "+51987654321" } }));
    const edited = unwrap(await s.edit(id, { customer: { value: null } }));
    expect(edited.order.buyer).toBeNull();
    expect(await s.run(() => prisma.orderBuyer.count({ where: { orderId: id } }))).toBe(0);
    expect((await s.load(id)).order.buyer).toBeNull();
  });
});

test("keeps the billing data saved with the customer and clears it on request", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const billing = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null } as const;
    unwrap(await s.edit(id, { customer: { value: { name: "Ana", phone: "+51987654321" }, billing } }));
    expect((await s.load(id)).order).toMatchObject({ billing, buyer: { name: "Ana" } });
    unwrap(await s.edit(id, { customer: { value: { name: "Ana", phone: "+51987654321" }, billing: null } }));
    expect((await s.load(id)).order.billing).toBeNull();
  });
});

test("keeps the contact of a WhatsApp order when name and phone are emptied", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const contactId = randomUUID();
    await s.run(async () => {
      await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
      await prisma.orderBuyer.create({ data: { orderId: id, contactId, name: "Luis", phone: "+51999111222" } });
    });
    unwrap(await s.edit(id, { customer: { value: null } }));
    expect((await s.load(id)).order.buyer).toEqual({ contactId, name: null, phone: null });
  });
});

test("refuses to clear the customer of a confirmed checkout order but changes it to another customer", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await s.run(() => prisma.order.update({ where: { id }, data: { checkoutEnabledAt: new Date(), checkoutConfirmedAt: new Date(), buyer: { create: { name: "Ana", phone: "+51987654321" } } } }));
    const { revisions } = await s.load(id);
    expect(await s.edit(id, { customer: { value: null } }, revisions)).toMatchObject({ success: false, error: { code: "CUSTOMER_REQUIRED" } });
    expect((await s.load(id)).order.buyer).toMatchObject({ name: "Ana", phone: "+51987654321" });
    unwrap(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } }, revisions));
    expect((await s.load(id)).order).toMatchObject({ buyer: { name: "Marta", phone: "+51999000111" }, checkoutConfirmedAt: expect.any(Date) });
    expect(unwrap(await s.pay(id, 298)).order.stockDeducted).toBe(true);
  });
});

test("answers VARIANT_NOT_FOUND when a new variant is deleted between the lookup and the insert", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.deadpool, 1]]);
    const doomed = await s.run(() => seedProduct({ name: "Efimero", variants: [{ attributes: { Talla: "L" }, salePrice: 50, stock: 3 }] }));
    const variantId = doomed.variantIds[0] as VariantId;
    const { revisions } = await s.load(id);
    const deps: EditOrderDependencies = { findOfferedVariants: async () => ok([]), findAddition: async () => ok(false), saveAddition: async () => ok(null), transaction: (_companyId, work) => withinTransaction(work), findOrderForUpdate: (orderId, companyId) => findOrderForUpdate(orderId, companyId, "edit_order"),
      findSellableVariants: async (ids) => {
        const found = await findSellableVariants(ids);
        await prisma.warehouseStock.deleteMany({ where: { variantId } });
        await prisma.productVariant.delete({ where: { id: variantId } });
        return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE", message: found.error.message });
      },
      findVariantPricing: async (ids) => { const found = await findVariantPricing(ids); return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE", message: found.error.message }); },
      resolveRatedDelivery: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "unused" }),
      saveItemChanges, saveOrderCustomer, ...editCustomerDependencies, saveOrderBilling, saveDelivery, saveDispatchSchedule, readOptionDispatch: async () => ok(null), publishStockEvent: (payload) => publishStockEvent("order_edited", payload),
      publishStockIncreased: (warehouseId, variantIds) => publishStockEvent("product_stock_increased", { companyId: s.companyId, warehouseId, variantIds }),
      findVariantStock: readOrderStock, newItemId: () => randomUUID() as OrderItemId,
      ...orderDiscountDependencies, findProductIdsOfVariants };
    const result = await s.run(() => editOrder({ orderId: id, items: { base: revisions.items, lines: s.lines([s.deadpool, 1], [variantId, 1]).lines as never } }, s.context, deps));
    expect(result).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId } });
    expect((await s.load(id)).order.items).toHaveLength(1);
  });
});

test("answers VARIANT_NOT_FOUND for a new deactivated variant and writes nothing", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.deadpool, 1]]);
    const inactive = await s.run(() => seedProduct({ name: "Viejo", variants: [{ attributes: { Talla: "L" }, salePrice: 50, stock: 3, status: "inactive" }] }));
    const variantId = inactive.variantIds[0] as VariantId;
    expect(await s.edit(id, { items: s.lines([s.deadpool, 1], [variantId, 1]) })).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId } });
    expect((await s.load(id)).order.items).toHaveLength(1);
  });
});

test("answers the stock of sellable lines, leaves out an unsellable one and answers null without a query when the products are locked", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const { order } = await s.load(id);
    const inactive = await s.run(() => seedProduct({ name: "Viejo", variants: [{ attributes: { Talla: "L" }, stock: 3, status: "inactive" }] }));
    const withInactive = { ...order, items: [...order.items, { ...order.items[0]!, variantId: inactive.variantIds[0] as VariantId }] };
    expect(await s.run(() => orders.lineCatalog(withInactive as never, "detail_loader"))).toEqual({ [s.trajeS]: { stock: 5 }, [s.trajeM]: { stock: 5 }, [s.deadpool]: { stock: 4 } });
    const query = vi.spyOn(prisma, "$queryRaw");
    try {
      expect(await s.run(() => orders.lineCatalog({ ...order, cancelled: true }, "save_result"))).toBeNull();
      expect(await s.run(() => orders.lineCatalog({ ...order, deliveryStatus: "shipped" }, "save_result"))).toBeNull();
      expect(query).not.toHaveBeenCalled();
    } finally { query.mockRestore(); }
  });
});

test("answers null and warns when the stock read fails", async () => {
  await inShop(async (s) => {
    const { order } = await s.load(await s.create());
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const query = vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("database unavailable", { code: "P1001", clientVersion: "7.10.0" }));
    try {
      expect(await s.run(() => orders.lineCatalog(order, "detail_loader"))).toBeNull();
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "order_line_catalog_unavailable", orderId: order.id, entryPoint: "detail_loader", errorCode: "PERSISTENCE_UNAVAILABLE", variantCount: 3 }), "order_line_catalog_unavailable");
    } finally { query.mockRestore(); warn.mockRestore(); }
  });
});

test("replaces 100 lines with a single insert and leaves the totals consistent", async () => {
  await inShop(async (s) => {
    const id = await s.create([[s.deadpool, 1]]);
    const many = await s.run(() => seedProduct({ name: "Muchos", variants: Array.from({ length: 100 }, (_, index) => ({ attributes: { Talla: `T${index}` }, salePrice: 2, stock: 5 })) }));
    const entries = many.variantIds.map((variantId): [VariantId, number] => [variantId as VariantId, 2]);
    const created = vi.spyOn(prisma.orderItem, "createMany");
    const single = vi.spyOn(prisma.orderItem, "create");
    try {
      const edited = unwrap(await s.edit(id, { items: s.lines(...entries) }));
      expect(edited.order).toMatchObject({ itemsTotal: pen(400), total: pen(400) });
      expect(created).toHaveBeenCalledTimes(1);
      expect(single).not.toHaveBeenCalled();
    } finally { created.mockRestore(); single.mockRestore(); }
    expect((await s.load(id)).order.items).toHaveLength(100);
  });
});

test("gives the same revisions from the unlocked read and from the locked read of one stored order", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    await seedStoredDelivery(s, id);
    await s.run(() => prisma.orderBuyer.create({ data: { orderId: id, name: "Ana", phone: "+51987654321" } }));
    const unlocked = (await s.load(id)).revisions;
    const locked = await s.run(() => withinTransaction(async () => {
      const found = await findOrderForUpdate(id, s.companyId, "edit_order");
      return found.success && found.data ? ok(orderRevisions(found.data)) : err({ code: "ORDER_NOT_FOUND" as const, message: "missing" });
    }));
    expect(unwrap(locked)).toEqual(unlocked);
  });
});

test("cannot read or edit an order of another company", async () => {
  await inShop(async (s) => {
    await inShop(async (other) => {
      const id = await s.create();
      const { revisions } = await s.load(id);
      const stolen = await other.run(() => orders.edit({ orderId: id, items: { base: revisions.items, lines: s.lines([s.deadpool, 3]).lines as never } }, other.context));
      expect(stolen).toMatchObject({ success: false, error: { code: "ORDER_NOT_FOUND" } });
      expect((await s.load(id)).order.items.map((item) => item.quantity)).toEqual([1, 1, 1]);
    });
  });
});

test("rolls back items and customer when the transaction ends during stock deduction", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 150));
    const { revisions } = await s.load(id);
    const deps: EditOrderDependencies = { findOfferedVariants: async () => ok([]), findAddition: async () => ok(false), saveAddition: async () => ok(null), transaction: (_companyId, work) => withinTransaction(work), findOrderForUpdate: (orderId, companyId) => findOrderForUpdate(orderId, companyId, "edit_order"),
      findSellableVariants: async (ids) => { const found = await findSellableVariants(ids); return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE", message: found.error.message }); },
      findVariantPricing: async (ids) => { const found = await findVariantPricing(ids); return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE", message: found.error.message }); },
      resolveRatedDelivery: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "unused" }),
      saveItemChanges, saveOrderCustomer, ...editCustomerDependencies, saveOrderBilling, saveDelivery, saveDispatchSchedule, readOptionDispatch: async () => ok(null),
      publishStockEvent: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "closed", transactionEnding: true as const }),
      publishStockIncreased: async () => ok(null),
      findVariantStock: readOrderStock, newItemId: () => randomUUID() as OrderItemId,
      ...orderDiscountDependencies, findProductIdsOfVariants };
    const result = await s.run(() => editOrder({ orderId: id, items: { base: revisions.items, lines: s.lines([s.deadpool, 1]).lines as never },
      customer: { base: revisions.customer, value: { name: "Marta", phone: "+51999000111" } as never } }, s.context, deps));
    expect(result).toMatchObject({ success: false, error: { transactionEnding: true } });
    const after = await s.load(id);
    expect(after.order.items).toHaveLength(3);
    expect(after.order.buyer).toBeNull();
    expect(await s.run(async () => (await findOrderAggregate(id, s.companyId))).then((found) => found.success && found.data?.stockDeducted)).toBe(false);
  });
});

test("keeps the lines in the order they were entered when the order is created, edited and read again", async () => {
  await inShop(async (s) => {
    const variants = (order: Awaited<ReturnType<Shop["load"]>>["order"]) => order.items.map((item) => item.variantId);
    const id = await s.create([[s.deadpool, 1], [s.trajeM, 1], [s.trajeS, 1]]);
    expect(variants((await s.load(id)).order)).toEqual([s.deadpool, s.trajeM, s.trajeS]);
    const added = unwrap(await s.edit(id, { items: s.lines([s.trajeS, 1], [s.deadpool, 2], [s.trajeM, 1]) }));
    expect(variants(added.order)).toEqual([s.trajeS, s.deadpool, s.trajeM]);
    expect(variants((await s.load(id)).order)).toEqual([s.trajeS, s.deadpool, s.trajeM]);
    unwrap(await s.edit(id, { items: s.lines([s.trajeM, 1], [s.deadpool, 2]) }));
    expect(variants((await s.load(id)).order)).toEqual([s.trajeM, s.deadpool]);
    const second = await s.create([[s.trajeM, 1], [s.deadpool, 1]]);
    unwrap(await s.edit(second, { items: s.lines([s.trajeM, 1], [s.deadpool, 1], [s.trajeS, 1]) }));
    expect(variants((await s.load(second)).order)).toEqual([s.trajeM, s.deadpool, s.trajeS]);
  });
});

/** «Polo» at S/ 10.00 with a 10-unit tier at S/ 8.00, outside the shared shop so each test controls its tiers. */
async function seedPolo(s: Shop) {
  const polo = await s.run(() => seedProduct({ name: "Polo volumen", variants: [{ attributes: { Talla: "M" }, salePrice: 10, stock: 500, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }] }));
  return polo.variantIds[0] as VariantId;
}
const changePricing = (s: Shop, variantId: VariantId, change: Readonly<{ salePrice?: number; tier?: number | null }>) => s.run(async () => {
  if (change.salePrice !== undefined) await prisma.productVariant.update({ where: { id: variantId }, data: { salePrice: change.salePrice } });
  if (change.tier === null) await prisma.productVariantVolumePrice.deleteMany({ where: { variantId } });
  else if (change.tier !== undefined) await prisma.productVariantVolumePrice.updateMany({ where: { variantId }, data: { unitPrice: change.tier } });
});
const itemOf = async (s: Shop, id: OrderId, variantId: VariantId) => (await s.load(id)).order.items.find((item) => item.variantId === variantId)!;

test("an order sold at 12 × 8.00 keeps its price, total and stored-totals check after the tier changes to 7.00 and the sale price to 11.00", async () => {
  await inShop(async (s) => {
    const polo = await seedPolo(s);
    const id = await s.create([[polo, 12]]);
    expect(await itemOf(s, id, polo)).toMatchObject({ unitPrice: pen(8), subtotal: pen(96) });
    await changePricing(s, polo, { salePrice: 11, tier: 7 });
    const reloaded = (await s.load(id)).order;
    expect(reloaded).toMatchObject({ itemsTotal: pen(96), total: pen(96) });
    expect(reloaded.items[0]).toMatchObject({ unitPrice: pen(8), subtotal: pen(96) });
  });
});

test("editing only the customer keeps 8.00; changing the quantity to 20 stores 7.00", async () => {
  await inShop(async (s) => {
    const polo = await seedPolo(s);
    const id = await s.create([[polo, 12]]);
    await changePricing(s, polo, { salePrice: 11, tier: 7 });
    unwrap(await s.edit(id, { customer: { value: { name: "Marta", phone: "+51999000111" } } }));
    expect(await itemOf(s, id, polo)).toMatchObject({ quantity: 12, unitPrice: pen(8), subtotal: pen(96) });
    const edited = unwrap(await s.edit(id, { items: s.lines([polo, 20]) }));
    expect(edited.repricedLines).toBe(1);
    expect(edited.order).toMatchObject({ itemsTotal: pen(140), total: pen(140) });
    expect(await itemOf(s, id, polo)).toMatchObject({ quantity: 20, unitPrice: pen(7), subtotal: pen(140) });
  });
});

test("lowering 12 to 5 of a variant whose tiers were removed keeps 8.00", async () => {
  await inShop(async (s) => {
    const polo = await seedPolo(s);
    const id = await s.create([[polo, 12]]);
    await changePricing(s, polo, { salePrice: 11, tier: null });
    const edited = unwrap(await s.edit(id, { items: s.lines([polo, 5]) }));
    expect(edited.repricedLines).toBe(0);
    expect(await itemOf(s, id, polo)).toMatchObject({ quantity: 5, unitPrice: pen(8), subtotal: pen(40) });
    expect((await s.load(id)).order.total).toEqual(pen(40));
  });
});

test("lowering 12 to 5 reprices at the sale price while the tiers still exist, even when the variant went inactive", async () => {
  await inShop(async (s) => {
    const polo = await seedPolo(s);
    const id = await s.create([[polo, 12]]);
    await s.run(() => prisma.productVariant.update({ where: { id: polo }, data: { status: "inactive" } }));
    unwrap(await s.edit(id, { items: s.lines([polo, 5]) }));
    expect(await itemOf(s, id, polo)).toMatchObject({ quantity: 5, unitPrice: pen(10), subtotal: pen(50) });
  });
});

test("an undone edit target keeps the stored totals check: a raised line stores its tier price in the row", async () => {
  await inShop(async (s) => {
    const polo = await seedPolo(s);
    const id = await s.create([[polo, 3]]);
    unwrap(await s.edit(id, { items: s.lines([polo, 12]) }));
    const row = await s.run(() => prisma.orderItem.findFirstOrThrow({ where: { orderId: id } }));
    expect(Number(row.unitPrice)).toBe(8);
    expect(Number(row.subtotal)).toBe(96);
  });
});

// Customers: Carla and Rosa are real customers; a chat order starts on the empty customer of its WhatsApp contact.
const seedCustomer = (s: Shop, name: string, phone: string) => s.run(async () => {
  const id = randomUUID();
  await prisma.customer.create({ data: { id, name, phone, createdAt: new Date() } });
  return id;
});
const customerRow = (s: Shop, id: string) => s.run(() => prisma.customer.findUniqueOrThrow({ where: { id } }));
const orderCustomerId = (s: Shop, orderId: OrderId) => s.run(async () => (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).customerId);
const target = (customerId: string) => ({ kind: "existing", customerId }) as const;

test("Editar cliente switch keeps both customers unchanged", async () => {
  await inShop(async (s) => {
    const carla = await seedCustomer(s, "Carla Ríos", "+51977909427");
    const rosa = await seedCustomer(s, "Rosa Díaz", "+51988111222");
    const carlaBefore = await customerRow(s, carla);
    const rosaBefore = await customerRow(s, rosa);
    const id = await s.create();
    unwrap(await s.edit(id, { customer: { value: { name: "Carla Ríos", phone: "+51977909427" }, target: target(carla) } }));
    expect(await orderCustomerId(s, id)).toBe(carla);
    // Cambiar cliente to Rosa, then Cambiar a back to Carla: the typed fields equal each customer's own, and the link still moves.
    unwrap(await s.edit(id, { customer: { value: { name: "Rosa Díaz", phone: "+51988111222" }, target: target(rosa) } }));
    expect(await orderCustomerId(s, id)).toBe(rosa);
    unwrap(await s.edit(id, { customer: { value: { name: "Carla Ríos", phone: "+51977909427" }, target: target(carla) } }));
    expect(await orderCustomerId(s, id)).toBe(carla);
    expect(await customerRow(s, carla)).toEqual(carlaBefore);
    expect(await customerRow(s, rosa)).toEqual(rosaBefore);
  });
});

test("the revisions returned by an assign equal a fresh read, so the next customer save is not refused", async () => {
  await inShop(async (s) => {
    const carla = await seedCustomer(s, "Carla Ríos", "+51977909427");
    const rosa = await seedCustomer(s, "Rosa Díaz", "+51988111222");
    const id = await s.create();
    const assigned = unwrap(await s.edit(id, { customer: { value: { name: "Carla Ríos", phone: "+51977909427" }, target: target(carla) } }));
    expect(orders.revisions(assigned.order)).toEqual((await s.load(id)).revisions);
    const next = await s.edit(id, { customer: { value: { name: "Rosa Díaz", phone: "+51988111222" }, target: target(rosa) } }, orders.revisions(assigned.order));
    expect(next).toMatchObject({ success: true });
    expect(await orderCustomerId(s, id)).toBe(rosa);
  });
});

test("a phone that belongs to another customer refuses the correction and leaves the order and both customers as they were", async () => {
  await inShop(async (s) => {
    const carla = await seedCustomer(s, "Carla Ríos", "+51977909427");
    const rosa = await seedCustomer(s, "Rosa Díaz", "+51988111222");
    const id = await s.create();
    unwrap(await s.edit(id, { customer: { value: { name: "Carla Ríos", phone: "+51977909427" }, target: target(carla) } }));
    const carlaBefore = await customerRow(s, carla);
    const refused = await s.edit(id, { items: s.lines([s.trajeS, 2], [s.trajeM, 1], [s.deadpool, 1]), customer: { value: { name: "Carla Ríos", phone: "+51988111222" } } });
    expect(refused).toMatchObject({ success: false, error: { code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", customer: { id: rosa, name: "Rosa Díaz" } } });
    expect(await customerRow(s, carla)).toEqual(carlaBefore);
    expect((await s.load(id)).order).toMatchObject({ buyer: { phone: "+51977909427" }, items: expect.arrayContaining([expect.objectContaining({ quantity: 1 })]) });
    expect(await orderCustomerId(s, id)).toBe(carla);
    // The correction with a free phone corrects Carla herself.
    unwrap(await s.edit(id, { customer: { value: { name: "Carla Ríos", phone: "+51977000111" } } }));
    expect(await customerRow(s, carla)).toMatchObject({ phone: "+51977000111" });
  });
});

/** A chat order: the contact, its empty customer, and an order tied to both. */
async function chatOrderOf(s: Shop) {
  const id = await s.create();
  const contactId = randomUUID();
  const emptyCustomerId = randomUUID();
  await s.run(async () => {
    await prisma.customer.create({ data: { id: emptyCustomerId, createdAt: new Date() } });
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: `${contactId}@lid`, whatsappLid: `${contactId}-lid`, customerId: emptyCustomerId } });
    await prisma.orderBuyer.upsert({ where: { orderId: id }, create: { orderId: id, contactId }, update: { contactId } });
    await prisma.order.update({ where: { id }, data: { customerId: emptyCustomerId } });
  });
  return { id, contactId, emptyCustomerId };
}
const contactCustomerId = (s: Shop, contactId: string) => s.run(async () => (await prisma.contact.findUniqueOrThrow({ where: { id: contactId } })).customerId);

test("picking a customer for a chat order moves the contact, so the next chat order starts on that customer", async () => {
  await inShop(async (s) => {
    const carla = await seedCustomer(s, "Carla Ríos", "+51977909427");
    const chat = await chatOrderOf(s);
    unwrap(await s.edit(chat.id, { customer: { value: { name: "Carla Ríos", phone: "+51977909427" }, target: target(carla) } }));
    expect(await orderCustomerId(s, chat.id)).toBe(carla);
    expect(await contactCustomerId(s, chat.contactId)).toBe(carla);
    // Emptying the order returns it to the contact's customer, which is now Carla.
    unwrap(await s.edit(chat.id, { customer: { value: null } }));
    expect(await orderCustomerId(s, chat.id)).toBe(carla);
  });
});

test("Nuevo cliente on a chat order on its empty contact customer fills that customer", async () => {
  await inShop(async (s) => {
    const chat = await chatOrderOf(s);
    unwrap(await s.edit(chat.id, { customer: { value: { name: "Luis Paredes", phone: "+51911222333" }, target: { kind: "new", document: { type: "national_id", number: "45678912" } } } }));
    expect(await orderCustomerId(s, chat.id)).toBe(chat.emptyCustomerId);
    expect(await customerRow(s, chat.emptyCustomerId)).toMatchObject({ name: "Luis Paredes", phone: "+51911222333", documentType: "national_id", documentNumber: "45678912" });
    expect(await contactCustomerId(s, chat.contactId)).toBe(chat.emptyCustomerId);
  });
});

test("concurrent chat message and edit on the same chat order do not deadlock", async () => {
  await inShop(async (s) => {
    const carla = await seedCustomer(s, "Carla Ríos", "+51977909427");
    const chat = await chatOrderOf(s);
    // The chat message path locks the contact, then the order, and holds both for a while.
    const chatMessage = s.run(() => withinTransaction(async () => {
      const contact = await withLockedForUpdate(s.companyId, Prisma.sql`SELECT "id" FROM "Contact" WHERE "id" = ${chat.contactId}::uuid`, async () => ok(null));
      if (!contact.success) throw new Error("contact lock");
      await new Promise((resolve) => setTimeout(resolve, 400));
      const order = await findOrderForUpdate(chat.id, s.companyId, "edit_order");
      if (!order.success) throw new Error("order lock");
      return ok(null);
    }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const edited = await s.edit(chat.id, { customer: { value: { name: "Carla Ríos", phone: "+51977909427" }, target: target(carla) } });
    expect(await chatMessage).toMatchObject({ success: true });
    expect(edited).toMatchObject({ success: true });
    expect(await contactCustomerId(s, chat.contactId)).toBe(carla);
  });
});
