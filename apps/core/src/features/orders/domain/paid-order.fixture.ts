import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ConfirmedPayment, ReportedPayment } from "@core/src/features/orders/domain/payment";
import type { CompanyId, OrderId, OrderItemId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const money = (amount: number) => ({ amount, currency: "PEN" as const });

export const confirmedPayment = (amount: number, at: Date): ConfirmedPayment => ({ id: id(60) as PaymentId, orderId: id(1) as OrderId, status: "confirmed", amount: money(amount),
  method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: at, confirmedBy: { kind: "seller", userId: "seller" as UserId }, evidence: { kind: "manual" } } });
export const reportedPayment = (at: Date): ReportedPayment => ({ id: id(61) as PaymentId, orderId: id(1) as OrderId, status: "reported", currency: "PEN", amount: null, method: null,
  data: { receiptImageId: id(70) as never, reportedAt: at } });

/** A chat order of S/ 120.00, without payments unless given. */
export const paidOrder = (over: Partial<OrderAggregate> = {}): OrderAggregate => ({
  branchId: testBranchId, number: 1023 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId, chatId: id(50) as ChatId,
  buyerContact: null, buyer: null, fromCatalog: false, checkoutEnabledAt: null, checkoutConfirmedAt: null, createdAt: new Date("2026-10-01T00:00:00Z"), scheduledDispatchDate: null,
  deliveryTransitDays: null, shippedAt: null, deliveredAt: null, completedAt: null, cancelled: false, cancelledAt: null,
  items: [{ id: id(3) as OrderItemId, variantId: id(4) as VariantId, productName: "Polo", variantAttributes: {}, sku: null, quantity: 1 as PositiveInteger,
    unitPrice: money(120), subtotal: money(120), stockDeductedQuantity: 0 }],
  payments: [], delivery: null, deliveryStatus: "pending", stockDeducted: false, stockDeductedAt: null, stockWarehouseId: null,
  itemsTotal: money(120), deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(120), taxSubmissionLock: null, billing: null,
  ...over,
});
