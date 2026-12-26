import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { Payment } from "@core/src/features/orders/domain/order-state-machine";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import { registerPayment, type RegisterPaymentDependencies } from "@core/src/features/orders/application/register-payment";
import { buildPendingOrder } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, OrderItemId, PaymentId, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1) as CompanyId;
const orderId = id(2) as OrderId;
const context = { companyId, userId: "seller" as UserId };
const input = { orderId, paymentId: id(3) as PaymentId, amount: { amount: 10, currency: "PEN" as const },
  choice: { kind: "catalog" as const, method: "digital_wallet" as const }, deductStockIfPartial: false };

function pendingOrder(price = 10) {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1001 as OrderNumber, id: orderId, companyId, sellerId: context.userId, customer: { kind: "general_public" },
    createdAt: new Date("2026-09-29T12:00:00Z"), items: [{ id: id(4) as OrderItemId, variantId: id(5) as VariantId,
      productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: { amount: price, currency: "PEN" } }] });
  if (!built.success) throw new Error("Invalid test order");
  return built.data;
}

const variantId = id(5) as VariantId;

function fixture(outcome: DeductionOutcome, initial = pendingOrder(), stock: unknown = 3n) {
  const events: unknown[] = [];
  const saved: Payment[] = [];
  const order: string[] = [];
  const deps: RegisterPaymentDependencies = {
    transaction: async (_company, work) => work(),
    findOrderForUpdate: async () => ok(initial),
    findPaymentMethodsForPayments: async () => ok(new Map()),
    savePayment: async (payment) => { saved.push(payment); order.push("save"); return ok(null); },
    updatePayment: async () => { throw new Error("Manual payment must be created"); },
    saveCompletion: async () => { throw new Error("Undelivered order cannot be completed"); },
    settleUnreviewedChanges: async () => { throw new Error("Only a completing payment settles the changes"); },
    publishPaymentConfirmed: async (event) => { events.push(event); order.push("publish"); return ok(outcome); },
    findVariantStock: async (due) => ok(new Map(due.map((order) => [order.id, new Map([[variantId, stock]])]))),
    clock: () => new Date("2026-09-30T12:00:00Z"),
  };
  return { deps, events, saved, order };
}

test("records a covering payment with short stock and returns the waiting order", async () => {
  const f = fixture({ kind: "short", shortItems: [{ variantId, available: 0 as never }] });
  expect(await registerPayment(input, context, f.deps)).toMatchObject({ success: true,
    data: { order: { stockDeducted: false, payments: [{ id: input.paymentId }] }, stockDue: { kind: "waiting", shortItems: [{ variantId, available: 0 }] } } });
  expect(f.order).toEqual(["save", "publish"]);
  expect(f.events).toEqual([{ companyId, orderId, paymentId: input.paymentId }]);
});

test("records a covering payment with enough stock and returns the deducted order", async () => {
  const f = fixture({ kind: "deducted", stock: new Map(), deductedAt: new Date("2026-09-30T12:00:00Z"), warehouseId: "w" as never });
  expect(await registerPayment(input, context, f.deps)).toMatchObject({ success: true, data: { order: { stockDeducted: true }, stockDue: null } });
});

test("records the payment when the deduction fails with invalid stock data", async () => {
  const f = fixture({ kind: "failed", stage: "lock_stock", errorCode: "INVALID_STORED_DATA" }, pendingOrder(), -4n);
  expect(await registerPayment(input, context, f.deps)).toMatchObject({ success: true, data: { order: { stockDeducted: false }, stockDue: { kind: "deducting" } } });
  const contended = fixture({ kind: "failed", stage: "lock_stock", errorCode: "LOCK_TIMEOUT" }, pendingOrder(), 5n);
  expect(await registerPayment(input, context, contended.deps)).toMatchObject({ success: true, data: { stockDue: { kind: "deducting" } } });
  const short = fixture({ kind: "failed", stage: "deduct_stock", errorCode: "DEADLOCK" }, pendingOrder(), 0n);
  expect(await registerPayment(input, context, short.deps)).toMatchObject({ success: true, data: { stockDue: { kind: "waiting", shortItems: [{ available: 0 }] } } });
});

test("stores the partial deduction request on the confirmation", async () => {
  const f = fixture({ kind: "not_due" });
  await registerPayment({ ...input, deductStockIfPartial: true }, context, f.deps);
  expect(f.saved[0]).toMatchObject({ status: "confirmed", deductStockIfPartial: true });
  const plain = fixture({ kind: "not_due" });
  await registerPayment(input, context, plain.deps);
  expect(plain.saved[0]).toMatchObject({ deductStockIfPartial: false });
});

test("a transaction-ending failure of the deduction fails the whole payment", async () => {
  const f = fixture({ kind: "not_due" });
  const ending = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "closed", transactionEnding: true as const };
  expect(await registerPayment(input, context, { ...f.deps, publishPaymentConfirmed: async () => ({ success: false, error: ending }) }))
    .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("a repeated approval publishes nothing and returns the current order", async () => {
  const first = fixture({ kind: "not_due" });
  const created = await registerPayment(input, context, first.deps);
  if (!created.success) throw new Error("setup");
  const replay = fixture({ kind: "not_due" }, { ...created.data.order, stockDeducted: false });
  expect(await registerPayment(input, context, replay.deps)).toMatchObject({ success: true, data: { order: { payments: [{ id: input.paymentId }] }, stockDue: { kind: "deducting" } } });
  expect(replay.events).toEqual([]);
  expect(replay.saved).toEqual([]);
});

test("rejects S/ 999 on a S/ 60 order and saves nothing", async () => {
  const f = fixture({ kind: "not_due" }, pendingOrder(60));
  expect(await registerPayment({ ...input, amount: { amount: 999, currency: "PEN" } }, context, f.deps)).toEqual({ success: false,
    error: { code: "PAYMENT_EXCEEDS_BALANCE", message: "Payment exceeds the pending balance", balanceDue: { amount: 60, currency: "PEN" } } });
  expect(f.saved).toEqual([]);
  expect(f.events).toEqual([]);
});

test("rejects approving a buyer report for more than the balance and keeps the report", async () => {
  const reported = { id: input.paymentId, orderId, status: "reported", currency: "PEN",
    amount: null, method: null, data: { receiptImageId: id(6), reportedAt: new Date("2026-09-29T13:00:00Z") } } as unknown as Payment;
  const f = fixture({ kind: "not_due" }, { ...pendingOrder(), payments: [reported] });
  const updated: unknown[] = [];
  const result = await registerPayment({ ...input, source: "buyer_report", amount: { amount: 999, currency: "PEN" } }, context,
    { ...f.deps, updatePayment: async (payment) => { updated.push(payment); return ok(null); } });
  expect(result).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: { amount: 10, currency: "PEN" } } });
  expect(updated).toEqual([]);
  expect(f.saved).toEqual([]);
});


const methodId = (n: number) => id(900 + n) as PaymentMethodId;
const interbank: PaymentMethodSnapshotSource = { id: methodId(1), name: "Interbank", kind: "bank_transfer", bank: "Interbank", holder: "Ana", accountNumber: "0012", cci: null };
const listed = (n: number) => ({ ...input, choice: { kind: "listed" as const, paymentMethodId: methodId(n) } });
const withMethods = (f: ReturnType<typeof fixture>, sources: readonly PaymentMethodSnapshotSource[], reads: unknown[] = []) =>
  ({ ...f.deps, findPaymentMethodsForPayments: async (ids: readonly PaymentMethodId[]) => { reads.push(ids); return ok(new Map(sources.map((source) => [source.id, source]))); } });

test("confirms a payment with a listed method keeping its id and a copy of its name and data", async () => {
  const f = fixture({ kind: "not_due" });
  const reads: unknown[] = [];
  expect(await registerPayment(listed(1), context, withMethods(f, [interbank], reads))).toMatchObject({ success: true });
  expect(reads).toEqual([[methodId(1)]]);
  expect(f.saved).toMatchObject([{ status: "confirmed", method: "bank_transfer",
    paymentMethod: { id: methodId(1), name: "Interbank", kind: "bank_transfer", bank: "Interbank", holder: "Ana", accountNumber: "0012", cci: null } }]);
  expect(f.saved[0]).not.toHaveProperty("walletProvider");
});

test("accepts a payment whose method was deleted", async () => {
  // The companies read answers deleted rows too, so a queued payment with a deleted method resolves like any other.
  const f = fixture({ kind: "not_due" });
  expect(await registerPayment(listed(1), context, withMethods(f, [interbank]))).toMatchObject({ success: true });
  expect(f.saved).toHaveLength(1);
});

test("refuses a payment whose method is not found and records nothing", async () => {
  const f = fixture({ kind: "not_due" });
  expect(await registerPayment(listed(2), context, withMethods(f, [interbank]))).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND", paymentMethodId: methodId(2) } });
  expect(f.saved).toEqual([]);
  expect(f.events).toEqual([]);
});

test("a catalog payment reads no method", async () => {
  const f = fixture({ kind: "not_due" });
  const reads: unknown[] = [];
  expect(await registerPayment(input, context, withMethods(f, [], reads))).toMatchObject({ success: true });
  expect(reads).toEqual([]);
  expect(f.saved[0]).not.toHaveProperty("paymentMethod");
});

test("replays a confirmed payment with the same method id even after the method was renamed", async () => {
  const first = fixture({ kind: "not_due" });
  expect(await registerPayment(listed(1), context, withMethods(first, [interbank]))).toMatchObject({ success: true });
  const stored = first.saved[0];
  const replay = fixture({ kind: "not_due" }, { ...pendingOrder(), payments: [stored] });
  expect(await registerPayment(listed(1), context, withMethods(replay, [{ ...interbank, name: "Interbank soles" } as PaymentMethodSnapshotSource]))).toMatchObject({ success: true });
  expect(replay.saved).toEqual([]);
  expect(replay.events).toEqual([]);
});

test("treats the same payment id with another method id as a conflict", async () => {
  const first = fixture({ kind: "not_due" });
  await registerPayment(listed(1), context, withMethods(first, [interbank]));
  const replay = fixture({ kind: "not_due" }, { ...pendingOrder(), payments: [first.saved[0]] });
  const other = { ...interbank, id: methodId(2) } as PaymentMethodSnapshotSource;
  expect(await registerPayment(listed(2), context, withMethods(replay, [other]))).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
});

test("replays a listed payment after its method's provider changed", async () => {
  const wallet: PaymentMethodSnapshotSource = { id: methodId(3), name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa", walletProvider: "yape" };
  const first = fixture({ kind: "not_due" });
  await registerPayment(listed(3), context, withMethods(first, [wallet]));
  const replay = fixture({ kind: "not_due" }, { ...pendingOrder(), payments: [first.saved[0]] });
  const renamed = { ...wallet, provider: "Yape QR", walletProvider: null };
  expect(await registerPayment(listed(3), context, withMethods(replay, [renamed]))).toMatchObject({ success: true });
});
