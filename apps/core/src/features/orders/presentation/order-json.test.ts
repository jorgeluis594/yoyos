import { expect, test } from "vitest";
import { createOrderSchema, listOrdersSchema, orderAggregateSchema } from "@shared/contracts/orders";
import type { CustomerId } from "@core/src/features/customers/domain/customer";
import { mainOrderSchema } from "@core/src/features/orders/presentation/main-order-schema.fixture";
import { toLegacyOrderJson, toOrderAggregateJson } from "@core/src/features/orders/presentation/order-json";
import { buildPendingOrder, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, OrderItemId, UserId } from "@core/src/features/orders/domain/order";
import type { Payment } from "@core/src/features/orders/domain/payment";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

test("parses only primitive order input", () => {
  const valid = { id: id(1), items: [{ variantId: id(2), quantity: 1 }] };
  expect(createOrderSchema.safeParse(valid).success).toBe(true);
  expect(createOrderSchema.safeParse({ ...valid, contactId: id(3) }).success).toBe(false);
  const completed = { ...valid, payment: { method: "digital_wallet" }, delivery: { method: "handover" } };
  expect(createOrderSchema.safeParse(completed).success).toBe(true);
  for (const invalid of ["{", { ...valid, id: "bad" }, { id: id(1) },
    { ...valid, items: [{ variantId: id(2), quantity: 0 }] }, { ...valid, items: [{ variantId: id(2), quantity: 1.5 }] },
    { ...valid, total: 0.01 }, { ...valid, companyId: id(3) }, { ...valid, sellerId: "attacker" },
    { ...valid, completedAt: "2026-09-27T12:00:00.000Z" }, { ...valid, items: [{ variantId: id(2), quantity: 1, unitPrice: 0.01 }] },
    { ...valid, payment: completed.payment }, { ...valid, delivery: completed.delivery },
    { ...valid, payment: null, delivery: null }, { ...completed, payment: { method: "cash" } },
    { ...completed, delivery: { method: "home" } }, { ...completed, payment: { ...completed.payment, id: id(4) } },
    { ...completed, delivery: { ...completed.delivery, address: "Here" } }]) {
    expect(createOrderSchema.safeParse(invalid).success).toBe(false);
  }
});

test("parses all customer filters and validates date and pagination", () => {
  expect(listOrdersSchema.safeParse({}).data).toMatchObject({ page: 1, customer: "all" });
  expect(listOrdersSchema.safeParse({ customer: "general_public", page: "2" }).success).toBe(true);
  expect(listOrdersSchema.safeParse({ completedFrom: "2026-09-27T00:00:00.000Z", completedBefore: "2026-09-28T00:00:00.000Z" }).success).toBe(true);
  for (const invalid of [{ page: "0" }, { page: "1.5" }, { page: "NaN" }, { customer: "contact" },
    { customer: "contact", contactId: id(1) }, { completedFrom: "2026-13-27" }]) {
    expect(listOrdersSchema.safeParse(invalid).success).toBe(false);
  }
});

test("complete creation accepts optional payments and delivery without client-calculated states", () => {
  const input = { id: id(1), items: [{ variantId: id(2), quantity: 1 }],
    payments: [{ paymentId: id(3), amount: { amount: 12, currency: "PEN" }, method: "bank_transfer", deductStockIfPartial: false }],
    delivery: { delivery: { method: "home", rateId: id(4), recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
      destination: { address: "Av. Lima 1", districtCode: "150122", instructions: null } }, expectedPrice: { amount: 2, currency: "PEN" } },
    deliverImmediately: false };
  expect(createOrderSchema.parse(input)).toEqual(input);
  for (const invalid of [{ ...input, status: "completed" }, { ...input, total: 12 },
    { ...input, payments: [{ ...input.payments[0], paymentId: "invalid" }] },
    { ...input, delivery: { ...input.delivery, cost: 0 } }, { ...input, deliverImmediately: "yes" }]) {
    expect(createOrderSchema.safeParse(invalid).success).toBe(false);
  }
});

test("the legacy order JSON keeps each item's stored mentioned price", () => {
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const item = (n: number, mentionedPrice: { amount: ReturnType<typeof money>; units: number } | null) => ({ id: id(n), variantId: id(n + 1), productName: "Camisa",
    variantAttributes: { Talla: "M" }, sku: null, quantity: 2, unitPrice: money(10), subtotal: money(20), mentionedPrice });
  const priced = { amount: money(7.5), units: 2 };
  const order = { number: 1001, id: id(1), companyId: id(9), sellerId: "seller", buyer: null, chatId: null, fromCatalog: false, completedAt: new Date("2026-10-23T00:00:00.000Z"),
    deliveryStatus: "delivered", total: money(40), items: [item(10, priced), item(20, null)] } as unknown as OrderAggregate;
  expect(toLegacyOrderJson(order).items.map((entry) => entry.mentionedPrice)).toEqual([priced, null]);
});

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
function orderWith(payments: readonly Payment[]): OrderAggregate {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1001 as OrderNumber, id: id(2) as OrderId, companyId: id(1) as CompanyId, sellerId: "seller" as UserId,
    customer: { kind: "general_public" }, createdAt: new Date("2026-10-01"), items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId,
      productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: pen(25) }] });
  if (!built.success) throw new Error("Invalid fixture");
  return { ...built.data, payments };
}
const reportedAt = new Date("2026-10-05T10:00:00Z");
const report = { receiptImageId: id(7), reportedAt } as never;
const reported = { id: id(10), orderId: id(2), status: "reported", currency: "PEN", amount: null, method: null, data: report } as unknown as Payment;

test("exposes the notice on a reported payment", () => {
  const occurredAt = new Date("2026-10-05T10:30:00Z");
  const noticed = { ...reported, data: { ...(report as object), amountMismatch: { provider: "yape", amount: pen(20), code: null, occurredAt } } } as unknown as Payment;
  const json = toOrderAggregateJson(orderWith([noticed]), null, { discounts: false, dispatch: false, inStore: false, authors: false });
  expect(json.payments[0]).toMatchObject({ status: "reported", data: { receiptImageId: id(7), reportedAt: reportedAt.toISOString(),
    amountMismatch: { provider: "yape", amount: pen(20), code: null, occurredAt: occurredAt.toISOString() } } });
  expect(toOrderAggregateJson(orderWith([reported]), null, { discounts: false, dispatch: false, inStore: false, authors: false }).payments[0]).toMatchObject({ data: { amountMismatch: null } });
});

test("builds confirmed, voided and rejected payment data from named fields only", () => {
  const confirmation = { confirmedAt: reportedAt, confirmedBy: { kind: "system" }, evidence: { kind: "buyer_report", report },
    walletPayment: { id: id(11), code: "482", occurredAt: reportedAt } };
  const confirmed = { id: id(12), orderId: id(2), status: "confirmed", amount: pen(25), method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: true, data: confirmation };
  const voided = { ...confirmed, id: id(13), status: "voided", data: { ...confirmation, voidedAt: reportedAt, voidedBy: "seller" } };
  const rejected = { id: id(14), orderId: id(2), status: "rejected", currency: "PEN", amount: null, method: null,
    data: { report, rejectedAt: reportedAt, rejectedBy: "seller", reason: null } };
  const json = toOrderAggregateJson(orderWith([confirmed, voided, rejected] as unknown as Payment[]), null, { discounts: false, dispatch: false, inStore: false, authors: false });
  const [jsonConfirmed, jsonVoided, jsonRejected] = json.payments;
  expect(Object.keys(jsonConfirmed).sort()).toEqual(["amount", "data", "id", "method", "orderId", "status", "walletProvider"]);
  expect(Object.keys(jsonConfirmed.data).sort()).toEqual(["confirmedAt", "confirmedBy", "evidence", "walletPayment"]);
  expect(Object.keys(jsonVoided.data).sort()).toEqual(["confirmedAt", "confirmedBy", "evidence", "voidedAt", "voidedBy", "walletPayment"]);
  expect(Object.keys(jsonRejected.data).sort()).toEqual(["reason", "rejectedAt", "rejectedBy", "report"]);
  expect(JSON.stringify(json.payments)).not.toContain("amountMismatch");
  expect(JSON.stringify(json.payments)).not.toContain("deductStockIfPartial");
});

test("an aggregate with customerId serializes through orderAggregateSchema without it", () => {
  const customerId = id(30) as CustomerId;
  const json = toOrderAggregateJson({ ...orderWith([]), customerId }, null, { discounts: false, dispatch: false, inStore: false, authors: false });
  expect(json).not.toHaveProperty("customerId");
  expect(JSON.stringify(json)).not.toContain(customerId);
  expect(toOrderAggregateJson(orderWith([]), null, { discounts: false, dispatch: false, inStore: false, authors: false })).toEqual(json);
  expect(orderAggregateSchema.safeParse(json).success).toBe(true);
});

test("the agreed transit time is only in the answer to a client that sends the header", () => {
  const json = toOrderAggregateJson({ ...orderWith([]), deliveryTransitDays: 2 }, null, { discounts: true, dispatch: false, inStore: false, authors: false });
  expect(json).not.toHaveProperty("deliveryTransitDays");
  expect(json).toEqual(toOrderAggregateJson(orderWith([]), null, { discounts: true, dispatch: false, inStore: false, authors: false }));
  expect(toOrderAggregateJson({ ...orderWith([]), deliveryTransitDays: 2 }, null, { discounts: true, dispatch: true, inStore: false, authors: false })).toMatchObject({ deliveryTransitDays: 2 });
  expect(toOrderAggregateJson(orderWith([]), null, { discounts: true, dispatch: true, inStore: false, authors: false })).toMatchObject({ deliveryTransitDays: null });
});

const listedConfirmation = { confirmedAt: reportedAt, confirmedBy: { kind: "seller", userId: "seller" }, evidence: { kind: "manual" } };
const cashSnapshot = { id: id(40), name: "Efectivo", kind: "cash" };
const walletSnapshot = { id: id(41), name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa Quispe" };

test("projects a cash payment to installed apps as a wallet payment without provider", () => {
  const cash = { id: id(42), orderId: id(2), status: "confirmed", amount: pen(10), method: "cash", paymentMethod: cashSnapshot, deductStockIfPartial: false, data: listedConfirmation };
  const json = toOrderAggregateJson(orderWith([cash] as unknown as Payment[]), null, { discounts: false, dispatch: false, inStore: false, authors: false });
  expect(json.payments[0]).toMatchObject({ method: "digital_wallet" });
  expect(json.payments[0]).not.toHaveProperty("walletProvider");
  expect(orderAggregateSchema.safeParse(json).success).toBe(true);
});

test("never puts the method copy in the order aggregate JSON", () => {
  const wallet = { id: id(43), orderId: id(2), status: "confirmed", amount: pen(10), method: "digital_wallet", walletProvider: "yape", paymentMethod: walletSnapshot,
    deductStockIfPartial: false, data: listedConfirmation };
  const voided = { ...wallet, id: id(44), status: "voided", data: { ...listedConfirmation, voidedAt: reportedAt, voidedBy: "seller" } };
  const json = toOrderAggregateJson(orderWith([wallet, voided] as unknown as Payment[]), null, { discounts: false, dispatch: false, inStore: false, authors: false });
  const text = JSON.stringify(json);
  for (const copied of ["Yape Rosa", "Rosa Quispe", "paymentMethod", id(41)]) expect(text).not.toContain(copied);
  expect(orderAggregateSchema.safeParse(json).success).toBe(true);
});

test("the in-store mark goes only to a client that asks for it", () => {
  const sold = { ...orderWith([]), inStore: { shiftId: id(50), sellerId: "seller" } } as unknown as OrderAggregate;
  const installed = toOrderAggregateJson(sold, null, { discounts: true, dispatch: true, inStore: false, authors: false });
  expect(installed).not.toHaveProperty("inStore");
  const asked = toOrderAggregateJson(sold, null, { discounts: true, dispatch: true, inStore: true, authors: false });
  expect(asked).toEqual({ ...installed, inStore: true });
  expect(orderAggregateSchema.safeParse(asked).success).toBe(true);
  expect(toOrderAggregateJson(orderWith([]), null, { discounts: true, dispatch: true, inStore: true, authors: false })).not.toHaveProperty("inStore");
});

test("who delivered and shipped is sent only to a client that reads it", () => {
  const at = new Date("2026-10-05T11:00:00Z");
  const order: OrderAggregate = { ...orderWith([]), deliveryStatus: "delivered", shippedAt: at, deliveredAt: at, stockDeducted: true, stockDeductedAt: at,
    deliveredMessageId: id(5) as ChatMessageId, shipmentVoucher: { courierName: "Shalom" } };
  const client = { discounts: false, dispatch: false, inStore: false };

  const installed = toOrderAggregateJson(order, null, { ...client, authors: false });
  const asked = toOrderAggregateJson(order, null, { ...client, authors: true });

  expect(mainOrderSchema.safeParse(installed).success).toBe(true);
  expect(mainOrderSchema.safeParse(asked).success).toBe(false);
  expect(asked).toMatchObject({ deliveredBy: "buyer_message", shippedByVoucher: { courier: "Shalom" } });
});

test("the order says that a message delivered it without showing which", () => {
  const at = new Date("2026-10-05T11:00:00Z");
  const delivered: OrderAggregate = { ...orderWith([]), deliveryStatus: "delivered", deliveredAt: at, stockDeducted: true, stockDeductedAt: at };
  const client = { discounts: false, dispatch: false, inStore: false, authors: true };

  const byMessage = toOrderAggregateJson({ ...delivered, deliveredMessageId: id(5) as ChatMessageId }, null, client);

  expect(byMessage.deliveredBy).toBe("buyer_message");
  expect(byMessage).not.toHaveProperty("deliveredMessageId");
  expect(toOrderAggregateJson(delivered, null, client).deliveredBy).toBeNull();
});

test("the order says that a voucher shipped it with the courier's name", () => {
  const at = new Date("2026-10-05T11:00:00Z");
  const shipped: OrderAggregate = { ...orderWith([]), deliveryStatus: "shipped", shippedAt: at, stockDeducted: true, stockDeductedAt: at };
  const client = { discounts: false, dispatch: false, inStore: false, authors: true };

  const byVoucher = toOrderAggregateJson({ ...shipped, shipmentVoucher: { courierName: "Shalom" } }, null, client);

  expect(byVoucher.shippedByVoucher).toEqual({ courier: "Shalom" });
  expect(byVoucher).not.toHaveProperty("shipmentVoucher");
  expect(toOrderAggregateJson(shipped, null, client).shippedByVoucher).toBeNull();
});
