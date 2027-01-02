import { listOrderAggregatesResponseSchema, listOrdersResponseSchema, orderAggregateSchema, orderAggregateSummarySchema, orderSchema } from "@shared/contracts/orders";
import type { CurrentOrderCustomer } from "@core/src/features/orders/domain/order-customer";
import type { CurrentCustomerJson } from "@core/src/features/orders/presentation/current-customer";
import { regularUnitPriceOf } from "@core/src/features/orders/domain/order";
import { subtract } from "@shared/money";
import type { OrderPlace } from "@shared/contracts/branches";
import { orderSource, orderStateMachine, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import type { Payment, PaymentKind, ReportData } from "@core/src/features/orders/domain/payment";
import type { StockDue } from "@core/src/features/orders/domain/stock-deduction";
import type { ListOrdersOutput } from "@core/src/features/orders/application/read-orders";
import type { AggregatePage } from "@core/src/features/orders/application/list-order-aggregates";

export function toLegacyOrderJson(order: OrderAggregate) {
  if (!order.completedAt || order.deliveryStatus !== "delivered") throw new Error("Immediate sale is not completed");
  return orderSchema.parse({ number: order.number, id: order.id, companyId: order.companyId, sellerId: order.sellerId, buyer: order.buyer, source: legacyOrderSource(orderSource(order)),
    paymentMethod: "digital_wallet", completedAt: order.completedAt.toISOString(), currency: order.total.currency, total: order.total.amount,
    items: order.items.map((item) => ({ id: item.id, variantId: item.variantId, productName: item.productName,
      variantAttributes: item.variantAttributes, sku: item.sku, quantity: item.quantity,
      unitPrice: item.unitPrice.amount, subtotal: item.subtotal.amount, mentionedPrice: item.mentionedPrice ?? null })) });
}

/** The per-line deducted units are internal (the contract exposes the order-level stockDue) and the line discounts travel in `discounts`. */
function omitInternal<T extends { stockDeductedQuantity: number; discounts?: unknown }>(item: T): Omit<T, "stockDeductedQuantity" | "discounts"> {
  return Object.fromEntries(Object.entries(item).filter(([key]) => key !== "stockDeductedQuantity" && key !== "discounts")) as Omit<T, "stockDeductedQuantity" | "discounts">;
}

/** The items part of the order's revisions: the base a mobile edit sends back. */
function itemsRevisionJson(order: OrderAggregate) {
  return { items: orderRevisions(order).items };
}

const reportJson = (report: ReportData) => ({ receiptImageId: report.receiptImageId, reportedAt: report.reportedAt.toISOString() });

/** Installed apps know no in-store origin: they read an in-store sale as a manual one. The web gets what it needs from its own loaders. */
function legacyOrderSource(source: ReturnType<typeof orderSource>) {
  return source === "in_store" ? "manual" : source;
}

/**
 * What installed apps parse: they know no cash nor card, so such a payment is sent as a wallet payment without provider, which they label «Billetera digital»
 * (never a wallet's name or «Transferencia bancaria»). The copied method name and data are never part of this JSON.
 */
export function legacyPaymentKind(kind: PaymentKind): "digital_wallet" | "bank_transfer" {
  return kind === "cash" || kind === "card" ? "digital_wallet" : kind;
}

/** Every status is built from named fields: nothing internal reaches a client through a spread. */
function paymentJson(payment: Payment, additions: boolean) {
  const identity = { id: payment.id, orderId: payment.orderId, status: payment.status };
  if (payment.status === "reported") {
    const notice = payment.data.amountMismatch;
    return { ...identity, currency: payment.currency, amount: payment.amount, method: payment.method,
      data: { ...reportJson(payment.data), amountMismatch: notice ? { provider: notice.provider, amount: notice.amount, code: notice.code,
        occurredAt: notice.occurredAt.toISOString() } : null, ...additions && payment.data.productsAddedAfterReport ? { productsAddedAfterReport: true as const } : {} } };
  }
  if (payment.status === "rejected") return { ...identity, currency: payment.currency, amount: payment.amount, method: payment.method,
    data: { report: reportJson(payment.data.report), rejectedAt: payment.data.rejectedAt.toISOString(), rejectedBy: payment.data.rejectedBy, reason: payment.data.reason } };
  const { confirmedAt, confirmedBy, evidence, walletPayment } = payment.data;
  return { ...identity, amount: payment.amount, method: legacyPaymentKind(payment.method), ...(payment.walletProvider && payment.method === "digital_wallet" ? { walletProvider: payment.walletProvider } : {}),
    data: { confirmedAt: confirmedAt.toISOString(), confirmedBy,
      ...(walletPayment ? { walletPayment: { id: walletPayment.id, code: walletPayment.code, occurredAt: walletPayment.occurredAt.toISOString() } } : {}),
      evidence: evidence.kind === "manual" ? { kind: "manual" } : { kind: "buyer_report", report: reportJson(evidence.report) },
      ...(payment.status === "voided" ? { voidedAt: payment.data.voidedAt.toISOString(), voidedBy: payment.data.voidedBy } : {}) } };
}

/** The `discounts` of the aggregate; only lines with something of their own are listed. */
function discountsJson(order: OrderAggregate) {
  const { order: discount = null, freeDelivery = null } = order.discounts ?? {};
  return {
    lines: order.items.filter((item) => item.discounts).map((item) => ({ itemId: item.id, regularUnitPrice: regularUnitPriceOf(item),
      promotion: item.discounts?.promotion ?? null, manual: item.discounts?.manual ?? null })),
    order: discount,
    freeDelivery: freeDelivery && order.deliveryCost ? { terms: freeDelivery, given: order.deliveryCost } : null,
  };
}

/** An installed app knows no order discount: its rows add up to the total with `itemsTotal` already reduced. */
function productsCharged(order: OrderAggregate) {
  const discount = order.discounts?.order;
  if (!discount) return order.itemsTotal;
  const charged = subtract(discount.amount)(order.itemsTotal);
  if (!charged.success) throw new Error("Invalid order aggregate response");
  return charged.data;
}

function fulfillmentAuthors(order: OrderAggregate) {
  return { deliveredBy: order.deliveredAt && order.deliveredMessageId ? "buyer_message" : null,
    shippedByVoucher: order.shippedAt && order.shipmentVoucher ? { courier: order.shipmentVoucher.courierName } : null };
}

/** `discounts`, `dispatch`, `inStore`, `additions` and `authors` say that the client reads them (`x-order-discounts`, `x-delivery-dispatch`, `x-order-in-store`, `x-order-chat-additions`, `x-order-fulfillment-authors`); without them nothing of those parts is sent, so installed apps keep parsing the order. `authors` is `deliveredBy` and `shippedByVoucher`, both present, also when null.
 * `place` is sent when the caller read it for a client that knows branches.
 * `stockDue` is described by the caller: inside the producer's transaction or in a read snapshot. Summaries and lists pass null and never expose it. */
export function toOrderAggregateJson(order: OrderAggregate, stockDue: StockDue | null, client: Readonly<{ discounts: boolean; dispatch: boolean; inStore: boolean; authors: boolean; additions?: boolean; place?: OrderPlace }>) {
  const lifecycle = orderStateMachine.getLifecycle(order);
  const payment = orderStateMachine.getPaymentSummary(order);
  if (!lifecycle.success || !payment.success) throw new Error("Invalid order aggregate response");
  // The contract exposes `source`, not the chat id, the catalog flag, the customer link, the message that delivered or the voucher (only `deliveredBy` and `shippedByVoucher`): the apps parse it strictly.
  const fields = Object.fromEntries(Object.entries(order).filter(([key]) => !["chatId", "fromCatalog", "customerId", "discounts", "deliveryZoneId", "deliveryTransitDays", "inStore", "branchId", "stockWarehouseId", "deliveredMessageId", "shipmentVoucher"].includes(key)));
  return orderAggregateSchema.parse({ ...fields, ...client.authors ? fulfillmentAuthors(order) : {}, ...client.place ? { place: client.place } : {}, items: order.items.map((item) => ({ ...omitInternal(item), mentionedPrice: item.mentionedPrice ?? null })),
    ...client.discounts ? { discounts: discountsJson(order) } : { itemsTotal: productsCharged(order) },
    ...client.dispatch ? { deliveryTransitDays: order.deliveryTransitDays ?? null } : {}, ...client.inStore && order.inStore ? { inStore: true as const } : {}, source: legacyOrderSource(orderSource(order)), stockDue, taxSubmissionLock: order.taxSubmissionLock ? { status: order.taxSubmissionLock.status } : null, revisions: itemsRevisionJson(order), checkoutEnabledAt: order.checkoutEnabledAt?.toISOString() ?? null, checkoutConfirmedAt: order.checkoutConfirmedAt?.toISOString() ?? null, createdAt: order.createdAt.toISOString(), shippedAt: order.shippedAt?.toISOString() ?? null, deliveredAt: order.deliveredAt?.toISOString() ?? null,
    completedAt: order.completedAt?.toISOString() ?? null, cancelledAt: order.cancelledAt?.toISOString() ?? null, stockDeductedAt: order.stockDeductedAt?.toISOString() ?? null, status: lifecycle.data.status,
    paymentStatus: payment.data.status, paidAmount: payment.data.paidAmount,
    balanceDue: payment.data.balanceDue, overpaidAmount: payment.data.overpaidAmount,
    payments: order.payments.map((item) => paymentJson(item, client.additions ?? false)) });
}

/** `toReview` holds the orders of the page with something to review; a page without it marks none. */
export function toOrderAggregateListJson(page: AggregatePage & Readonly<{ toReview?: ReadonlySet<string> }>) {
  const { toReview = new Set<string>(), ...rest } = page;
  return listOrderAggregatesResponseSchema.parse({ ...rest, items: page.items.map((item) => {
    const { number, id, createdAt, scheduledDispatchDate, shippedAt, deliveredAt, completedAt, status, paymentStatus, deliveryStatus, stockDeducted, buyer, buyerContact, source, checkoutEnabledAt, checkoutConfirmedAt, sellerId, total, balanceDue, delivery } = toOrderAggregateJson(item, null, { discounts: false, dispatch: false, inStore: false, authors: false });
    return orderAggregateSummarySchema.parse({ number, id, createdAt, scheduledDispatchDate, shippedAt, deliveredAt, completedAt, status, paymentStatus, deliveryStatus, stockDeducted, buyer, buyerContact, source, checkoutEnabledAt, checkoutConfirmedAt, sellerId, total, balanceDue,
      courier: delivery?.method === "agency" ? delivery.courier : null, toReview: toReview.has(id) });
  }) });
}

// Web-only list data read from the stored snapshot; never added to the mobile list JSON.
export function toOrderListDispatchFields({ delivery }: OrderAggregate) {
  if (!delivery) return { deliveryMethod: "none", district: null } as const;
  if (delivery.method === "home") return { deliveryMethod: "home", district: delivery.destination.district } as const;
  if (delivery.method === "agency") return { deliveryMethod: "agency", district: delivery.agency.location.district } as const;
  return { deliveryMethod: "pickup", district: null } as const;
}

export function toOrderListJson(list: ListOrdersOutput) {
  return listOrdersResponseSchema.parse({ ...list, items: list.items.map((item) => ({ ...item, source: legacyOrderSource(item.source),
    completedAt: item.completedAt.toISOString(), currency: item.total.currency, total: item.total.amount })) });
}

/** The customer an order is tied to now, as the loader and `GET /api/orders/:id/customer` send it. */
export function toCurrentCustomerJson(customer: CurrentOrderCustomer | null): CurrentCustomerJson | null {
  return customer ? { id: customer.id, name: customer.name, phone: customer.phone, document: customer.document ? { type: customer.document.type, number: customer.document.number } : null,
    favoritePaymentMethodId: customer.favoritePaymentMethodId } : null;
}
