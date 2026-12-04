import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { orders } from "@core/src/features/orders/composition";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });

/** A seller with two products: «Traje» at S/ 100.00 and «Gorra» at S/ 40.00. */
async function shop(stocks = { traje: 5, gorra: 5 }) {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID() as UserId;
  const seeded = await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Lifecycle", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId } });
    const traje = await seedProduct({ name: "Traje", variants: [{ attributes: { Talla: "M" }, salePrice: 100, stock: stocks.traje }] });
    const gorra = await seedProduct({ name: "Gorra", variants: [{ attributes: { Color: "Negro" }, salePrice: 40, stock: stocks.gorra }] });
    return { traje: traje.variantIds[0] as VariantId, gorra: gorra.variantIds[0] as VariantId };
  });
  const context = { companyId, userId: sellerId };
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => work());
  const create = (items: [VariantId, number][] = [[seeded.traje, 1], [seeded.gorra, 1]]) => run(async () => {
    const id = randomUUID() as OrderId;
    const [first, ...rest] = items.map(([variantId, quantity]) => ({ variantId, quantity: quantity as PositiveInteger }));
    const created = await orders.create({ id, items: [first!, ...rest] }, context);
    if (!created.success) throw new Error(created.error.message);
    return id;
  });
  const pay = (orderId: OrderId, amount: number, paymentId = randomUUID() as PaymentId, deductStockIfPartial = false) =>
    run(() => orders.registerPayment({ orderId, paymentId, amount: pen(amount), method: "digital_wallet", deductStockIfPartial }, context));
  const load = (orderId: OrderId) => run(async () => {
    const found = await orders.getAggregate(orderId, context);
    if (!found.success) throw new Error(found.error.message);
    return found.data;
  });
  const stock = (variantId: VariantId) => run(async () => Number((await prisma.productStock.findUniqueOrThrow({ where: { variantId } })).quantity));
  const cleanup = () => run(async () => {
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await systemPrisma.user.delete({ where: { id: sellerId } });
    await prisma.company.delete({ where: { id: companyId } });
  });
  return { companyId, context, ...seeded, run, create, pay, load, stock, cleanup };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function inShop(work: (s: Shop) => Promise<void>, stocks?: Parameters<typeof shop>[0]) {
  const s = await shop(stocks);
  try { await work(s); } finally { await s.cleanup(); }
}
const unwrap = <T>(result: { success: true; data: T } | { success: false; error: unknown }) => { if (!result.success) throw new Error(JSON.stringify(result.error)); return result.data; };
const code = (result: { success: boolean }) => (result as { error?: { code?: string } }).error?.code;

test("voiding the payment of a delivered, fully paid order reopens it: the completion is cleared in the database", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 140, paymentId));
    unwrap(await s.run(() => orders.deliver(id, s.context)));
    expect((await s.load(id)).completedAt).not.toBeNull();
    const voided = unwrap(await s.run(() => orders.voidPayment({ orderId: id, paymentId }, s.context)));
    expect(voided.completedAt).toBeNull();
    expect(voided.deliveryStatus).toBe("delivered");
    const stored = await s.load(id);
    expect(stored.completedAt).toBeNull();
    expect(stored.payments).toHaveLength(1);
    expect(stored.payments[0]).toMatchObject({ id: paymentId, status: "voided" });
    const row = await s.run(() => prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }));
    expect(row.status).toBe("voided");
  });
});

test("voiding one of two payments reopens a delivered order until a new payment covers it again", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const second = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 100));
    unwrap(await s.pay(id, 40, second));
    unwrap(await s.run(() => orders.deliver(id, s.context)));
    expect((await s.load(id)).completedAt).not.toBeNull();
    const voided = unwrap(await s.run(() => orders.voidPayment({ orderId: id, paymentId: second }, s.context)));
    expect(voided.completedAt).toBeNull();
    unwrap(await s.pay(id, 40));
    expect((await s.load(id)).completedAt).not.toBeNull();
  });
});

test("voiding the payment of an undelivered order leaves the delivery untouched and the stock deducted", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 140, paymentId));
    expect((await s.load(id)).stockDeducted).toBe(true);
    const voided = unwrap(await s.run(() => orders.voidPayment({ orderId: id, paymentId }, s.context)));
    expect(voided).toMatchObject({ deliveryStatus: "pending", completedAt: null, stockDeducted: true });
  });
});

test("voiding an already voided payment is a quiet replay that changes nothing", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 140, paymentId));
    unwrap(await s.run(() => orders.voidPayment({ orderId: id, paymentId }, s.context)));
    const before = await s.run(() => prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }));
    const again = unwrap(await s.run(() => orders.voidPayment({ orderId: id, paymentId }, s.context)));
    expect(again.payments[0]).toMatchObject({ id: paymentId, status: "voided" });
    const after = await s.run(() => prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }));
    expect(after.data).toEqual(before.data);
  });
});

test("voiding refuses an unknown order, an unknown payment and a payment of another order", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const other = await s.create([[s.gorra, 1]]);
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(other, 40, paymentId));
    expect(code(await s.run(() => orders.voidPayment({ orderId: randomUUID() as OrderId, paymentId }, s.context)))).toBe("ORDER_NOT_FOUND");
    expect(code(await s.run(() => orders.voidPayment({ orderId: id, paymentId: randomUUID() as PaymentId }, s.context)))).toBe("PAYMENT_NOT_FOUND");
    expect(code(await s.run(() => orders.voidPayment({ orderId: id, paymentId }, s.context)))).toBe("PAYMENT_NOT_FOUND");
    expect((await s.load(other)).payments[0]).toMatchObject({ status: "confirmed" });
  });
});

test("shipping then delivering a covered order walks pending, shipped, delivered and completes it", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 140));
    const shipped = unwrap(await s.run(() => orders.ship(id, s.context)));
    expect(shipped).toMatchObject({ deliveryStatus: "shipped", deliveredAt: null, completedAt: null });
    expect(shipped.shippedAt).toBeInstanceOf(Date);
    expect(code(await s.run(() => orders.ship(id, s.context)))).toBe("INVALID_TRANSITION");
    const delivered = unwrap(await s.run(() => orders.deliver(id, s.context)));
    expect(delivered.deliveryStatus).toBe("delivered");
    expect(delivered.deliveredAt).toBeInstanceOf(Date);
    expect(delivered.completedAt).toBeInstanceOf(Date);
    const stored = await s.load(id);
    expect(stored.deliveryStatus).toBe("delivered");
    expect(stored.completedAt).not.toBeNull();
    expect(code(await s.run(() => orders.deliver(id, s.context)))).toBe("INVALID_TRANSITION");
    expect(code(await s.run(() => orders.cancel(id, s.context)))).toBe("INVALID_TRANSITION");
  });
});

test("delivering a partly paid order does not complete it until the balance is paid", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 50, randomUUID() as PaymentId, true));
    const delivered = unwrap(await s.run(() => orders.deliver(id, s.context)));
    expect(delivered).toMatchObject({ deliveryStatus: "delivered", completedAt: null });
    expect((await s.load(id)).completedAt).toBeNull();
    unwrap(await s.pay(id, 90));
    expect((await s.load(id)).completedAt).not.toBeNull();
  });
});

test("shipping and delivering need a confirmed payment and deduct the pending stock", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    expect(code(await s.run(() => orders.ship(id, s.context)))).toBe("PAYMENT_REQUIRED");
    expect(code(await s.run(() => orders.deliver(id, s.context)))).toBe("PAYMENT_REQUIRED");
    expect(await s.stock(s.traje)).toBe(5);
    unwrap(await s.pay(id, 10));
    expect((await s.load(id)).stockDeducted).toBe(false);
    unwrap(await s.run(() => orders.ship(id, s.context)));
    expect((await s.load(id)).stockDeducted).toBe(true);
    expect(await s.stock(s.traje)).toBe(4);
    expect(await s.stock(s.gorra)).toBe(4);
  });
});

test("shipping a partly paid order with short stock fails and persists nothing", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    unwrap(await s.pay(id, 10));
    await s.run(() => prisma.productStock.update({ where: { variantId: s.gorra }, data: { quantity: 0n } }));
    expect(code(await s.run(() => orders.ship(id, s.context)))).toBe("INSUFFICIENT_STOCK");
    expect(await s.stock(s.traje)).toBe(5);
    const stored = await s.load(id);
    expect(stored.deliveryStatus).toBe("pending");
    expect(stored.stockDeducted).toBe(false);
    expect(stored.shippedAt).toBeNull();
  });
});

test("shipping, delivering and cancelling an unknown order are ORDER_NOT_FOUND", async () => {
  await inShop(async (s) => {
    expect(code(await s.run(() => orders.ship(randomUUID() as OrderId, s.context)))).toBe("ORDER_NOT_FOUND");
    expect(code(await s.run(() => orders.deliver(randomUUID() as OrderId, s.context)))).toBe("ORDER_NOT_FOUND");
    expect(code(await s.run(() => orders.cancel(randomUUID() as OrderId, s.context)))).toBe("ORDER_NOT_FOUND");
  });
});

test("cancelling an order stores the date, blocks payments and shipping, and repeating it keeps the first date", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const cancelled = unwrap(await s.run(() => orders.cancel(id, s.context)));
    expect(cancelled).toMatchObject({ cancelled: true, deliveryStatus: "pending", completedAt: null });
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    const stored = await s.load(id);
    expect(stored.cancelled).toBe(true);
    const again = unwrap(await s.run(() => orders.cancel(id, s.context)));
    expect(again.cancelledAt.getTime()).toBe(stored.cancelledAt!.getTime());
    expect(code(await s.pay(id, 10))).toBe("ORDER_CANCELLED");
    expect(code(await s.run(() => orders.ship(id, s.context)))).toBe("ORDER_CANCELLED");
  });
});

test("an immediate sale creates, pays, deducts and delivers the order in one step", async () => {
  await inShop(async (s) => {
    const id = randomUUID() as OrderId;
    const sold = unwrap(await s.run(() => orders.registerImmediateSale({ id, items: [{ variantId: s.traje, quantity: 2 as PositiveInteger }] }, s.context)));
    expect(sold).toMatchObject({ deliveryStatus: "delivered", stockDeducted: true, total: pen(200) });
    expect(sold.completedAt).toBeInstanceOf(Date);
    expect(sold.payments).toHaveLength(1);
    expect(sold.payments[0]).toMatchObject({ status: "confirmed", amount: pen(200) });
    expect(await s.stock(s.traje)).toBe(3);
    const stored = await s.load(id);
    expect(stored.deliveryStatus).toBe("delivered");
    expect(stored.stockDeducted).toBe(true);
  });
});

test("an immediate sale with short stock is refused and leaves no order behind", async () => {
  await inShop(async (s) => {
    const id = randomUUID() as OrderId;
    const sold = await s.run(() => orders.registerImmediateSale({ id, items: [{ variantId: s.traje, quantity: 3 as PositiveInteger }] }, s.context));
    expect(sold.success).toBe(false);
    expect(await s.stock(s.traje)).toBe(2);
    expect(await s.run(() => prisma.order.count({ where: { id } }))).toBe(0);
  }, { traje: 2, gorra: 5 });
});

test("registering payments: exceeding the balance is refused with the balance and a replay changes nothing", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 100, paymentId));
    expect(await s.pay(id, 60)).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: pen(40) } });
    unwrap(await s.pay(id, 100, paymentId));
    expect((await s.load(id)).payments).toHaveLength(1);
    expect(code(await s.pay(id, 90, paymentId))).toBe("PAYMENT_CONFLICT");
    expect(code(await s.pay(randomUUID() as OrderId, 10))).toBe("ORDER_NOT_FOUND");
  });
});

test("a voided payment id cannot be confirmed again", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 40, paymentId));
    unwrap(await s.run(() => orders.voidPayment({ orderId: id, paymentId }, s.context)));
    expect(code(await s.pay(id, 40, paymentId))).toBe("INVALID_TRANSITION");
  });
});

test("rejecting a payment that was never reported fails, and an unknown payment or order is not found", async () => {
  await inShop(async (s) => {
    const id = await s.create();
    const paymentId = randomUUID() as PaymentId;
    unwrap(await s.pay(id, 40, paymentId));
    expect((await s.run(() => orders.rejectPayment({ orderId: id, paymentId, reason: null }, s.context))).success).toBe(false);
    expect(code(await s.run(() => orders.rejectPayment({ orderId: id, paymentId: randomUUID() as PaymentId, reason: null }, s.context)))).toBe("PAYMENT_NOT_FOUND");
    expect(code(await s.run(() => orders.rejectPayment({ orderId: randomUUID() as OrderId, paymentId, reason: null }, s.context)))).toBe("ORDER_NOT_FOUND");
    expect((await s.load(id)).payments[0]).toMatchObject({ status: "confirmed" });
  });
});
