import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { createCompleteOrder, type CreateCompleteOrderDependencies, type CreateCompleteOrderInput } from "@core/src/features/orders/application/create-complete-order";
import { createOrder, type CreateOrderInput } from "@core/src/features/orders/application/create-order";
import type { DispatchDate } from "@shared/dispatch-date";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import { buildPendingOrder } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, OrderId, OrderItemId, PaymentId, PositiveInteger, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";

// The steps of the chat have their own tests against the database; here only the instant they lock matters.
const saleInstant = vi.hoisted(() => new Date("2026-10-06T15:00:00Z"));
vi.mock("@core/src/features/orders/application/chat-sale", () => ({
  startChatSale: async () => ({ success: true, data: { kind: "started", locked: { now: saleInstant }, chat: {} } }),
  finishChatSale: async () => ({ success: true, data: { pendingsResolved: 0, attached: false, openForMessages: false } }),
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context = { companyId: id(1) as CompanyId, userId: "seller" as UserId };
const input: CreateCompleteOrderInput = { place: { kind: "main" }, pricing: "automatic_discounts", id: id(2) as OrderId, 
  items: [{ variantId: id(3) as VariantId, quantity: 1 as PositiveInteger }] };
const payment = { paymentId: id(4) as PaymentId, amount: { amount: 10, currency: "PEN" as const }, choice: { kind: "catalog" as const, method: "digital_wallet" as const }, deductStockIfPartial: false };

const known: PaymentMethodSnapshotSource = { id: id(901) as PaymentMethodId, name: "Interbank", kind: "bank_transfer", bank: "Interbank", holder: "Ana", accountNumber: "0012", cci: null };
const listedPayment = (n: number, methodId: string = known.id) => ({ ...payment, paymentId: id(40 + n) as PaymentId, choice: { kind: "listed" as const, paymentMethodId: methodId as PaymentMethodId } });

function fixture() {
  const built = buildPendingOrder({ branchId: testBranchId, ...input, number: 1001 as OrderNumber, companyId: context.companyId, sellerId: context.userId,
    customer: { kind: "general_public" }, createdAt: new Date("2026-10-06T12:00:00Z"),
    items: [{ ...input.items[0], id: id(5) as OrderItemId, productName: "Product", sku: null, variantAttributes: {}, unitPrice: payment.amount }] });
  if (!built.success) throw new Error("Invalid fixture");
  const order = built.data;
  const create = vi.fn(async (selection: Parameters<typeof createOrder>[0]) => createOrder(selection, context, {
    transaction: async (_companyId, work) => work(), orderExists: async () => ok(false), resolveSaleBranch: async () => ok(testBranchId),
    findVariants: async () => ok([{ ...order.items[0], volumePrices: [], productId: id(6) }]), allocateNumber: async () => ok(order.number), activePromotions: async () => ok(new Map()), sellerDiscountCap: async () => ok(null), reportDiscountRefused: () => {},
    findCustomerForOrder: async () => ok(null), settleTypedCustomer: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unused" }),
    rememberOrderDetails: async () => ok(null), reportCustomer: () => undefined,
    saveOrder: async () => ok(null), newItemId: () => order.items[0].id, clock: () => order.createdAt }));
  const registerPayment = vi.fn<CreateCompleteOrderDependencies["recordPayment"]>(async () =>
    ok({ order, stockDue: null, outcome: { kind: "not_due" } }));
  const findPaymentMethodsForPayments = vi.fn(async (ids: readonly PaymentMethodId[]): Promise<Awaited<ReturnType<CreateCompleteOrderDependencies["findPaymentMethodsForPayments"]>>> =>
    ok(new Map(ids.flatMap((methodId) => methodId === known.id ? [[methodId, known] as const] : []))));
  const deliver = vi.fn(async () => ok(order));
  const transaction = vi.fn();
  const deps: CreateCompleteOrderDependencies = { transaction: async (_companyId, work) => { transaction(); return work(); }, create,
    setDelivery: async () => ok({ order }), recordPayment: registerPayment, findPaymentMethodsForPayments, activeFreeDeliveries: async () => ok([]), ship: async () => ok(order), deliver };
  return { deps, transaction, create, registerPayment, findPaymentMethodsForPayments, deliver, order };
}

test("optional creation data does not turn a pending order into an immediate sale", async () => {
  const f = fixture();
  expect(await createCompleteOrder({ ...input, payments: [], deliverImmediately: false }, context, f.deps)).toEqual(ok({ order: f.order, stockDue: null }));
  expect(f.registerPayment).not.toHaveBeenCalled();
  expect(f.deliver).not.toHaveBeenCalled();
});

test("rejects duplicate payment identities before creating the order", async () => {
  const f = fixture();
  expect(await createCompleteOrder({ ...input, payments: [payment, payment] }, context, f.deps)).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  expect(f.create).not.toHaveBeenCalled();
});

test("delivery failure prevents payments and fulfillment", async () => {
  const f = fixture();
  const failure = err({ code: "DELIVERY_UNAVAILABLE" as const, message: "Unavailable" });
  expect(await createCompleteOrder({ ...input, payments: [payment], deliverImmediately: true,
    delivery: { delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } },
  context, { ...f.deps, setDelivery: async () => failure })).toEqual(failure);
  expect(f.registerPayment).not.toHaveBeenCalled();
  expect(f.deliver).not.toHaveBeenCalled();
});

test("initial delivery without a reviewed price is rejected before opening a transaction", async () => {
  const f = fixture();
  const delivery = { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } };
  for (const selection of [{ delivery }, { delivery, price: { amount: 0, currency: "PEN" } }]) {
    expect(await createCompleteOrder({ ...input, payments: [payment], delivery: selection } as unknown as CreateCompleteOrderInput, context, f.deps))
      .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  }
  expect(f.transaction).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
  expect(f.registerPayment).not.toHaveBeenCalled();
  expect(f.deliver).not.toHaveBeenCalled();
});

const paidWith = (f: ReturnType<typeof fixture>, outcome: DeductionOutcome, stockDue: Awaited<ReturnType<typeof f.registerPayment>> extends infer R ? R extends { success: true; data: { stockDue: infer S } } ? S : never : never = null) =>
  f.registerPayment.mockResolvedValue(ok({ order: f.order, stockDue, outcome }));
const waiting = (variantId: string) => ({ kind: "waiting" as const, shortItems: [{ variantId: variantId as VariantId, available: 0 as never }] as const });

test("creates an order with covering payments and short stock as waiting", async () => {
  const f = fixture();
  const variantId = f.order.items[0].variantId;
  paidWith(f, { kind: "short", shortItems: [{ variantId, available: 0 as never }] }, waiting(variantId));
  expect(await createCompleteOrder({ ...input, payments: [payment] }, context, f.deps)).toEqual(ok({ order: f.order, stockDue: waiting(variantId) }));
  expect(f.deliver).not.toHaveBeenCalled();
});

test("refuses delivering immediately with short stock, names the short variant and persists nothing", async () => {
  const f = fixture();
  const variantId = f.order.items[0].variantId;
  paidWith(f, { kind: "short", shortItems: [{ variantId, available: 0 as never }] }, waiting(variantId));
  expect(await createCompleteOrder({ ...input, payments: [payment], deliverImmediately: true }, context, f.deps))
    .toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK", variantId } });
  expect(f.deliver).not.toHaveBeenCalled();
});

test("delivers immediately on save with a partial payment and no stock-deduction request", async () => {
  const f = fixture();
  const partial = { ...payment, amount: { amount: 4, currency: "PEN" as const } };
  expect(await createCompleteOrder({ ...input, payments: [partial], deliverImmediately: true }, context, f.deps)).toEqual(ok({ order: f.order, stockDue: null }));
  expect(f.registerPayment).toHaveBeenCalledTimes(1);
  expect(f.deliver).toHaveBeenCalledTimes(1);
});

test("answers a data fault while delivering immediately as INVALID_STORED_DATA, never as insufficient stock", async () => {
  const f = fixture();
  paidWith(f, { kind: "failed", stage: "lock_stock", errorCode: "INVALID_STORED_DATA" });
  expect(await createCompleteOrder({ ...input, payments: [payment], deliverImmediately: true }, context, f.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  paidWith(f, { kind: "failed", stage: "deduct_stock", errorCode: "UNEXPECTED_ROW_COUNT" });
  expect(await createCompleteOrder({ ...input, payments: [payment], deliverImmediately: true }, context, f.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

test("answers a contended deduction while delivering immediately as PERSISTENCE_UNAVAILABLE", async () => {
  const f = fixture();
  paidWith(f, { kind: "failed", stage: "lock_stock", errorCode: "LOCK_TIMEOUT" });
  expect(await createCompleteOrder({ ...input, payments: [payment], deliverImmediately: true }, context, f.deps))
    .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("ignores the old deferral option", async () => {
  const f = fixture();
  const result = await createCompleteOrder({ ...input, payments: [payment], deferStockDeduction: true } as unknown as CreateCompleteOrderInput, context, f.deps);
  expect(result.success).toBe(true);
  expect(f.registerPayment).toHaveBeenCalledWith(expect.not.objectContaining({ deferStockDeduction: expect.anything() }), context);
});

test("refuses a new sale whose initial payments exceed the total and creates nothing", async () => {
  const f = fixture();
  f.registerPayment.mockResolvedValueOnce({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", message: "Payment exceeds the pending balance", balanceDue: payment.amount } });
  const failing = { ...f.deps, transaction: async <T>(_companyId: CompanyId, work: () => Promise<T>) => { const result = await work(); return result; } };
  const result = await createCompleteOrder({ ...input, payments: [{ ...payment, amount: { amount: 999, currency: "PEN" } }] }, context, failing);
  expect(result).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE" } });
  expect(f.deliver).not.toHaveBeenCalled();
});

test("the home delivery of a complete order reaches creation, so it is recorded on the customer", async () => {
  const f = fixture();
  const delivery = { delivery: { method: "home", recipient: { name: "Carla", phone: "+51977909427" }, rateId: id(7), destination: { districtCode: "150101", address: "Jr. Lima 456", instructions: null } },
    expectedPrice: { amount: 5, currency: "PEN" } } as unknown as CreateCompleteOrderInput["delivery"];
  await createCompleteOrder({ ...input, delivery }, context, f.deps);
  expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ homeDelivery: { districtCode: "150101", address: "Jr. Lima 456" } }), context);
});

test("reads all listed methods of a new sale with several payments in one call", async () => {
  const f = fixture();
  const result = await createCompleteOrder({ ...input, payments: [listedPayment(1), listedPayment(2), { ...payment, paymentId: id(60) as PaymentId }] }, context, f.deps);
  expect(result).toMatchObject({ success: true });
  expect(f.findPaymentMethodsForPayments).toHaveBeenCalledTimes(1);
  expect(f.findPaymentMethodsForPayments).toHaveBeenCalledWith([known.id], context.companyId);
  expect(f.registerPayment).toHaveBeenCalledTimes(3);
  expect(f.registerPayment).toHaveBeenNthCalledWith(1, expect.objectContaining({ resolved: expect.objectContaining({ method: "bank_transfer" }) }), context);
  expect(f.registerPayment).toHaveBeenNthCalledWith(3, expect.objectContaining({ resolved: { method: "digital_wallet" } }), context);
});

test("a new sale with only catalog payments reads no method", async () => {
  const f = fixture();
  await createCompleteOrder({ ...input, payments: [payment] }, context, f.deps);
  expect(f.findPaymentMethodsForPayments).not.toHaveBeenCalled();
});

test("refuses a new sale with a payment whose method is not found and records nothing", async () => {
  const f = fixture();
  expect(await createCompleteOrder({ ...input, payments: [listedPayment(1), listedPayment(2, id(999))] }, context, f.deps))
    .toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND", paymentMethodId: id(999) } });
  expect(f.registerPayment).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
});

test("a complete creation passes every field of the order to createOrder", async () => {
  const f = fixture();
  // `Required`: a field added to the creation does not compile here until this test covers it.
  const selection: Required<Omit<CreateOrderInput, "ofChat">> = { ...input, pricing: "automatic_discounts", scheduledDispatchDate: "2026-12-30" as DispatchDate, source: "seller_sale",
    customer: { kind: "typed", name: "Carla" as BuyerName, phone: "+51977909427" as PhoneNumber, document: null },
    inStore: { shiftId: id(60) as RegisterShiftId, sellerId: context.userId, expectedTotal: { amount: 10, currency: "PEN" } }, homeDelivery: { districtCode: "150101", address: "Jr. Lima 456" },
    discounts: { lines: [{ variantId: input.items[0].variantId, discount: { value: { kind: "percent", percent: 10 }, reason: null } }], order: null, authorName: "Ana", authority: "unlimited" } };
  await createCompleteOrder({ ...selection, payments: [payment], deliverImmediately: false, shipImmediately: false }, context, f.deps);
  expect(f.create).toHaveBeenCalledWith(selection, context);
});

test("a sale with a delivery reads the free deliveries once, before it takes its number, and hands them to the delivery", async () => {
  const f = fixture();
  const calls: string[] = [];
  const offers = [{ id: id(80), name: "Desde 100", minimum: payment.amount, zones: { kind: "all" as const } }];
  const delivery = { delivery: { method: "store", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } as const;
  const setDelivery = vi.fn<CreateCompleteOrderDependencies["setDelivery"]>(async () => ok({ order: f.order }));
  await createCompleteOrder({ ...input, delivery: delivery as unknown as CreateCompleteOrderInput["delivery"] }, context, { ...f.deps, setDelivery,
    activeFreeDeliveries: async () => { calls.push("free_deliveries"); return ok(offers); },
    create: async (selection, access) => { calls.push("create"); return f.deps.create(selection, access); } });
  expect(calls).toEqual(["free_deliveries", "create"]);
  expect(setDelivery).toHaveBeenCalledWith(expect.objectContaining({ freeDeliveries: offers }), context);
});

test("a total different from the expected one refuses the order", async () => {
  const f = fixture();
  const inStore = { shiftId: id(60) as RegisterShiftId, sellerId: context.userId, expectedTotal: { amount: 9, currency: "PEN" as const } };
  expect(await createCompleteOrder({ ...input, inStore, payments: [payment], deliverImmediately: true }, context, f.deps)).toMatchObject({ success: false,
    error: { code: "TOTAL_CHANGED", total: { amount: 10, currency: "PEN" }, lines: [{ variantId: input.items[0].variantId, quantity: 1, unitPrice: { amount: 10 }, subtotal: { amount: 10 } }] } });
  expect(f.registerPayment).not.toHaveBeenCalled();
  expect(f.deliver).not.toHaveBeenCalled();
  expect(await createCompleteOrder({ ...input, inStore: { ...inStore, expectedTotal: { amount: 10, currency: "PEN" } } }, context, f.deps)).toMatchObject({ success: true });
});

test("a sale delivered or shipped on saving is created without its day and a pending one keeps it", async () => {
  const scheduledDispatchDate = "2026-12-31" as DispatchDate;
  const home = { method: "home", rateId: "00000000-0000-4000-8000-000000000009", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
    destination: { districtCode: "150122", address: "Street", instructions: null } };
  for (const [flags, expected] of [[{ deliverImmediately: true }, undefined], [{ shipImmediately: true, delivery: { delivery: home, expectedPrice: { amount: 3, currency: "PEN" } } }, undefined],
    [{}, scheduledDispatchDate]] as const) {
    const f = fixture();
    await createCompleteOrder({ ...input, ...flags, scheduledDispatchDate } as unknown as CreateCompleteOrderInput, context, f.deps);
    expect(f.create.mock.calls[0][0].scheduledDispatchDate).toBe(expected);
  }
});

test("a sale of a chat hands one instant to its creation, payments, shipment and delivery; the others hand none", async () => {
  const home = { method: "home", rateId: id(9), recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } }, destination: { districtCode: "150122", address: "Street", instructions: null } };
  for (const chat of [{ chatId: id(71), seenOrderNumber: null }, undefined]) {
    for (const flags of [{ deliverImmediately: true }, { shipImmediately: true, delivery: { delivery: home, expectedPrice: { amount: 3, currency: "PEN" } } }]) {
      const f = fixture();
      const ship = vi.fn(async () => ok(f.order));
      const create = vi.fn(async () => ok(f.order));
      const saved = await createCompleteOrder({ ...input, ...flags, payments: [payment], ...chat ? { chat } : {} } as unknown as CreateCompleteOrderInput, context, { ...f.deps, create, ship, ...chat ? { chatSale: {} as CreateCompleteOrderDependencies["chatSale"] } : {} });
      expect(saved).toMatchObject({ success: true });
      const dates = [create, f.registerPayment, flags.deliverImmediately ? f.deliver : ship].map((step) => (step.mock.calls[0] as unknown[] | undefined)?.[2]);
      expect(dates).toEqual(chat ? [saleInstant, saleInstant, saleInstant] : [undefined, undefined, undefined]);
    }
  }
});
