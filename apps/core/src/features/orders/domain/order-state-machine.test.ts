import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { describe, expect, test } from "vitest";
import { buildPendingCatalogOrder, buildPendingOrder, orderForSaleDocumentOf, orderSource, orderStateMachine, previewOrderTotal, type CourierId, type OrderAggregate, type DeliverySnapshot, type DeliveryPricing } from "@core/src/features/orders/domain/order-state-machine";
import type { ConfirmedPayment, RejectedPayment, ReportedPayment, RejectionReason } from "@core/src/features/orders/domain/payment";
import type { CompanyId, OrderId, OrderItemId, PaymentId, PositiveInteger, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";
import type { DeliveryDistrict } from "@shared/locations";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const createdAt = new Date("2026-09-29T12:00:00Z");
const paymentAt = new Date("2026-09-30T12:00:00Z");
const stockAt = new Date("2026-09-30T13:00:00Z");
const cancelAt = new Date("2026-09-30T14:00:00Z");
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = (): OrderAggregate => ({
  branchId: testBranchId,
  number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId,
  buyerContact: null, buyer: null, fromCatalog: false, checkoutEnabledAt: null, checkoutConfirmedAt: null, createdAt, scheduledDispatchDate: null, deliveryTransitDays: null, shippedAt: null, deliveredAt: null, completedAt: null, cancelled: false, cancelledAt: null, stockDeductedAt: null, stockWarehouseId: null, taxSubmissionLock: null, billing: null,
  items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId, productName: "Item", variantAttributes: {}, sku: null,
    quantity: 1 as PositiveInteger, unitPrice: money(10), subtotal: money(10), stockDeductedQuantity: 0 }],
  payments: [], delivery: null, deliveryStatus: "pending", stockDeducted: false,
  itemsTotal: money(10), deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10),
});
const payment = (n: number, amount: number): ConfirmedPayment => ({ id: id(n) as PaymentId, orderId: id(1) as OrderId,
  status: "confirmed", amount: money(amount), method: "digital_wallet", deductStockIfPartial: false,
  data: { confirmedAt: paymentAt, confirmedBy: { kind: "seller", userId: "seller" as UserId }, evidence: { kind: "manual" } } });
/** The order of `order()` repriced to `amount` (single line), with the given payments. */
const worth = (amount: number, payments: OrderAggregate["payments"] = []): OrderAggregate => ({ ...order(), itemsTotal: money(amount), total: money(amount), payments,
  items: [{ ...order().items[0]!, unitPrice: money(amount), subtotal: money(amount) }] });
const pricing = { quotationId: id(20), rateId: id(21), optionId: id(22), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null } as DeliveryPricing;
const catalogAgency = { id: id(9), name: "Branch", address: "Av. Test 123", location: { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" } } as unknown as Extract<DeliverySnapshot, { method: "agency" }>["agency"];
const limaDistrict = { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima" } as unknown as DeliveryDistrict;
const home: DeliverySnapshot = { method: "home", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
  destination: { ...limaDistrict, address: "Av. Lima 123", instructions: null }, pricing, recordedBy: { kind: "seller", userId: "seller" as UserId } };

describe("pending order construction", () => {
  test("preserves identity and snapshots while leaving payment, delivery and stock pending", () => {
    const input = { branchId: testBranchId, number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId,
      customer: { kind: "general_public" as const }, createdAt,
      items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId, productName: "Item", variantAttributes: { Size: "M" },
        sku: null, quantity: 3, unitPrice: money(0.1) }] };
    const built = buildPendingOrder(input);
    expect(built).toMatchObject({ success: true, data: { id: id(1), createdAt, deliveredAt: null, completedAt: null, cancelled: false,
      payments: [], delivery: null, deliveryStatus: "pending", stockDeducted: false, cancelledAt: null, stockDeductedAt: null, stockWarehouseId: null,
      itemsTotal: money(0.3), deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(0.3),
      items: [{ subtotal: money(0.3), variantAttributes: { Size: "M" } }] } });
    if (!built.success) return;
    input.items[0].variantAttributes.Size = "L";
    expect(built.data.items[0].variantAttributes).toEqual({ Size: "M" });
    expect(orderStateMachine.getLifecycle(built.data)).toEqual({ success: true, data: { status: "active", completedAt: null } });
  });

  test("rejects empty, repeated, invalidly priced and mixed currency items", () => {
    const input = { branchId: testBranchId, number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId,
      customer: { kind: "general_public" as const }, createdAt,
      items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId, productName: "Item", variantAttributes: {},
        sku: null, quantity: 1, unitPrice: money(10) }] };
    expect(buildPendingOrder({ ...input, items: [] })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(buildPendingOrder({ ...input, items: [input.items[0], input.items[0]] })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(buildPendingOrder({ ...input, items: [{ ...input.items[0], unitPrice: money(0.001) }] }))
      .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(buildPendingOrder({ ...input, items: [input.items[0], { ...input.items[0], id: id(5) as OrderItemId,
      variantId: id(6) as VariantId, unitPrice: { amount: 1, currency: "USD" as const } }] }))
      .toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
  });

  test("a null seller is built for a chat or catalog order, a blank one never", () => {
    const input = { branchId: testBranchId, number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId,
      customer: { kind: "general_public" as const }, createdAt,
      items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId, productName: "Item", variantAttributes: {},
        sku: null, quantity: 1, unitPrice: money(10) }] };
    for (const sellerId of [undefined, ""]) {
      expect(buildPendingOrder({ ...input, sellerId: sellerId as unknown as UserId })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    }
    expect(buildPendingOrder({ ...input, sellerId: null })).toMatchObject({ success: true, data: { sellerId: null, fromCatalog: false } });
    expect(buildPendingCatalogOrder(input)).toMatchObject({ success: true, data: { sellerId: null, fromCatalog: true } });
  });

  test("every creation path enables the checkout at the creation instant", () => {
    const input = { branchId: testBranchId, number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId,
      customer: { kind: "general_public" as const }, createdAt,
      items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId, productName: "Item", variantAttributes: {},
        sku: null, quantity: 1, unitPrice: money(10) }] };
    for (const built of [buildPendingOrder({ ...input, sellerId: "seller" as UserId }), buildPendingCatalogOrder(input)]) {
      expect(built).toMatchObject({ success: true, data: { checkoutEnabledAt: createdAt, checkoutConfirmedAt: null } });
      if (built.success) expect(built.data.checkoutEnabledAt).not.toBe(createdAt);
    }
  });
});

describe("order payment and lifecycle", () => {
  test("derives pending, covered and excess amounts without changing the order", () => {
    const initial = order();
    expect(orderStateMachine.getPaymentSummary(initial)).toMatchObject({ success: true, data: {
      status: "pending", paidAmount: money(0), balanceDue: money(10), overpaidAmount: money(0) } });
    const paid = orderStateMachine.registerPayment(initial, payment(5, 10));
    expect(paid).toMatchObject({ success: true });
    if (!paid.success) return;
    expect(orderStateMachine.getPaymentSummary(paid.data)).toMatchObject({ success: true, data: {
      status: "paid", paidAmount: money(10), balanceDue: money(0), overpaidAmount: money(0) } });
    expect(orderStateMachine.getLifecycle(paid.data)).toEqual({ success: true, data: { status: "active", completedAt: null } });
    // The excess only arises when an edit lowers the total below what was already received.
    const lowered = worth(9.75, paid.data.payments);
    expect(orderStateMachine.getPaymentSummary(lowered)).toMatchObject({ success: true, data: {
      status: "paid", paidAmount: money(10), balanceDue: money(0), overpaidAmount: money(0.25) } });
    expect(initial.payments).toEqual([]);
  });

  test("recognizes the same payment ID and rejects different data or invalid amounts", () => {
    const paid = orderStateMachine.registerPayment(order(), payment(5, 4));
    if (!paid.success) throw new Error("Expected payment");
    expect(orderStateMachine.registerPayment(paid.data, { ...payment(5, 4), data: { ...payment(5, 4).data, confirmedAt: new Date("2026-10-01") } }))
      .toEqual({ success: true, data: paid.data });
    expect(orderStateMachine.registerPayment(paid.data, payment(5, 5))).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
    expect(orderStateMachine.registerPayment(order(), payment(5, 0.001))).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT" } });
    expect(orderStateMachine.registerPayment(order(), { ...payment(5, 1), amount: { amount: 1, currency: "USD" } }))
      .toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
  });

  test("completes a delivered order with the payment that fills its balance", () => {
    const delivered = { ...order(), payments: [payment(5, 4)], stockDeducted: true, stockDeductedAt: createdAt,
      deliveryStatus: "delivered" as const, deliveredAt: createdAt };
    expect(orderStateMachine.registerPayment(delivered, payment(6, 6))).toMatchObject({ success: true,
      data: { completedAt: paymentAt, payments: [{ id: id(5) }, { id: id(6) }] } });
  });

  test("rejects accumulated payments outside the supported range", () => {
    const enormous = worth(9_999_999_999_999.99, [payment(5, 9_999_999_999_999.99)]);
    expect(orderStateMachine.registerPayment(enormous, payment(6, 0.01))).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE" } });
  });

  describe("pending balance rule", () => {
    const reportedPayment = (n: number): ReportedPayment => ({ id: id(n) as PaymentId, orderId: id(1) as OrderId, status: "reported",
      currency: "PEN", amount: null, method: null, data: { receiptImageId: id(90) as ReportedPayment["data"]["receiptImageId"], reportedAt: paymentAt } });
    const rejectedPayment = (n: number): RejectedPayment => ({ ...reportedPayment(n), status: "rejected",
      data: { report: reportedPayment(n).data, rejectedBy: "seller" as UserId, rejectedAt: paymentAt, reason: "No coincide" as RejectionReason } });
    const withPayments = (...payments: OrderAggregate["payments"]): OrderAggregate => ({ ...order(), payments });

    test("rejects a payment above the pending balance with the balance in the error", () => {
      const result = orderStateMachine.registerPayment(worth(60, [payment(5, 20)]), payment(6, 999));
      expect(result).toEqual({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", message: "Payment exceeds the pending balance", balanceDue: money(40) } });
      expect(orderStateMachine.registerPayment(order(), payment(5, 10.01))).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: money(10) } });
    });

    test("accepts a payment equal to the pending balance", () => {
      const partial = withPayments(payment(5, 4));
      expect(orderStateMachine.registerPayment(partial, payment(6, 6))).toMatchObject({ success: true });
      const cents = worth(0.3, [payment(5, 0.1)]);
      expect(orderStateMachine.registerPayment(cents, payment(6, 0.2))).toMatchObject({ success: true });
    });

    test("ignores reported, rejected and voided payments when computing the balance", () => {
      const covered = orderStateMachine.registerPayment(order(), payment(7, 10));
      if (!covered.success) throw new Error("Expected payment");
      const voided = orderStateMachine.voidConfirmedPayment(covered.data, id(7) as PaymentId, "seller" as UserId, paymentAt);
      if (!voided.success) throw new Error("Expected void");
      const mixed = { ...voided.data, payments: [...voided.data.payments, reportedPayment(8), rejectedPayment(9)] };
      expect(orderStateMachine.getPaymentSummary(mixed)).toMatchObject({ success: true, data: { balanceDue: money(10) } });
      expect(orderStateMachine.registerPayment(mixed, payment(10, 10))).toMatchObject({ success: true });
      expect(orderStateMachine.registerPayment(mixed, payment(10, 10.01))).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: money(10) } });
    });

    test("approving a report is held to the same balance", () => {
      const initial = withPayments(payment(5, 4), reportedPayment(6));
      expect(orderStateMachine.registerPayment(initial, { ...payment(6, 7), data: { ...payment(6, 7).data, evidence: { kind: "buyer_report", report: reportedPayment(6).data } } }))
        .toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: money(6) } });
    });

    test("returns the order unchanged for a replay of a payment that already filled the balance", () => {
      const paid = orderStateMachine.registerPayment(order(), payment(5, 10));
      if (!paid.success) throw new Error("Expected payment");
      expect(orderStateMachine.registerPayment(paid.data, payment(5, 10))).toEqual({ success: true, data: paid.data });
    });

    test("rejects any payment on an order that is already paid", () => {
      const paid = orderStateMachine.registerPayment(order(), payment(5, 10));
      if (!paid.success) throw new Error("Expected payment");
      expect(orderStateMachine.registerPayment(paid.data, payment(6, 0.01))).toMatchObject({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: money(0) } });
    });
  });
});

describe("delivery and stock transitions", () => {
  test("replaces delivery cost and charge while retaining payments and item prices", () => {
    const initial = orderStateMachine.registerPayment(order(), payment(5, 10));
    if (!initial.success) throw new Error("Expected payment");
    const free = orderStateMachine.setDelivery(initial.data, { resolved: { delivery: home, cost: money(0), dispatch: null } });
    expect(free).toMatchObject({ success: true, data: { deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10) } });
    if (!free.success) return;
    const charged = orderStateMachine.setDelivery(free.data, { resolved: { delivery: home, cost: money(2), dispatch: null } });
    expect(charged).toMatchObject({ success: true, data: { deliveryCost: money(2), deliveryCharge: money(2), extraFeeCharge: money(0), total: money(12) } });
    if (!charged.success) return;
    expect(orderStateMachine.getPaymentSummary(charged.data)).toMatchObject({ success: true, data: { status: "pending", balanceDue: money(2) } });
    expect(charged.data.items).toBe(initial.data.items);
    expect(charged.data.payments).toBe(initial.data.payments);
  });

  test("requires documented agency recipient and validates identity at runtime", () => {
    const pending = { method: "agency", destination: limaDistrict, pricing, courier: { id: id(8), name: "Courier" }, agency: catalogAgency, recordedBy: { kind: "seller", userId: "seller" as UserId } };
    const invalid = { ...pending, recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } };
    expect(orderStateMachine.setDelivery(order(), { resolved: { delivery: invalid as unknown as DeliverySnapshot, cost: money(1), dispatch: null } }))
      .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    const agency: DeliverySnapshot = { method: "agency", destination: limaDistrict, pricing, courier: { id: id(8) as CourierId, name: "Courier" }, agency: catalogAgency, recipient: { name: "Ana", phone: "999", identity: {
      kind: "document", documentType: "passport", document: "A-001" } }, recordedBy: { kind: "seller", userId: "seller" as UserId } };
    expect(orderStateMachine.setDelivery(order(), { resolved: { delivery: agency, cost: money(0), dispatch: null } }))
      .toMatchObject({ success: true, data: { delivery: agency } });
    for (const change of [{ agency: "Lima" }, { courier: null }, { agency: null }, { agency: { ...catalogAgency, location: undefined } }]) {
      expect(orderStateMachine.setDelivery(order(), { resolved: { delivery: { ...agency, ...change } as unknown as DeliverySnapshot, cost: money(0), dispatch: null } }))
        .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    }
  });

  test("deducts only when requested for partial payment, automatically when covered, and only once", () => {
    const partial = orderStateMachine.registerPayment(order(), payment(5, 4));
    if (!partial.success) throw new Error("Expected payment");
    expect(orderStateMachine.planStockDeduction(partial.data, false, stockAt)).toMatchObject({ success: true, data: { kind: "none", reason: "not_requested" } });
    const requested = orderStateMachine.planStockDeduction(partial.data, true, stockAt);
    expect(requested).toMatchObject({ success: true, data: { kind: "deduct", nextOrder: { stockDeducted: true } } });
    if (!requested.success) return;
    expect(partial.data.stockDeducted).toBe(false);
    expect(orderStateMachine.planStockDeduction(requested.data.nextOrder, true, stockAt)).toMatchObject({ success: true, data: { kind: "none", reason: "already_deducted" } });
    const covered = orderStateMachine.registerPayment(partial.data, payment(6, 6));
    if (!covered.success) throw new Error("Expected payment");
    expect(orderStateMachine.planStockDeduction(covered.data, false, stockAt)).toMatchObject({ success: true, data: { kind: "deduct" } });
  });

  test("requires payment and stock, then ships and completes at the supplied time", () => {
    expect(orderStateMachine.registerShipment(order(), new Date("2026-10-14T15:00:00Z"))).toMatchObject({ success: false, error: { code: "PAYMENT_REQUIRED" } });
    const paid = orderStateMachine.registerPayment(order(), payment(5, 10));
    if (!paid.success) throw new Error("Expected payment");
    expect(orderStateMachine.registerDelivery(paid.data, paymentAt)).toMatchObject({ success: false, error: { code: "STOCK_NOT_DEDUCTED" } });
    const deducted = orderStateMachine.planStockDeduction(paid.data, false, stockAt);
    if (!deducted.success) throw new Error("Expected deduction plan");
    const shipped = orderStateMachine.registerShipment(deducted.data.nextOrder, new Date("2026-10-14T15:00:00Z"));
    expect(shipped).toMatchObject({ success: true, data: { deliveryStatus: "shipped", shippedAt: new Date("2026-10-14T15:00:00Z"), completedAt: null } });
    if (!shipped.success) return;
    expect(shipped.data.payments).toEqual(deducted.data.nextOrder.payments);
    expect(orderStateMachine.setDelivery(shipped.data, { resolved: { delivery: home, cost: money(1), dispatch: null } }))
      .toMatchObject({ success: false, error: { code: "DELIVERY_LOCKED" } });
    const delivered = orderStateMachine.registerDelivery(shipped.data, paymentAt);
    expect(delivered).toMatchObject({ success: true, data: { deliveryStatus: "delivered", deliveredAt: paymentAt, completedAt: paymentAt } });
    if (!delivered.success) return;
    expect(delivered.data.payments).toEqual(shipped.data.payments);
    expect(orderStateMachine.getLifecycle(delivered.data)).toEqual({ success: true, data: { status: "completed", completedAt: paymentAt } });
    expect(orderStateMachine.getLifecycle({ ...delivered.data, deliveredAt: null }))
      .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(orderStateMachine.registerShipment(delivered.data, new Date("2026-10-14T15:00:00Z"))).toMatchObject({ success: false, error: { code: "INVALID_TRANSITION" } });
  });

  test("completes an immediate handover directly from pending delivery without logistics data", () => {
    const paid = orderStateMachine.registerPayment(order(), payment(5, 10));
    if (!paid.success) throw new Error("Expected payment");
    const deducted = orderStateMachine.planStockDeduction(paid.data, false, stockAt);
    if (!deducted.success) throw new Error("Expected deduction plan");
    expect(orderStateMachine.registerDelivery(deducted.data.nextOrder, paymentAt)).toMatchObject({ success: true, data: {
      delivery: null, deliveryStatus: "delivered", completedAt: paymentAt, payments: paid.data.payments } });
  });

  test("delivers with a partial confirmed payment, keeping the balance and no completion date until covered", () => {
    expect(orderStateMachine.registerDelivery(order(), paymentAt)).toMatchObject({ success: false, error: { code: "PAYMENT_REQUIRED" } });
    const partial = orderStateMachine.registerPayment(order(), payment(4, 4));
    if (!partial.success) throw new Error("Expected payment");
    const deducted = orderStateMachine.planStockDeduction(partial.data, true, stockAt);
    if (!deducted.success) throw new Error("Expected deduction plan");
    const shipped = orderStateMachine.registerShipment(deducted.data.nextOrder, new Date("2026-10-14T15:00:00Z"));
    if (!shipped.success) throw new Error("Expected shipment");
    for (const source of [deducted.data.nextOrder, shipped.data]) {
      const delivered = orderStateMachine.registerDelivery(source, paymentAt);
      expect(delivered).toMatchObject({ success: true, data: { deliveryStatus: "delivered", deliveredAt: paymentAt, completedAt: null } });
      if (!delivered.success) continue;
      expect(orderStateMachine.getLifecycle(delivered.data)).toEqual({ success: true, data: { status: "active", completedAt: null } });
    }
  });

  test("a payment that covers a delivered order completes it and voiding it reopens the balance", () => {
    const partial = orderStateMachine.registerPayment(order(), payment(4, 4));
    if (!partial.success) throw new Error("Expected payment");
    const deducted = orderStateMachine.planStockDeduction(partial.data, true, stockAt);
    if (!deducted.success) throw new Error("Expected deduction plan");
    const delivered = orderStateMachine.registerDelivery(deducted.data.nextOrder, paymentAt);
    if (!delivered.success) throw new Error("Expected delivery");
    const covered = orderStateMachine.registerPayment(delivered.data, payment(6, 6));
    expect(covered).toMatchObject({ success: true, data: { deliveredAt: paymentAt, completedAt: payment(6, 6).data.confirmedAt } });
    if (!covered.success) return;
    expect(orderStateMachine.getLifecycle(covered.data)).toMatchObject({ success: true, data: { status: "completed" } });
    const voided = orderStateMachine.voidConfirmedPayment(covered.data, payment(6, 6).id, "seller" as UserId, paymentAt);
    expect(voided).toMatchObject({ success: true, data: { deliveredAt: paymentAt, completedAt: null } });
  });

  test("cancelling an order with a live sale document is allowed and keeps the lock", () => {
    const taxSubmissionLock = { saleDocumentId: id(70), status: "issued" } as const;
    const cancelled = orderStateMachine.cancel({ ...order(), taxSubmissionLock }, cancelAt);
    expect(cancelled).toMatchObject({ success: true, data: { emitOrderCancelled: true, nextOrder: { cancelled: true, taxSubmissionLock } } });
  });

  test("cancels before dispatch, requests one restoration and preserves payments", () => {
    const paid = orderStateMachine.registerPayment(order(), payment(5, 10));
    if (!paid.success) throw new Error("Expected payment");
    const deducted = orderStateMachine.planStockDeduction(paid.data, false, stockAt);
    if (!deducted.success) throw new Error("Expected deduction plan");
    const cancelled = orderStateMachine.cancel(deducted.data.nextOrder, cancelAt);
    expect(cancelled).toMatchObject({ success: true, data: { emitOrderCancelled: true, nextOrder: { cancelled: true, stockDeducted: true } } });
    if (!cancelled.success) return;
    expect(cancelled.data.nextOrder.payments).toEqual(paid.data.payments);
    expect(orderStateMachine.getLifecycle(cancelled.data.nextOrder)).toEqual({ success: true, data: { status: "cancelled", completedAt: null } });
    expect(orderStateMachine.cancel(cancelled.data.nextOrder, new Date(cancelAt.getTime() + 1000))).toMatchObject({ success: true, data: { emitOrderCancelled: false } });
    expect(orderStateMachine.registerPayment(cancelled.data.nextOrder, payment(6, 1))).toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
    expect(orderStateMachine.planStockDeduction(cancelled.data.nextOrder, true, stockAt)).toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
    const shipped = orderStateMachine.registerShipment(deducted.data.nextOrder, new Date("2026-10-14T15:00:00Z"));
    if (!shipped.success) throw new Error("Expected shipment");
    expect(orderStateMachine.cancel(shipped.data, cancelAt)).toMatchObject({ success: false, error: { code: "INVALID_TRANSITION" } });
  });
  test.each([0, 3, 10])("cancellation preserves payment amount %s and all order values", amount => {
    const base = order();
    const paid = amount ? orderStateMachine.registerPayment(base, payment(5, amount)) : { success: true as const, data: base };
    if (!paid.success) throw new Error("Expected payment");
    for (const stockDeducted of [false, true]) {
      const before = { ...paid.data, stockDeducted, stockDeductedAt: stockDeducted ? stockAt : null };
      expect(orderStateMachine.cancel(before, cancelAt)).toEqual({ success: true, data: {
        nextOrder: { ...before, cancelled: true, cancelledAt: cancelAt }, emitOrderCancelled: true,
      } });
    }
  });
  test("cancellation propagates aggregate and payment validation errors", () => {
    expect(orderStateMachine.cancel({ ...order(), total: money(-1) }, cancelAt)).toMatchObject({ error: { code: "INVALID_ORDER" } });
    expect(orderStateMachine.cancel({ ...order(), payments: [{ ...payment(5, 1), amount: money(-1) }] }, cancelAt)).toMatchObject({ error: { code: "INVALID_PAYMENT" } });
    expect(orderStateMachine.cancel({ ...order(), payments: [{ ...payment(5, 1), amount: { amount: 1, currency: "USD" } }] }, cancelAt)).toMatchObject({ error: { code: "CURRENCY_MISMATCH" } });
    expect(orderStateMachine.cancel({ ...order(), cancelled: true, cancelledAt: cancelAt, deliveryStatus: "shipped", stockDeducted: true, stockDeductedAt: stockAt }, cancelAt)).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
  });

});

describe("chat order item operations", () => {
  const item = (n: number, variant: number, quantity: number, unit: number) => ({ id: id(n) as OrderItemId, variantId: id(variant) as VariantId, productName: `Item ${variant}`,
    variantAttributes: {}, sku: null, quantity: quantity as PositiveInteger, unitPrice: money(unit), subtotal: money(unit * quantity), stockDeductedQuantity: 0 });
  const two = (): OrderAggregate => ({ ...order(), items: [item(3, 4, 2, 10), item(5, 6, 1, 5)], itemsTotal: money(25), total: money(25) });
  const newItemId = () => id(90) as OrderItemId;

  test("appendItems adds the given quantity and keeps the mentioned price", () => {
    const price = { amount: money(8), units: 1 };
    const result = orderStateMachine.appendItems(two(), [{ variantId: id(7) as VariantId, productName: "New", variantAttributes: {}, sku: null, unitPrice: money(10), quantity: 3 as PositiveInteger, mentionedPrice: price }], newItemId);
    expect(result).toMatchObject({ success: true, data: { itemsTotal: money(55), items: [{}, {}, { quantity: 3, mentionedPrice: price }] } });
  });

  test("removeItem recalculates totals and refuses to empty the order", () => {
    expect(orderStateMachine.removeItem(two(), id(5) as OrderItemId)).toMatchObject({ success: true, data: { itemsTotal: money(20), total: money(20) } });
    expect(orderStateMachine.removeItem(order(), id(3) as OrderItemId)).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(orderStateMachine.removeItem(two(), id(99) as OrderItemId)).toMatchObject({ success: false });
  });

  test("setItemQuantity recalculates the total and rejects non positive or fractional quantities", () => {
    expect(orderStateMachine.setItemQuantity(two(), id(3) as OrderItemId, 5)).toMatchObject({ success: true, data: { itemsTotal: money(55), items: [{ subtotal: money(50) }, {}] } });
    expect(orderStateMachine.setItemQuantity(two(), id(3) as OrderItemId, 0)).toMatchObject({ success: false });
    expect(orderStateMachine.setItemQuantity(two(), id(3) as OrderItemId, 1.5)).toMatchObject({ success: false });
  });

  test("replaceItemVariant keeps position and quantity, or merges into an existing variant", () => {
    const variant = (n: number, amount: number) => ({ variantId: id(n) as VariantId, productName: `Item ${n}`, variantAttributes: {}, sku: null, unitPrice: money(amount) });
    expect(orderStateMachine.replaceItemVariant(two(), id(3) as OrderItemId, variant(8, 12), null, newItemId))
      .toMatchObject({ success: true, data: { itemsTotal: money(29), items: [{ id: id(90), variantId: id(8), quantity: 2 }, { id: id(5) }] } });
    expect(orderStateMachine.replaceItemVariant(two(), id(3) as OrderItemId, variant(6, 5), null, newItemId))
      .toMatchObject({ success: true, data: { itemsTotal: money(15), items: [{ id: id(5), quantity: 3 }] } });
  });

  test("setItemMentionedPrice stores and clears the price without changing totals", () => {
    const price = { amount: money(3), units: 2 };
    const set = orderStateMachine.setItemMentionedPrice(two(), id(5) as OrderItemId, price);
    expect(set).toMatchObject({ success: true, data: { itemsTotal: money(25), items: [{}, { mentionedPrice: price }] } });
    if (set.success) expect(orderStateMachine.setItemMentionedPrice(set.data, id(5) as OrderItemId, null)).toMatchObject({ data: { items: [{}, { mentionedPrice: null }] } });
  });
});

describe("appendItems", () => {
  const variant = (n: number, amount: number, currency: "PEN" | "USD" = "PEN") => ({ variantId: id(n) as VariantId, productName: `Variant ${n}`,
    variantAttributes: { Size: "M" }, sku: null, unitPrice: { amount, currency } });
  const newItemId = () => id(90) as OrderItemId;

  test("appendItems adds a new variant with quantity 1 at its current price", () => {
    const result = orderStateMachine.appendItems(order(), [variant(5, 7)], newItemId);
    expect(result).toMatchObject({ success: true, data: { itemsTotal: money(17), total: money(17) } });
    if (!result.success) return;
    expect(result.data.items).toEqual([{ ...order().items[0], mentionedPrice: null }, { id: id(90), variantId: id(5), productName: "Variant 5", variantAttributes: { Size: "M" },
      sku: null, quantity: 1, unitPrice: money(7), subtotal: money(7), mentionedPrice: null, stockDeductedQuantity: 0 }]);
  });

  test("appendItems increments the quantity of a variant already in the order", () => {
    const result = orderStateMachine.appendItems(order(), [variant(4, 10)], newItemId);
    expect(result).toMatchObject({ success: true, data: { itemsTotal: money(20), total: money(20),
      items: [{ id: id(3), quantity: 2, subtotal: money(20) }] } });
  });

  test("appendItems keeps the price of existing items when the catalog price changed", () => {
    const result = orderStateMachine.appendItems(order(), [variant(4, 99)], newItemId);
    expect(result).toMatchObject({ success: true, data: { total: money(20), items: [{ quantity: 2, unitPrice: money(10) }] } });
  });

  test("appendItems recalculates items total and total including delivery", () => {
    const withDelivery: OrderAggregate = { ...order(), delivery: home, deliveryCost: money(5), deliveryCharge: money(5), extraFeeCharge: money(0), total: money(15) };
    const result = orderStateMachine.appendItems(withDelivery, [variant(5, 7)], newItemId);
    expect(result).toMatchObject({ success: true, data: { itemsTotal: money(17), deliveryCharge: money(5), extraFeeCharge: money(0), total: money(22) } });
  });

  test("appendItems rejects a variant in another currency with CURRENCY_MISMATCH", () => {
    expect(orderStateMachine.appendItems(order(), [variant(5, 7, "USD")], newItemId)).toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
  });

  test("appendItems rejects totals beyond the money limit with INVALID_ORDER", () => {
    const large: OrderAggregate = { ...order(), items: [{ ...order().items[0], unitPrice: money(9999999999.99), subtotal: money(9999999999.99) }],
      itemsTotal: money(9999999999.99), total: money(9999999999.99) };
    const result = orderStateMachine.appendItems({ ...large, items: [{ ...large.items[0], quantity: 99999 as PositiveInteger, subtotal: money(999999999999999) }],
      itemsTotal: money(999999999999999), total: money(999999999999999) }, [variant(4, 9999999999.99)], newItemId);
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });

  test("appendItems adds variants without stock", () => {
    const result = orderStateMachine.appendItems({ ...order(), stockDeducted: false }, [variant(5, 7), variant(6, 3)], (() => { let n = 90; return () => id(n++) as OrderItemId; })());
    expect(result).toMatchObject({ success: true, data: { total: money(20), items: [{}, { id: id(90) }, { id: id(91) }] } });
  });
});

describe("payment rejection", () => {
  const receipt = id(40);
  const reported = (n: number, reportedAt = paymentAt): ReportedPayment => ({ id: id(n) as PaymentId, orderId: id(1) as OrderId, status: "reported",
    currency: "PEN", amount: null, method: null, data: { receiptImageId: receipt as ReportedPayment["data"]["receiptImageId"], reportedAt } });
  const rejection = { rejectedBy: "seller" as UserId, rejectedAt: new Date("2026-10-01T12:00:00Z"), reason: "No coincide" as RejectionReason };
  const withPayments = (...payments: OrderAggregate["payments"][number][]): OrderAggregate => ({ ...order(), payments });
  const rejectedOf = (n: number, reportedAt = paymentAt): RejectedPayment => ({ ...reported(n, reportedAt), status: "rejected",
    data: { report: reported(n, reportedAt).data, ...rejection } });

  test("rejecting a report leaves paid amount, balance, stock and completion unchanged", () => {
    const initial = withPayments(payment(5, 4), reported(6));
    const next = orderStateMachine.rejectReportedPayment(initial, id(6) as PaymentId, rejection);
    expect(next).toMatchObject({ success: true, data: { applied: true, order: { stockDeducted: false, completedAt: null,
      payments: [{ id: id(5), status: "confirmed" }, { id: id(6), status: "rejected", data: { reason: "No coincide" } }] } } });
    if (!next.success) return;
    expect(orderStateMachine.getPaymentSummary(next.data.order)).toEqual(orderStateMachine.getPaymentSummary(withPayments(payment(5, 4))));
    expect(orderStateMachine.rejectReportedPayment(next.data.order, id(6) as PaymentId, { ...rejection, reason: null }))
      .toMatchObject({ success: true, data: { applied: false, order: next.data.order } });
  });

  test("refuses to reject a report in a cancelled order", () => {
    expect(orderStateMachine.rejectReportedPayment({ ...withPayments(reported(6)), cancelled: true, cancelledAt: cancelAt }, id(6) as PaymentId, rejection))
      .toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
    expect(orderStateMachine.rejectReportedPayment(withPayments(payment(5, 4)), id(5) as PaymentId, rejection))
      .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
    expect(orderStateMachine.rejectReportedPayment(withPayments(), id(5) as PaymentId, rejection))
      .toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
  });

  test("returns the latest report rejection only when no report is pending", () => {
    const early = rejectedOf(6, new Date("2026-09-30T10:00:00Z"));
    const late = rejectedOf(7, new Date("2026-09-30T11:00:00Z"));
    expect(orderStateMachine.rejectionAwaitingNewReport(withPayments(late, early))).toEqual(late);
    expect(orderStateMachine.rejectionAwaitingNewReport(withPayments(early, reported(8)))).toBeNull();
    expect(orderStateMachine.rejectionAwaitingNewReport(withPayments(early, payment(5, 4)))).toEqual(early);
    const confirmedFromReport = { ...payment(9, 4), data: { ...payment(9, 4).data,
      evidence: { kind: "buyer_report" as const, report: { receiptImageId: receipt as ReportedPayment["data"]["receiptImageId"], reportedAt: new Date("2026-09-30T12:00:00Z") } } } };
    expect(orderStateMachine.rejectionAwaitingNewReport(withPayments(early, confirmedFromReport))).toBeNull();
    expect(orderStateMachine.rejectionAwaitingNewReport(withPayments())).toBeNull();
  });

  test("payment summary accepts a rejected payment in the order currency and counts nothing for it", () => {
    expect(orderStateMachine.getPaymentSummary(withPayments(rejectedOf(6)))).toMatchObject({ success: true,
      data: { status: "pending", paidAmount: money(0), balanceDue: money(10) } });
    expect(orderStateMachine.getPaymentSummary(withPayments({ ...rejectedOf(6), currency: "USD" })))
      .toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
    expect(orderStateMachine.registerPayment(withPayments(rejectedOf(6)), payment(6, 4))).toMatchObject({ success: false, error: { code: "PAYMENT_CONFLICT" } });
    expect(orderStateMachine.voidConfirmedPayment(withPayments(rejectedOf(6)), id(6), "seller" as UserId, paymentAt))
      .toMatchObject({ success: false, error: { code: "INVALID_TRANSITION" } });
  });
});

describe("order terminal times", () => {
  const paidOrder = () => {
    const paid = orderStateMachine.registerPayment(order(), payment(5, 10));
    if (!paid.success) throw new Error("Expected payment");
    return paid.data;
  };

  test("stores the time of the first stock deduction", () => {
    const plan = orderStateMachine.planStockDeduction(paidOrder(), false, stockAt);
    expect(plan).toMatchObject({ success: true, data: { kind: "deduct", nextOrder: { stockDeducted: true, stockDeductedAt: stockAt } } });
  });

  test("keeps the first deduction time when the stock is already deducted", () => {
    const plan = orderStateMachine.planStockDeduction({ ...paidOrder(), stockDeducted: true, stockDeductedAt: stockAt }, true, new Date("2026-10-05T00:00:00Z"));
    expect(plan).toMatchObject({ success: true, data: { kind: "none", reason: "already_deducted", nextOrder: { stockDeductedAt: stockAt } } });
  });

  test("stores the cancellation time and keeps it when cancelling again", () => {
    const first = orderStateMachine.cancel(order(), cancelAt);
    expect(first).toMatchObject({ success: true, data: { emitOrderCancelled: true, nextOrder: { cancelled: true, cancelledAt: cancelAt } } });
    if (!first.success) return;
    expect(orderStateMachine.cancel(first.data.nextOrder, new Date("2026-10-05T00:00:00Z")))
      .toMatchObject({ success: true, data: { emitOrderCancelled: false, nextOrder: { cancelledAt: cancelAt } } });
  });

  test.each([
    ["a cancelled order without a cancellation time", { cancelled: true, cancelledAt: null }],
    ["a cancellation time on an order that is not cancelled", { cancelled: false, cancelledAt: cancelAt }],
    ["deducted stock without a deduction time", { stockDeducted: true, stockDeductedAt: null }],
    ["an invalid cancellation time", { cancelled: true, cancelledAt: new Date("invalid") }],
    ["an invalid deduction time", { stockDeducted: true, stockDeductedAt: new Date("invalid") }],
  ])("rejects %s", (_title, change) => {
    expect(orderStateMachine.getLifecycle({ ...order(), ...change })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });

  test("accepts a cancelled order whose stock was restored and keeps its deduction time", () => {
    const restored = { ...order(), cancelled: true, cancelledAt: cancelAt, stockDeducted: false, stockDeductedAt: stockAt };
    expect(orderStateMachine.getLifecycle(restored)).toEqual({ success: true, data: { status: "cancelled", completedAt: null } });
  });
});

describe("order for receipt", () => {
  test("takes only the fields invoicing reads and never the payments", () => {
    const aggregate = { ...worth(10, [payment(5, 10)]), delivery: home, deliveryCharge: money(0), extraFeeCharge: money(0),
      taxSubmissionLock: { saleDocumentId: id(70), status: "issued" as const } };
    const view = orderForSaleDocumentOf(aggregate);
    if (!view.success) throw new Error("Expected a valid order");
    expect(Object.keys(view.data).sort()).toEqual(["cancelled", "delivery", "deliveryCharge", "extraFeeCharge", "id", "items", "number", "taxSubmissionLock", "total"]);
    expect(view.data).toMatchObject({ id: id(1), taxSubmissionLock: { saleDocumentId: id(70), status: "issued" } });
  });

});

describe("delivery paid at destination", () => {
  const atDestination: DeliverySnapshot = { ...home, pricing: { ...pricing, deliveryPayment: "at_destination", extraFee: null } } as DeliverySnapshot;

  test("charges nothing and keeps the cost when the assigned rate is paid at destination", () => {
    const result = orderStateMachine.setDelivery(order(), { resolved: { delivery: atDestination, cost: money(12), dispatch: null } });
    expect(result).toMatchObject({ success: true, data: { deliveryCost: money(12), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10) } });
  });

  test("charges the full cost when the assigned rate is prepaid", () => {
    const result = orderStateMachine.setDelivery(order(), { resolved: { delivery: home, cost: money(12), dispatch: null } });
    expect(result).toMatchObject({ success: true, data: { deliveryCost: money(12), deliveryCharge: money(12), extraFeeCharge: money(0), total: money(22) } });
  });

  test("rejects an order whose paid-at-destination delivery has a charge", () => {
    const charged: OrderAggregate = { ...order(), delivery: atDestination, deliveryCost: money(12), deliveryCharge: money(12), extraFeeCharge: money(0), total: money(22) };
    expect(orderStateMachine.getPaymentSummary(charged)).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    const free: OrderAggregate = { ...charged, deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10) };
    expect(orderStateMachine.getPaymentSummary(free)).toMatchObject({ success: true });
  });

  test("replacing a paid-at-destination delivery with a prepaid one adds the cost to the total", () => {
    const first = orderStateMachine.setDelivery(order(), { resolved: { delivery: atDestination, cost: money(12), dispatch: null } });
    if (!first.success) throw new Error(first.error.message);
    const replaced = orderStateMachine.setDelivery(first.data, { resolved: { delivery: home, cost: money(10), dispatch: null } });
    expect(replaced).toMatchObject({ success: true, data: { deliveryCost: money(10), deliveryCharge: money(10), extraFeeCharge: money(0), total: money(20) } });
  });

  test("assigns a delivery without price with null cost, zero charge and total of items plus prepaid extra fee", () => {
    const result = orderStateMachine.setDelivery(order(), { resolved: { delivery: atDestination, cost: null, dispatch: null } });
    expect(result).toMatchObject({ success: true, data: { deliveryCost: null, deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10) } });
    const prepaidFee = { ...atDestination, pricing: { ...pricing, deliveryPayment: "at_destination", extraFee: { name: "Embalaje", amount: money(5), payment: "prepaid" } } } as DeliverySnapshot;
    expect(orderStateMachine.setDelivery(order(), { resolved: { delivery: prepaidFee, cost: null, dispatch: null } }))
      .toMatchObject({ success: true, data: { deliveryCost: null, deliveryCharge: money(0), extraFeeCharge: money(5), total: money(15) } });
  });

  test("rejects a null cost on a prepaid delivery as INVALID_ORDER", () => {
    expect(orderStateMachine.setDelivery(order(), { resolved: { delivery: home, cost: null, dispatch: null } })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });

  test("rejects an order with null cost and a non-zero delivery charge", () => {
    const charged: OrderAggregate = { ...order(), delivery: atDestination, deliveryCost: null, deliveryCharge: money(12), extraFeeCharge: money(0), total: money(22) };
    expect(orderStateMachine.getPaymentSummary(charged)).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    const free: OrderAggregate = { ...charged, deliveryCharge: money(0), total: money(10) };
    expect(orderStateMachine.getPaymentSummary(free)).toMatchObject({ success: true });
    expect(orderStateMachine.getPaymentSummary({ ...free, delivery: null })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });

  test("previewOrderTotal adds nothing for a rate without price", () => {
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: null, deliveryPayment: "at_destination", extraFee: null })).toMatchObject({ success: true, data: { total: money(98) } });
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: null, deliveryPayment: "at_destination", extraFee: { name: "Embalaje", amount: money(5), payment: "prepaid" } })).toMatchObject({ success: true, data: { total: money(103) } });
  });

  test("previews the order total without the fee for a paid-at-destination rate and with it for a prepaid one", () => {
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: money(12), deliveryPayment: "at_destination", extraFee: null })).toMatchObject({ success: true, data: { total: money(98) } });
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: money(10), deliveryPayment: "prepaid", extraFee: null })).toMatchObject({ success: true, data: { total: money(108) } });
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: { amount: 5, currency: "USD" }, deliveryPayment: "prepaid", extraFee: null }))
      .toMatchObject({ success: false, error: { code: "CURRENCY_MISMATCH" } });
  });
});

describe("extra fee on the delivery", () => {
  const fee = (payment: "prepaid" | "at_destination", amount = 5) => ({ name: "Embalaje", amount: money(amount), payment });
  const withFee = (payment: "prepaid" | "at_destination", deliveryPayment: "prepaid" | "at_destination" = "prepaid"): DeliverySnapshot =>
    ({ ...home, pricing: { ...pricing, deliveryPayment, extraFee: fee(payment) } }) as DeliverySnapshot;
  const store: DeliverySnapshot = { method: "store", recipient: home.method === "home" ? home.recipient : { name: "Ana", phone: "999", identity: { kind: "absent" } },
    pickupPoint: { name: "Tienda", address: "Av. 1", instructions: null }, settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" as UserId } } as unknown as DeliverySnapshot;

  test("stores the fee amount as extraFeeCharge and adds it to the total when the fee is prepaid", () => {
    const result = orderStateMachine.setDelivery(order(), { resolved: { delivery: withFee("prepaid"), cost: money(12), dispatch: null } });
    expect(result).toMatchObject({ success: true, data: { deliveryCost: money(12), deliveryCharge: money(12), extraFeeCharge: money(5), total: money(27) } });
  });

  test("keeps extraFeeCharge at zero and the total without the fee when the fee is paid at destination", () => {
    const result = orderStateMachine.setDelivery(order(), { resolved: { delivery: withFee("at_destination"), cost: money(12), dispatch: null } });
    expect(result).toMatchObject({ success: true, data: { deliveryCharge: money(12), extraFeeCharge: money(0), total: money(22) } });
  });

  test("charges only the fee when the price is paid at destination and the fee is prepaid", () => {
    const result = orderStateMachine.setDelivery(order(), { resolved: { delivery: withFee("prepaid", "at_destination"), cost: money(12), dispatch: null } });
    expect(result).toMatchObject({ success: true, data: { deliveryCost: money(12), deliveryCharge: money(0), extraFeeCharge: money(5), total: money(15) } });
  });

  test("resets extraFeeCharge to zero when the delivery becomes store pickup", () => {
    const first = orderStateMachine.setDelivery(order(), { resolved: { delivery: withFee("prepaid"), cost: money(12), dispatch: null } });
    if (!first.success) throw new Error(first.error.message);
    const replaced = orderStateMachine.setDelivery(first.data, { resolved: { delivery: store, cost: money(0), dispatch: null } });
    expect(replaced).toMatchObject({ success: true, data: { deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10) } });
  });

  test("keeps the fee in the total when the order items change", () => {
    const first = orderStateMachine.setDelivery(order(), { resolved: { delivery: withFee("prepaid"), cost: money(12), dispatch: null } });
    if (!first.success) throw new Error(first.error.message);
    expect(orderStateMachine.setItemQuantity(first.data, id(3) as OrderItemId, 3))
      .toMatchObject({ success: true, data: { itemsTotal: money(30), extraFeeCharge: money(5), total: money(47) } });
  });

  test("previews the buyer total with the prepaid fee included", () => {
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: money(10), deliveryPayment: "prepaid", extraFee: fee("prepaid") })).toMatchObject({ success: true, data: { total: money(113) } });
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: money(12), deliveryPayment: "at_destination", extraFee: fee("prepaid") })).toMatchObject({ success: true, data: { total: money(103) } });
    expect(previewOrderTotal({ products: money(98), savings: money(0) }, { price: money(12), deliveryPayment: "at_destination", extraFee: fee("at_destination") })).toMatchObject({ success: true, data: { total: money(98) } });
  });

  test("rejects an order whose extraFeeCharge does not match its snapshot fee", () => {
    const valid = orderStateMachine.setDelivery(order(), { resolved: { delivery: withFee("prepaid"), cost: money(12), dispatch: null } });
    if (!valid.success) throw new Error(valid.error.message);
    expect(orderStateMachine.getPaymentSummary(valid.data)).toMatchObject({ success: true });
    expect(orderStateMachine.getPaymentSummary({ ...valid.data, extraFeeCharge: money(0), total: money(22) })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(orderStateMachine.getPaymentSummary({ ...valid.data, extraFeeCharge: money(4), total: money(26) })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(orderStateMachine.getPaymentSummary({ ...valid.data, total: money(22) })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(orderStateMachine.getPaymentSummary({ ...order(), extraFeeCharge: money(5), total: money(15) })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });
});

test("an order with a shift comes from the store", () => {
  expect(orderSource({ ...order(), inStore: { shiftId: id(30) as RegisterShiftId, cashierId: "cashier" as UserId } })).toBe("in_store");
  // A stored row says it with its shift, whatever else it says.
  expect(orderSource({ fromCatalog: false, registerShiftId: id(30), chatId: id(31) })).toBe("in_store");
  expect(orderSource(order())).toBe("manual");
});
