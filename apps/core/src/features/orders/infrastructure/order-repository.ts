import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { z } from "zod";
import type { AdditionId } from "@core/src/features/orders/application/edit-order";
import { transitDaysSchema } from "@shared/dispatch-days";
import { checkoutState, parseOrderNumber, type OrderBuyer, type OrderNumber, type PhoneNumber } from "@core/src/features/orders/domain/checkout";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure, persistenceFailureResult } from "@core/src/shared/infrastructure/persistence-error";
import type { ContainedFailure, TransactionEndingError } from "@core/src/shared/application/contained-failure";
import { Prisma } from "@prisma/client";
import { visibleOrder } from "@core/src/features/orders/infrastructure/order-visibility";
import { orderBalance } from "@core/src/features/orders/infrastructure/order-balance";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { currencies, isCurrency, type Currency, type Money } from "@shared/money";
import { centsText, moneyOfCents } from "@core/src/features/orders/infrastructure/sales-cents";
import type { ShiftSale } from "@core/src/features/orders/domain/shift-sale";
import type { ShiftSalesFailure } from "@core/src/features/orders/application/read-shift-sales";
import { orderBillingSchema, type OrderBilling } from "@shared/orders-billing";
import { customerDocumentTypes } from "@shared/customer-identity";
import { parseDispatchDate, type DispatchDate } from "@shared/dispatch-date";
import { getCompanyId, inActiveTransaction, prisma, systemPrisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { buildOrder, type OrderItem, type OrderItemId, type OrderId, type ContactId, type CompanyId, type UserId, type PositiveInteger, type PaymentId, type RegisterShiftId } from "@core/src/features/orders/domain/order";
import type { DeliveryWrite } from "@core/src/features/orders/application/set-delivery";
import { orderForSaleDocumentOf, orderSource, orderStateMachine, parseDeliverySnapshot, parseTaxSubmissionLock, type OrderForSaleDocument, type TaxSubmissionLock, type DispatchScheduleChange, type FulfillmentChange, type OrderAggregate, type Payment } from "@core/src/features/orders/domain/order-state-machine";
import type { PaymentKind, PaymentMethodId } from "@core/src/features/orders/domain/payment";
import { jsonColumn, lineDiscountColumns, lineDiscountsFromRow, orderDiscountColumns, orderDiscountsFromRow } from "@core/src/features/orders/infrastructure/order-discounts-row";
import { InvalidStoredPaymentError, paymentDataJson, paymentFromRow, paymentMethodColumns } from "@core/src/features/orders/infrastructure/payment-row";
import type { NamedReport, NamedReportForMatch } from "@core/src/features/orders/domain/wallet-match";
import type { OrderCriteria } from "@core/src/features/orders/application/read-orders";
import type { AggregateCriteria, AggregatePage } from "@core/src/features/orders/application/list-order-aggregates";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { DispatchCandidate } from "@core/src/features/orders/domain/dispatch-readiness";
import type { UnpaidSummary } from "@core/src/features/orders/application/summarize-unpaid-orders";
import type { StockOrderRow } from "@core/src/features/orders/application/deduct-due-stock";
import type { CustomerDocument, CustomerId, CustomerName, DocumentNumber, FavoritePaymentMethodId } from "@core/src/features/customers/domain/customer";
import type { CurrentOrderCustomer } from "@core/src/features/orders/domain/order-customer";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import { openForMessagesSql } from "@core/src/features/orders/infrastructure/open-order-sql";
import { isOpenForMessageItems, type ChatId, type OrderChatSource } from "@core/src/features/orders/domain/message-order";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order";
import type { OrderItemChanges } from "@core/src/features/orders/domain/order-edit";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { parseContactPhone, parseContactUsername, type ContactDetails } from "@core/src/features/contacts";

const aggregateInclude = { buyer: { include: { contact: { select: { phone: true, username: true } } } }, items: { orderBy: [{ position: "asc" as const }, { id: "asc" as const }] }, payments: { orderBy: { id: "asc" as const } }, voucherCourier: { select: { name: true } } };
type DbAggregate = Prisma.OrderGetPayload<{ include: typeof aggregateInclude }>;
class InvalidStoredOrderError extends Error {}
class InvalidStoredDeliveryError extends InvalidStoredOrderError {}

/** Definer function: returns only company ids, so each delete still runs under RLS. */
export async function listCompaniesWithExpiredCatalogOrders(cutoff: Date) {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.list_companies_with_expired_catalog_orders(${cutoff}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to list companies with expired catalog orders" });
  }
}

/** SKIP LOCKED leaves an order being confirmed; the re-evaluated WHERE then no longer matches it. */
export async function deleteExpiredCatalogOrders(companyId: CompanyId, cutoff: Date, limit: number) {
  requireActiveTransaction(companyId);
  try {
    const deleted = await prisma.$executeRaw`WITH doomed AS (
        SELECT id FROM "Order"
        WHERE "companyId" = ${companyId}::uuid AND "fromCatalog" AND "checkoutConfirmedAt" IS NULL AND "createdAt" < ${cutoff}::timestamptz
          AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."orderId" = "Order".id)
        ORDER BY "createdAt" LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      ), items AS (DELETE FROM "OrderItem" WHERE "orderId" IN (SELECT id FROM doomed))
      DELETE FROM "Order" WHERE id IN (SELECT id FROM doomed)`;
    return ok(deleted);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_delete_catalog_orders", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to delete catalog orders");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to delete catalog orders" });
  }
}

function mapPayment(row: DbAggregate["payments"][number]): Payment {
  try { return paymentFromRow(row); }
  catch (cause) {
    if (!(cause instanceof InvalidStoredPaymentError)) throw cause;
    log.error({ event: "invalid_stored_payment", paymentId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_payment");
    throw new InvalidStoredOrderError(cause.message);
  }
}

const stockRequested = (payment: Payment) => payment.status === "confirmed" || payment.status === "voided" ? payment.deductStockIfPartial : false;

function knownFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError;
}

function mapBuyerContact(row: DbAggregate): ContactDetails | null {
  const contact = row.buyer?.contact;
  if (!contact) return null;
  const phone = contact.phone === null ? null : parseContactPhone(contact.phone);
  const username = contact.username === null ? null : parseContactUsername(contact.username);
  if (phone?.success === false || username?.success === false) {
    log.error({ event: "order_contact_details_stored_data_invalid", orderId: row.id, errorCode: "INVALID_STORED_DATA", reason: "invalid_contact_details" }, "Stored contact details are invalid");
    throw new InvalidStoredOrderError("Invalid stored contact details");
  }
  return { phone: phone?.data ?? null, username: username?.data ?? null };
}

function mapAggregate(row: DbAggregate, operation = "get_order_aggregate"): OrderAggregate {
  if (!isCurrency(row.currency) || !row.items.length ||
    row.items.some((item) => item.quantity <= 0n || item.quantity > BigInt(Number.MAX_SAFE_INTEGER) || item.stockDeductedQuantity < 0n || item.stockDeductedQuantity > BigInt(Number.MAX_SAFE_INTEGER)))
    throw new InvalidStoredOrderError("Invalid stored order identity or items");
  const delivery = row.delivery === null ? null : parseDeliverySnapshot(row.delivery);
  if (delivery !== null && !delivery.success) {
    log.error({ event: "order_delivery_stored_data_invalid", orderId: row.id, operation,
      stage: "load_order", errorCode: "INVALID_ORDER", reason: "invalid_snapshot_shape" }, "Stored order delivery is invalid");
    throw new InvalidStoredDeliveryError("Invalid stored order delivery");
  }
  if (row.deliveryStatus !== "pending" && row.deliveryStatus !== "shipped" && row.deliveryStatus !== "delivered") throw new InvalidStoredOrderError("Invalid stored delivery state");
  const taxSubmissionLock = row.taxSubmissionLock === null ? null : parseTaxSubmissionLock(row.taxSubmissionLock);
  if (taxSubmissionLock !== null && !taxSubmissionLock.success) {
    log.error({ event: "order_tax_submission_lock_stored_data_invalid", orderId: row.id, operation,
      stage: "load_order", errorCode: "INVALID_ORDER", reason: "invalid_tax_submission_lock" }, "Stored order tax submission lock is invalid");
    throw new InvalidStoredOrderError("Invalid stored order tax submission lock");
  }
  const billing = row.billing === null ? null : orderBillingSchema.safeParse(row.billing);
  if (billing !== null && !billing.success) {
    log.error({ event: "order_billing_stored_data_invalid", orderId: row.id, operation,
      stage: "load_order", errorCode: "INVALID_ORDER", reason: "invalid_billing" }, "Stored order billing data is invalid");
    throw new InvalidStoredOrderError("Invalid stored order billing data");
  }
  const items = row.items.map((item) => {
    const attributes = item.variantAttributes;
    if (!attributes || typeof attributes !== "object" || Array.isArray(attributes) || Object.values(attributes).some((value) => typeof value !== "string"))
      throw new InvalidStoredOrderError("Invalid stored order attributes");
    const discounts = lineDiscountsFromRow(item, row.currency as Currency);
    if (!discounts) throw new InvalidStoredOrderError("Invalid stored order discounts");
    return { ...discounts, id: item.id as OrderItemId, variantId: item.variantId as VariantId, productName: item.productName,
      variantAttributes: { ...attributes } as Record<string, string>, sku: item.sku, quantity: Number(item.quantity) as PositiveInteger, stockDeductedQuantity: Number(item.stockDeductedQuantity),
      unitPrice: { amount: item.unitPrice.toNumber(), currency: row.currency }, subtotal: { amount: item.subtotal.toNumber(), currency: row.currency },
      mentionedPrice: item.mentionedPriceAmount === null || item.mentionedPriceUnits === null ? null
        : { amount: { amount: item.mentionedPriceAmount.toNumber(), currency: row.currency }, units: item.mentionedPriceUnits } };
  }) as [OrderAggregate["items"][number], ...OrderAggregate["items"][number][]];
  const payments: Payment[] = row.payments.map(mapPayment);
  const parsedDate = row.scheduledDispatchDate ? parseDispatchDate(row.scheduledDispatchDate.toISOString().slice(0, 10)) : null;
  if (parsedDate && !parsedDate.success) throw new InvalidStoredOrderError("Invalid stored dispatch date");
  const scheduledDispatchDate = parsedDate ? parsedDate.data : null;
  const number = parseOrderNumber(Number(row.number));
  if (!number.success) throw new InvalidStoredOrderError("Invalid stored order number");
  if ((row.registerShiftId === null) !== (row.cashierId === null)) throw new InvalidStoredOrderError("Invalid stored in-store sale");
  const buyerContact = mapBuyerContact(row);
  const orderDiscounts = orderDiscountsFromRow(row, row.currency);
  if (!orderDiscounts) throw new InvalidStoredOrderError("Invalid stored order discounts");
  const transitDays = transitDaysSchema.nullable().safeParse(row.deliveryTransitDays);
  if (!transitDays.success) throw new InvalidStoredOrderError("Invalid stored delivery transit time");
  const order: OrderAggregate = { number: number.data, id: row.id as OrderId, companyId: row.companyId as CompanyId, branchId: row.branchId as BranchId, sellerId: row.sellerId as UserId | null, fromCatalog: row.fromCatalog,
    buyer: row.buyer ? { contactId: row.buyer.contactId as ContactId | null, name: row.buyer.name, phone: row.buyer.phone } : null, buyerContact,
    ...(row.chatId ? { chatId: row.chatId as ChatId } : {}),
    ...(row.deliveredMessageId ? { deliveredMessageId: row.deliveredMessageId as ChatMessageId } : {}),
    ...(row.voucherCourier ? { shipmentVoucher: { courierName: row.voucherCourier.name } } : {}),
    ...(row.customerId ? { customerId: row.customerId as CustomerId } : {}),
    ...(row.registerShiftId && row.cashierId ? { inStore: { shiftId: row.registerShiftId as RegisterShiftId, cashierId: row.cashierId as UserId } } : {}),
    checkoutEnabledAt: row.checkoutEnabledAt, checkoutConfirmedAt: row.checkoutConfirmedAt,
    createdAt: row.createdAt, scheduledDispatchDate, deliveryTransitDays: transitDays.data, shippedAt: row.shippedAt, deliveredAt: row.deliveredAt, completedAt: row.completedAt, cancelled: row.cancelled, cancelledAt: row.cancelledAt, items, payments,
    delivery: delivery === null ? null : delivery.data, deliveryStatus: row.deliveryStatus, stockDeducted: row.stockDeducted, stockDeductedAt: row.stockDeductedAt,
    stockWarehouseId: row.stockWarehouseId as WarehouseId | null,
    itemsTotal: { amount: row.itemsTotal.toNumber(), currency: row.currency },
    deliveryCost: row.deliveryCost === null ? null : { amount: row.deliveryCost.toNumber(), currency: row.currency },
    deliveryCharge: { amount: row.deliveryCharge.toNumber(), currency: row.currency },
    extraFeeCharge: { amount: row.extraFeeCharge.toNumber(), currency: row.currency },
    total: { amount: row.total.toNumber(), currency: row.currency }, taxSubmissionLock: taxSubmissionLock === null ? null : taxSubmissionLock.data,
    billing: billing === null ? null : billing.data, ...orderDiscounts, ...row.deliveryZoneId ? { deliveryZoneId: row.deliveryZoneId } : {} };
  const rebuilt = buildOrder({ id: order.id, companyId: order.companyId, sellerId: order.sellerId,
    customer: order.buyer?.contactId ? { kind: "contact", contactId: order.buyer.contactId, name: order.buyer.name, phone: order.buyer.phone } : { kind: "general_public" }, createdAt: order.createdAt, items: order.items });
  if (!rebuilt.success || rebuilt.data.total.amount !== order.itemsTotal.amount ||
    rebuilt.data.items.some((item, index) => item.subtotal.amount !== order.items[index]?.subtotal.amount))
    throw new InvalidStoredOrderError("Invalid stored order item totals");
  if (!checkoutState(order).success) throw new InvalidStoredOrderError("Invalid stored checkout state");
  if (!orderStateMachine.getLifecycle(order).success) throw new InvalidStoredOrderError("Invalid stored order state");
  return order;
}

/**
 * Marks each reported payment still to review that is older than products added from the chat, by a message or by a seller's choice: the balance is no
 * longer what arrived with it. One query for all the orders read, and none when no report is waiting.
 */
async function markAdditionsAfterReport(orders: readonly OrderAggregate[], companyId: CompanyId): Promise<OrderAggregate[]> {
  const waiting = orders.filter((order) => order.payments.some((payment) => payment.status === "reported")).map((order) => order.id);
  if (!waiting.length) return [...orders];
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT p.id FROM "Payment" p
    WHERE p."companyId" = ${companyId}::uuid AND p."orderId" = ANY(${waiting}::uuid[]) AND p.status = 'reported'
      AND EXISTS (SELECT 1 FROM "OrderItemChange" c WHERE c."companyId" = p."companyId" AND c."orderId" = p."orderId" AND c."createdAt" > (p.data->>'reportedAt')::timestamptz
        AND (c.kind = 'added' OR (c.kind = 'quantity_changed' AND (c.after->>'quantity')::numeric > (c.before->>'quantity')::numeric))
        AND (c.verdict IS NULL OR c.verdict NOT IN ('undone', 'removed')))`;
  if (!rows.length) return [...orders];
  const marked = new Set(rows.map((row) => row.id));
  return orders.map((order) => ({ ...order, payments: order.payments.map((payment) =>
    payment.status === "reported" && marked.has(payment.id) ? { ...payment, data: { ...payment.data, productsAddedAfterReport: true as const } } : payment) }));
}

async function readAggregate(row: DbAggregate, companyId: CompanyId, operation: string): Promise<OrderAggregate> {
  const [order] = await markAdditionsAfterReport([mapAggregate(row, operation)], companyId);
  return order!;
}

type PendingOrderFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "ORDER_ALREADY_EXISTS"; message: string }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: string }>;
type SellerUnavailable = Readonly<{ code: "SELLER_UNAVAILABLE"; message: string }>;

/** Both columns or none: the database CHECK rejects a half-set price. */
function mentionedPriceColumns(price: OrderItem["mentionedPrice"]) {
  return price ? { mentionedPriceAmount: new Prisma.Decimal(price.amount.amount.toString()), mentionedPriceUnits: price.units }
    : { mentionedPriceAmount: null, mentionedPriceUnits: null };
}

/** The discount columns of a new row; a JSON column without value is left out, which stores a SQL null. */
function newLineDiscountColumns(item: OrderItem) {
  const { regularUnitPrice, discounts, orderDiscountShare } = lineDiscountColumns(item);
  return { regularUnitPrice, orderDiscountShare, ...discounts ? { discounts: discounts as Prisma.InputJsonObject } : {} };
}

function pendingDiscountColumns(order: OrderAggregate) {
  const { discount, discountAmount, freeDelivery } = orderDiscountColumns(order);
  return { discountAmount, ...discount ? { discount: discount as Prisma.InputJsonObject } : {}, ...freeDelivery ? { freeDelivery: freeDelivery as Prisma.InputJsonObject } : {} };
}

/** A variant deleted between the sellable read and the item insert breaks the item's foreign key. */
function isMissingVariantViolation(cause: unknown): boolean {
  return cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2003"
    && (JSON.stringify(cause.meta ?? {}) + cause.message).includes("OrderItem_companyId_variantId_fkey");
}

export function savePendingOrder(order: OrderAggregate): Promise<Result<null, PendingOrderFailure>>;
export function savePendingOrder(order: OrderAggregate, source: OrderChatSource): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }> | SellerUnavailable>>;
export async function savePendingOrder(order: OrderAggregate, source?: OrderChatSource): Promise<Result<null, PendingOrderFailure | SellerUnavailable>> {
  const positions = new Map(order.items.map((item, position) => [item.id, position]));
  const items = [...order.items].sort((a, b) => a.variantId.localeCompare(b.variantId));
  let inserting: string | null = null;
  try {
    // What the buyer asked in the chat before this order existed moves to it.
    const chat = source ? await prisma.chat.findFirst({ where: { companyId: order.companyId, id: source.chatId }, select: { invoiceRequestedAt: true } }) : null;
    await prisma.order.create({ data: { number: BigInt(order.number), id: order.id, companyId: order.companyId, branchId: order.branchId, sellerId: order.sellerId, fromCatalog: order.fromCatalog,
      ...(chat?.invoiceRequestedAt ? { invoiceRequestedAt: chat.invoiceRequestedAt } : {}),
      ...(source ? { chatId: source.chatId, customerId: source.customerId } : order.customerId ? { customerId: order.customerId } : {}),
      ...(order.billing ? { billing: order.billing } : {}),
      ...(order.inStore ? { registerShiftId: order.inStore.shiftId, cashierId: order.inStore.cashierId } : {}),
      buyer: order.buyer ? { create: { contactId: order.buyer.contactId, name: order.buyer.name, phone: order.buyer.phone } } : undefined,
      checkoutEnabledAt: order.checkoutEnabledAt, checkoutConfirmedAt: order.checkoutConfirmedAt,
      currency: order.total.currency, total: new Prisma.Decimal(order.total.amount.toString()),
      itemsTotal: new Prisma.Decimal(order.itemsTotal.amount.toString()),
      deliveryCost: order.deliveryCost === null ? null : new Prisma.Decimal(order.deliveryCost.amount.toString()),
      deliveryCharge: new Prisma.Decimal(order.deliveryCharge.amount.toString()),
      extraFeeCharge: new Prisma.Decimal(order.extraFeeCharge.amount.toString()),
      delivery: Prisma.JsonNull, ...pendingDiscountColumns(order),
      deliveryStatus: order.deliveryStatus, stockDeducted: order.stockDeducted, stockDeductedAt: order.stockDeductedAt, cancelled: order.cancelled, cancelledAt: order.cancelledAt,
      createdAt: order.createdAt, scheduledDispatchDate: order.scheduledDispatchDate && new Date(order.scheduledDispatchDate), shippedAt: order.shippedAt, deliveredAt: order.deliveredAt, completedAt: order.completedAt,

    } });
    // One insert per item, sorted by variant: each takes a key-share lock on its variant, and a rekeying product save locks variant rows
    // in the same order, so the two never wait on each other in a cycle. The failing insert also names the missing variant.
    for (const item of items) {
      inserting = item.variantId;
      await prisma.orderItem.create({ data: { id: item.id, orderId: order.id, orderCreatedAt: order.createdAt, companyId: order.companyId, variantId: item.variantId, productName: item.productName,
        variantAttributes: item.variantAttributes as Prisma.InputJsonObject, sku: item.sku, position: positions.get(item.id) ?? 0, quantity: BigInt(item.quantity),
        stockDeductedQuantity: BigInt(item.stockDeductedQuantity),
        unitPrice: new Prisma.Decimal(item.unitPrice.amount.toString()), subtotal: new Prisma.Decimal(item.subtotal.amount.toString()),
        ...mentionedPriceColumns(item.mentionedPrice), ...newLineDiscountColumns(item) } });
    }
    if (source && chat?.invoiceRequestedAt) await prisma.chat.updateMany({ where: { companyId: order.companyId, id: source.chatId }, data: { invoiceRequestedAt: null } });
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    if (inserting && isMissingVariantViolation(cause)) {
      const message = "Variant is not available";
      // A message-to-order scan that raced a deletion is retried like any transient failure: the next scan no longer finds the variant.
      return source ? err({ code: "PERSISTENCE_UNAVAILABLE" as const, message }) : err({ code: "VARIANT_NOT_FOUND" as const, message, variantId: inserting });
    }
    if (source && cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2003" && JSON.stringify(cause.meta ?? {}).includes("Order_companyId_sellerId_fkey"))
      return err({ code: "SELLER_UNAVAILABLE" as const, message: "Seller is not available" });
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") {
      const target = cause.meta?.target;
      const adapterConstraint = z.object({ driverAdapterError: z.object({ cause: z.object({
        constraint: z.object({ index: z.string() }),
      }) }) }).safeParse(cause.meta);
      if ((Array.isArray(target) && target.includes("number")) || target === "Order_companyId_number_key" ||
        (adapterConstraint.success && adapterConstraint.data.driverAdapterError.cause.constraint.index === "Order_companyId_number_key")) {
        log.error({ event: "unable_to_save_pending_order", operation: "create_order", errorCode: "ORDER_NUMBER_CONFLICT", err: cause }, "Unable to save pending order");
        return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order" });
      }
      // Un ID generado por el caso de uso no colisiona: tratarlo como fallo reintentable.
      return source ? err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order" }) : err({ code: "ORDER_ALREADY_EXISTS" as const, message: "Order already exists" });
    }
    log.error({ event: "unable_to_save_pending_order", err: cause }, "unable_to_save_pending_order");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save pending order" });
  }
}

/** One statement on the unique `(companyId, id)` index; nothing about the order is logged, because its id is a checkout credential. */
export async function readCatalogOrderConfirmation(companyId: CompanyId, orderId: OrderId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const row = await prisma.order.findFirst({ where: { companyId, id: orderId, fromCatalog: true }, select: { checkoutConfirmedAt: true } });
    return ok(row?.checkoutConfirmedAt ? "confirmed" as const : "not_confirmed" as const);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_check_cart_order", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_check_cart_order");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to check cart order" });
  }
}

export async function orderExists(id: string) {
  try {
    return ok(!!await prisma.order.findFirst({ where: { id }, select: { id: true } }));
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_check_order_id", err: cause }, "unable_to_check_order_id");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to check order ID" });
  }
}

export async function findOrderAggregate(id: OrderId, companyId: CompanyId, operation = "get_order_aggregate") {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const row = await prisma.order.findFirst({ where: { id, companyId }, include: aggregateInclude });
    return ok(row ? await readAggregate(row, companyId, operation) : null);
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) {
      if (!(cause instanceof InvalidStoredDeliveryError)) log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_STORED_ORDER", err: cause }, "Invalid stored order");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_order_aggregate", operation, orderId: id, stage: "load_order", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_order_aggregate");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to load order aggregate" });
  }
}

/** The company's orders among these ids in one query (unknown ids are absent); catalog orders still awaiting buyer confirmation are not visible. */
export async function findOrderAggregatesByIds(ids: readonly OrderId[], companyId: CompanyId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const rows = await prisma.order.findMany({ where: { companyId, id: { in: [...ids] }, NOT: { fromCatalog: true, checkoutConfirmedAt: null } }, include: aggregateInclude });
    return ok(await markAdditionsAfterReport(rows.map((row) => mapAggregate(row, "read_orders_by_ids")), companyId));
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) {
      if (!(cause instanceof InvalidStoredDeliveryError)) log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_STORED_ORDER", err: cause }, "Invalid stored order");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_orders_by_ids", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_orders_by_ids");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to load orders" });
  }
}

export async function findOrderForUpdate(id: OrderId, companyId: CompanyId, operation?: string) {
  requireActiveTransaction(companyId);
  try {
    const started = performance.now();
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Order" WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid FOR UPDATE`;
    if (rows.length && (operation === "set_order_delivery" || operation === "edit_order")) log.debug({ event: "delivery_lock_acquired", operation, orderId: id,
      lockTarget: "order", lockMode: "exclusive", lockWaitMs: Math.round(performance.now() - started) }, "Order delivery lock acquired");
    return rows.length ? findOrderAggregate(id, companyId, operation) : ok(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_lock_order", operation, orderId: id, stage: "lock_order", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_lock_order");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to lock order" });
  }
}

type SaleDocumentReadFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/**
 * What invoicing reads of an order. Inside a transaction it locks the row like `findOrderForUpdate`; without one (the preview) it reads without a lock.
 */
export async function findOrderForSaleDocument(id: OrderId, companyId: CompanyId): Promise<Result<OrderForSaleDocument | null, SaleDocumentReadFailure>> {
  const found = inActiveTransaction() ? await findOrderForUpdate(id, companyId, "find_order_for_sale_document") : await findOrderAggregate(id, companyId, "find_order_for_sale_document");
  if (!found.success) return err({ code: found.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE", message: found.error.message });
  if (!found.data) return ok(null);
  const forSaleDocument = orderForSaleDocumentOf(found.data);
  return forSaleDocument.success ? ok(forSaleDocument.data) : err({ code: "INVALID_STORED_DATA", message: "Invalid stored order" });
}

/**
 * Locks the order row only (no items, payments or buyer) and answers its `taxSubmissionLock`. With `skipLocked`, a row another transaction holds answers `"skipped"`
 * instead of waiting. An order that does not exist answers null.
 */
export async function lockOrderTaxSubmissionLock(id: OrderId, companyId: CompanyId, options: Readonly<{ skipLocked: boolean }>):
  Promise<Result<TaxSubmissionLock | null | "skipped", SaleDocumentReadFailure>> {
  requireActiveTransaction(companyId);
  try {
    const rows = options.skipLocked
      ? await prisma.$queryRaw<Array<{ taxSubmissionLock: unknown }>>`SELECT id, "taxSubmissionLock" FROM "Order" WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid FOR UPDATE SKIP LOCKED`
      : await prisma.$queryRaw<Array<{ taxSubmissionLock: unknown }>>`SELECT id, "taxSubmissionLock" FROM "Order" WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid FOR UPDATE`;
    if (!rows[0]) {
      if (!options.skipLocked) return ok(null);
      const exists = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Order" WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid`;
      return ok(exists.length > 0 ? "skipped" : null);
    }
    if (rows[0].taxSubmissionLock === null) return ok(null);
    const lock = parseTaxSubmissionLock(rows[0].taxSubmissionLock);
    if (!lock.success) {
      log.error({ event: "invalid_stored_tax_submission_lock", orderId: id, errorCode: "INVALID_STORED_DATA" }, "Invalid stored order tax submission lock");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored order tax submission lock" });
    }
    return ok(lock.data);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_lock_order_tax_submission_lock", orderId: id, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_lock_order_tax_submission_lock");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to lock order" });
  }
}

/** Writes only `Order.taxSubmissionLock`. Invoicing owns when; it needs the order's company transaction. */
export async function setTaxSubmissionLock(id: OrderId, companyId: CompanyId, lock: TaxSubmissionLock | null): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  requireActiveTransaction(companyId);
  try {
    const value = lock === null ? Prisma.DbNull : { saleDocumentId: lock.saleDocumentId, status: lock.status };
    const updated = await prisma.order.updateMany({ where: { id, companyId }, data: { taxSubmissionLock: value } });
    if (updated.count !== 1) throw new Error("Locked order was not available for its tax submission lock");
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_set_tax_submission_lock", orderId: id, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_set_tax_submission_lock");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the order tax submission lock" });
  }
}

/** The deduction time is written once: a time already stored (the first deduction) is never moved. Every item ends at its full quantity, also when only a pending part was deducted. */
export async function saveStockDeduction(id: OrderId, companyId: CompanyId, stockDeductedAt: Date, warehouseId: WarehouseId, operation?: string) {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.$executeRaw`WITH marked AS (UPDATE "Order" SET "stockDeducted" = true, "stockDeductedAt" = COALESCE("stockDeductedAt", ${stockDeductedAt}::timestamptz),
        "stockWarehouseId" = CASE WHEN "stockDeducted" THEN "stockWarehouseId" ELSE ${warehouseId}::uuid END
      WHERE id = ${id}::uuid AND "companyId" = ${companyId}::uuid AND (NOT "stockDeducted" OR EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."companyId" = ${companyId}::uuid AND i."orderId" = ${id}::uuid AND i."stockDeductedQuantity" < i.quantity))
      RETURNING id),
      settled AS (UPDATE "OrderItem" i SET "stockDeductedQuantity" = i.quantity FROM marked WHERE i."companyId" = ${companyId}::uuid AND i."orderId" = marked.id AND i."stockDeductedQuantity" <> i.quantity RETURNING i.id)
      SELECT 1 FROM marked`;
    if (updated !== 1) throw new Error("Locked order was not available for stock deduction");
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_stock_deduction", operation, orderId: id, stage: "save_stock_deduction", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_stock_deduction");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save stock deduction" });
  }
}

export async function savePayment(payment: Payment, companyId: CompanyId) {
  requireActiveTransaction(companyId);
  try {
    await prisma.payment.create({ data: { id: payment.id, companyId, orderId: payment.orderId,
      status: payment.status, amount: payment.amount ? new Prisma.Decimal(payment.amount.amount.toString()) : null,
      currency: payment.amount ? payment.amount.currency : payment.currency,
      method: payment.method, walletProvider: payment.walletProvider ?? null, ...paymentMethodColumns(payment), deductStockIfPartial: stockRequested(payment), data: paymentDataJson(payment) } });
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002")
      return err({ code: "PAYMENT_CONFLICT" as const, message: "Payment ID already exists" });
    log.error({ event: "unable_to_save_payment", err: cause }, "unable_to_save_payment");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save payment" });
  }
}

export async function updatePayment(payment: Payment, companyId: CompanyId, expectedStatus: "reported" | "confirmed") {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.payment.updateMany({ where: { id: payment.id, orderId: payment.orderId, companyId, status: expectedStatus },
      data: { status: payment.status, amount: payment.amount ? new Prisma.Decimal(payment.amount.amount.toString()) : null,
        method: payment.method, walletProvider: payment.walletProvider ?? null, ...paymentMethodColumns(payment), deductStockIfPartial: stockRequested(payment), data: paymentDataJson(payment) } });
    return updated.count === 1 ? ok<null>(null) : err({ code: "PAYMENT_CONFLICT" as const, message: "Payment changed during update" });
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_update_payment", err: cause }, "unable_to_update_payment");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to update payment" });
  }
}

export async function saveCompletion(id: OrderId, companyId: CompanyId, completedAt: Date | null) {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId, deliveryStatus: "delivered", cancelled: false },
      data: { completedAt } });
    return updated.count === 1 ? ok<null>(null) : err({ code: "INVALID_ORDER" as const, message: "Delivered order changed during update" });
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_order_completion", err: cause }, "unable_to_save_order_completion");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order completion" });
  }
}

const dispatchColumns = ({ scheduledDispatchDate, deliveryTransitDays }: DispatchScheduleChange) =>
  ({ scheduledDispatchDate: scheduledDispatchDate && new Date(scheduledDispatchDate), deliveryTransitDays });

export async function saveDispatchSchedule(id: OrderId, companyId: CompanyId, change: DispatchScheduleChange) {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId, cancelled: false, deliveryStatus: "pending" },
      data: dispatchColumns(change) });
    if (updated.count !== 1) throw new Error("Locked order was not available for scheduling");
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_dispatch_schedule", err: cause }, "unable_to_save_dispatch_schedule");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save dispatch schedule" });
  }
}

export async function saveFulfillment(id: OrderId, companyId: CompanyId, change: FulfillmentChange) {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId, cancelled: false, stockDeducted: true,
      deliveryStatus: change.deliveryStatus === "shipped" ? "pending" : { in: ["pending", "shipped"] } },
    data: { deliveryStatus: change.deliveryStatus, shippedAt: change.shippedAt, deliveredAt: change.deliveredAt, completedAt: change.completedAt } });
    if (updated.count !== 1) throw new Error("Locked order was not available for fulfillment");
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_fulfillment", err: cause }, "unable_to_save_fulfillment");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save fulfillment" });
  }
}

export async function saveCancellation(id: OrderId, companyId: CompanyId, cancelledAt: Date) {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId, deliveryStatus: "pending", cancelled: false, completedAt: null },
      data: { cancelled: true, cancelledAt } });
    if (updated.count !== 1) throw new Error("Locked order was not available for cancellation");
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_order_cancellation", err: cause }, "unable_to_save_order_cancellation");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order cancellation" });
  }
}

export async function saveStockRestoration(id: OrderId, companyId: CompanyId) {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId, cancelled: true, stockDeducted: true }, data: { stockDeducted: false } });
    if (updated.count !== 1) throw new Error("Locked cancelled order was not available for restoration");
    await prisma.orderItem.updateMany({ where: { orderId: id, companyId, stockDeductedQuantity: { not: 0n } }, data: { stockDeductedQuantity: 0n } });
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_stock_restoration", err: cause }, "Unable to save stock restoration");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save stock restoration" });
  }
}

export async function saveDelivery(id: OrderId, companyId: CompanyId, change: DeliveryWrite) {
  requireActiveTransaction(companyId);
  if (change.delivery === null || !parseDeliverySnapshot(change.delivery).success) throw new Error("Invalid delivery snapshot");
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId, deliveryStatus: "pending", cancelled: false },
      data: { delivery: change.delivery as Prisma.InputJsonObject,
        deliveryCost: change.deliveryCost === null ? null : new Prisma.Decimal(change.deliveryCost.amount.toString()),
        deliveryCharge: new Prisma.Decimal(change.deliveryCharge.amount.toString()),
        extraFeeCharge: new Prisma.Decimal(change.extraFeeCharge.amount.toString()),
        total: new Prisma.Decimal(change.total.amount.toString()),
        freeDelivery: jsonColumn(orderDiscountColumns(change).freeDelivery),
        ...dispatchColumns(change),
        ...change.deliveryZoneId !== undefined ? { deliveryZoneId: change.deliveryZoneId } : {} } });
    if (updated.count !== 1) throw new Error("Locked order was not available for delivery update");
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_order_delivery", operation: "set_order_delivery", orderId: id, deliveryMethod: change.delivery?.method,
      stage: "save_delivery", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_order_delivery");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order delivery" });
  }
}

export async function findOrders(criteria: OrderCriteria) {
  const where: Prisma.OrderWhereInput = {
    companyId: getCompanyId(),
    ...(criteria.customer.kind === "general_public" ? { buyer: { is: null } } : {}),
    NOT: { fromCatalog: true, checkoutConfirmedAt: null },
    completedAt: { not: null, ...(criteria.completedFrom ? { gte: criteria.completedFrom } : {}), ...(criteria.completedBefore ? { lt: criteria.completedBefore } : {}) },
  };
  try {
    const [rows, total] = await Promise.all([
      prisma.order.findMany({ where, orderBy: [{ completedAt: "desc" }, { id: "asc" }], skip: (criteria.page - 1) * 20, take: 20,
        select: { number: true, id: true, completedAt: true, buyer: true, chatId: true, fromCatalog: true, registerShiftId: true, sellerId: true, currency: true, total: true } }),
      prisma.order.count({ where }),
    ]);
    return ok({ items: rows.map((row) => {
      if (!row.completedAt || !isCurrency(row.currency))
        throw new InvalidStoredOrderError("Invalid stored order summary");
      return { number: storedNumber(row.number), id: row.id, completedAt: row.completedAt, sellerId: row.sellerId,
        buyer: row.buyer ? { contactId: row.buyer.contactId, name: row.buyer.name, phone: row.buyer.phone } : null,
        source: orderSource(row),
        total: { amount: row.total.toNumber(), currency: row.currency } };
    }), page: criteria.page, pageSize: 20, total });
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) {
      if (!(cause instanceof InvalidStoredDeliveryError)) log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_STORED_ORDER", err: cause }, "Invalid stored order");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_list_orders", err: cause }, "unable_to_list_orders");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to list orders" });
  }
}

/** Sum of the confirmed payments of an order aliased `o`. */
const confirmedPaid = Prisma.sql`coalesce((SELECT sum(p.amount) FROM "Payment" p WHERE p."orderId" = o.id
  AND p."companyId" = o."companyId" AND p.status = 'confirmed'), 0)`;

/** `to_review` does not depend on the order, so PostgreSQL reads the reported payments once. */
const paymentPredicates = (companyId: CompanyId) => ({
  none: Prisma.sql`(${confirmedPaid} = 0 AND o.total > 0)`,
  partial: Prisma.sql`(${confirmedPaid} > 0 AND ${confirmedPaid} < o.total)`,
  paid: Prisma.sql`${confirmedPaid} >= o.total`,
  to_review: Prisma.sql`o.id IN (SELECT p."orderId" FROM "Payment" p WHERE p."companyId" = ${companyId}::uuid AND p.status = 'reported')`,
}) as const;
const sourcePredicates = {
  catalog: Prisma.sql`o."fromCatalog"`,
  whatsapp: Prisma.sql`(NOT o."fromCatalog" AND o."chatId" IS NOT NULL)`,
  manual: Prisma.sql`(NOT o."fromCatalog" AND o."chatId" IS NULL AND o."registerShiftId" IS NULL)`,
  in_store: Prisma.sql`o."registerShiftId" IS NOT NULL`,
} as const;

/** The WHERE predicates of the mixed listing over `"Order" o LEFT JOIN "OrderBuyer" b`. */
function aggregatePredicates(criteria: AggregateCriteria, companyId: CompanyId) {
  const predicates = [Prisma.sql`o."companyId" = ${companyId}::uuid`, visibleOrder];
  if (criteria.cancelled === "exclude") predicates.push(Prisma.sql`o.cancelled = false`);
  if (criteria.customer.kind === "general_public") predicates.push(Prisma.sql`b."orderId" IS NULL`);
  if (criteria.customer.kind === "customer") predicates.push(Prisma.sql`o."customerId" = ${criteria.customer.customerId}::uuid`);
  if (criteria.createdFrom) predicates.push(Prisma.sql`o."createdAt" >= ${criteria.createdFrom}`);
  if (criteria.createdBefore) predicates.push(Prisma.sql`o."createdAt" < ${criteria.createdBefore}`);
  if (criteria.deliveryStatus) predicates.push(Prisma.sql`o."deliveryStatus" = ${criteria.deliveryStatus}`);
  if (criteria.deliveryStatus === "pending") predicates.push(Prisma.sql`o.cancelled = false`);
  if (criteria.courierId) predicates.push(Prisma.sql`o.delivery -> 'courier' ->> 'id' = ${criteria.courierId}`);
  const scheduled = criteria.scheduled;
  if (scheduled?.kind === "unscheduled") predicates.push(Prisma.sql`o."scheduledDispatchDate" IS NULL`);
  if (scheduled && "from" in scheduled) predicates.push(Prisma.sql`o."scheduledDispatchDate" >= ${scheduled.from}::date`);
  if (scheduled && "through" in scheduled) predicates.push(Prisma.sql`o."scheduledDispatchDate" <= ${scheduled.through}::date`);
  if (criteria.shippedFrom) predicates.push(Prisma.sql`o."shippedAt" >= ${criteria.shippedFrom}`);
  if (criteria.shippedBefore) predicates.push(Prisma.sql`o."shippedAt" < ${criteria.shippedBefore}`);
  if (criteria.search) {
    const number = /^#?\d+$/.test(criteria.search) ? Number(criteria.search.replace(/^#/, "")) : NaN;
    const byNumber = Number.isSafeInteger(number) ? Prisma.sql`o.number = ${BigInt(number)}` : Prisma.sql`false`;
    if (criteria.searchPhone === "exclude") {
      // Assistant search: digits never match a customer name, so a hidden phone cannot be rebuilt by probing. A query with any numeric character searches the order number only.
      predicates.push(/\p{N}/u.test(criteria.search.normalize("NFKC")) ? byNumber : Prisma.sql`strpos(lower(coalesce(b.name, '')), lower(${criteria.search})) > 0`);
    } else {
      predicates.push(Prisma.sql`(strpos(lower(coalesce(b.name, '')), lower(${criteria.search})) > 0 OR strpos(b.phone, ${criteria.search}) > 0
        ${Number.isSafeInteger(number) ? Prisma.sql`OR o.number = ${BigInt(number)}` : Prisma.empty})`);
    }
  }
  if (criteria.view === "unpaid") predicates.push(Prisma.sql`o.cancelled = false AND ${confirmedPaid} < o.total`);
  if (criteria.view === "paid") predicates.push(Prisma.sql`o.cancelled = false AND ${confirmedPaid} >= o.total`);
  if (criteria.view === "undelivered") predicates.push(Prisma.sql`o.cancelled = false AND o."deliveryStatus" IN ('pending', 'shipped')`);
  if (criteria.unpaid) predicates.push(Prisma.sql`o.cancelled = false AND ${confirmedPaid} < o.total`);
  if (criteria.undelivered) predicates.push(Prisma.sql`o.cancelled = false AND o."deliveryStatus" IN ('pending', 'shipped')`);
  if (criteria.payments) predicates.push(Prisma.sql`o.cancelled = false AND (${Prisma.join(criteria.payments.map((state) => paymentPredicates(companyId)[state]), " OR ")})`);
  if (criteria.deliveries) predicates.push(Prisma.sql`o.cancelled = false AND o."deliveryStatus" IN (${Prisma.join(criteria.deliveries)})`);
  if (criteria.methods) predicates.push(Prisma.sql`o.delivery ->> 'method' IN (${Prisma.join(criteria.methods)})`);
  if (criteria.sources) predicates.push(Prisma.sql`(${Prisma.join(criteria.sources.map((source) => sourcePredicates[source]), " OR ")})`);
  if (criteria.branchIds) predicates.push(Prisma.sql`o."branchId" IN (${Prisma.join(criteria.branchIds.map((id) => Prisma.sql`${id}::uuid`))})`);
  if (criteria.categoryId) predicates.push(Prisma.sql`EXISTS (SELECT 1 FROM "OrderItem" i
    JOIN "ProductVariant" v ON v."companyId" = i."companyId" AND v.id = i."variantId"
    JOIN "ProductCategoryAssignment" a ON a."companyId" = v."companyId" AND a."productId" = v."productId"
    WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND a."categoryId" = ${criteria.categoryId}::uuid)`);
  return predicates;
}

export async function findOrderAggregates(criteria: AggregateCriteria, companyId: CompanyId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  const predicates = aggregatePredicates(criteria, companyId);
  try {
    const [page] = await prisma.$queryRaw<{ ids: string[]; total: number }[]>(Prisma.sql`
      WITH matching AS (SELECT o.id, o."createdAt" FROM "Order" o
        LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"
        WHERE ${Prisma.join(predicates, " AND ")})
      SELECT ARRAY(SELECT id FROM matching ORDER BY "createdAt" DESC, id ASC
        LIMIT 20 OFFSET ${(criteria.page - 1) * 20}) AS ids,
        (SELECT count(*)::int FROM matching) AS total`);
    const rows = await prisma.order.findMany({ where: { companyId, id: { in: page.ids } },
      include: aggregateInclude, orderBy: [{ createdAt: "desc" }, { id: "asc" }] });
    const total = page.total;
    return ok<AggregatePage>({ items: rows.map((row) => mapAggregate(row, "list_order_aggregates")), page: criteria.page, pageSize: 20, total });
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) {
      if (!(cause instanceof InvalidStoredDeliveryError)) log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_STORED_ORDER", err: cause }, "Invalid stored order");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_list_order_aggregates", err: cause }, "unable_to_list_order_aggregates");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to list orders" });
  }
}

/** How many orders the mixed listing would hold for these criteria, ignoring the page. */
export async function countOrderAggregates(criteria: AggregateCriteria, companyId: CompanyId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const [row] = await prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
      SELECT count(*)::int AS total FROM "Order" o
        LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"
        WHERE ${Prisma.join(aggregatePredicates(criteria, companyId), " AND ")}`);
    return ok(row.total);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_count_order_aggregates", err: cause }, "unable_to_count_order_aggregates");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to count orders" });
  }
}

/** The company's order with this number, with its derived state; the caller's composition hides unconfirmed catalog orders. */
export async function findOrderAggregateByNumber(number: OrderNumber, companyId: CompanyId, operation = "get_order_aggregate_by_number") {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const row = await prisma.order.findFirst({ where: { companyId, number: BigInt(number) }, include: aggregateInclude });
    return ok(row ? await readAggregate(row, companyId, operation) : null);
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) {
      if (!(cause instanceof InvalidStoredDeliveryError)) log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_STORED_ORDER", err: cause }, "Invalid stored order");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_load_order_by_number", operation, orderNumber: number, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_load_order_by_number");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to load order" });
  }
}

/** Whether the company has an order the seller can see. */
export async function existsOrder(companyId: CompanyId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const [row] = await prisma.$queryRaw<{ found: boolean }[]>(Prisma.sql`SELECT EXISTS (SELECT 1 FROM "Order" o WHERE o."companyId" = ${companyId}::uuid AND ${visibleOrder}) AS found`);
    return ok(row?.found === true);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_check_any_order", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_check_any_order");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to check orders" });
  }
}

const unpaidSummaryRow = z.object({ currency: z.string(), count: z.number().int().nonnegative(), pendingReports: z.number().int().nonnegative(), owed: z.string().regex(/^\d+(\.\d+)?$/) });

/** One aggregate over the unpaid orders (the `unpaid` view's predicate) matching the filters: count, balance per currency and how many have a payment report waiting. */
export async function summarizeUnpaidOrders(criteria: AggregateCriteria, companyId: CompanyId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    // Payments are grouped once and hash-joined: a correlated sum per order costs about 2.5x more at 50 000 orders.
    const balance = orderBalance(Prisma.sql`o.total`, Prisma.sql`coalesce(c.confirmed, 0)`);
    // The balance is applied from the joined payments, so the `view` predicate (a correlated sum) is left out.
    const predicates = aggregatePredicates({ ...criteria, view: "all" }, companyId);
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`WITH paid AS (SELECT p."orderId", coalesce(sum(p.amount) FILTER (WHERE p.status = 'confirmed'), 0) AS confirmed,
        coalesce(bool_or(p.status = 'reported'), false) AS reported FROM "Payment" p WHERE p."companyId" = ${companyId}::uuid GROUP BY p."orderId")
      SELECT o.currency, count(*)::int AS count, (count(*) FILTER (WHERE coalesce(c.reported, false)))::int AS "pendingReports", sum(${balance.owed})::text AS owed
      FROM "Order" o LEFT JOIN paid c ON c."orderId" = o.id
      LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"
      WHERE ${Prisma.join(predicates, " AND ")} AND o.cancelled = false AND ${balance.unpaid}
      GROUP BY o.currency ORDER BY o.currency`);
    const parsed = z.array(unpaidSummaryRow).safeParse(rows);
    if (!parsed.success || parsed.data.some((row) => !isCurrency(row.currency))) {
      log.error({ event: "unpaid_summary_invalid_row", errorCode: "INVALID_STORED_ORDER" }, "Invalid unpaid summary row");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    const owed: Money[] = parsed.data.map((row) => ({ amount: Number(row.owed), currency: row.currency as Money["currency"] }));
    return ok<UnpaidSummary>({ count: parsed.data.reduce((sum, row) => sum + row.count, 0), withPendingReport: parsed.data.reduce((sum, row) => sum + row.pendingReports, 0), owed });
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_summarize_unpaid_orders", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_summarize_unpaid_orders");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to summarize unpaid orders" });
  }
}

const dispatchCandidateRow = z.object({
  id: z.uuid(), warehouseId: z.uuid(), number: z.string().regex(/^\d+$/), createdAt: z.date(), scheduledDispatchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), stockDeducted: z.boolean(),
  total: z.string().regex(/^\d+(\.\d+)?$/), currency: z.string(), method: z.enum(["home", "agency", "store"]).nullable(), hasReportedPayment: z.boolean(),
  items: z.array(z.object({ variantId: z.uuid(), quantity: z.number().int().positive().safe(), deducted: z.number().int().nonnegative().safe() })).min(1),
  payments: z.array(z.object({ amount: z.number().positive().finite(), currency: z.string(), deductStockIfPartial: z.boolean() })),
});

/**
 * Pending, not cancelled orders scheduled through `through` that match the listing filters, oldest date first, as light rows (items and confirmed payments aggregated in SQL).
 * `"too_many"` when more than `max` match. The `Order_dispatch_queue_idx` predicate is repeated with literals so a generic plan can use the partial index.
 */
export async function findDispatchCandidates(through: DispatchDate, criteria: AggregateCriteria, max: number, companyId: CompanyId) {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const raw = await prisma.$queryRaw<unknown[]>(Prisma.sql`${branchWarehouses(companyId)} SELECT o.id, o.number::text AS number, o."createdAt", o."scheduledDispatchDate"::text AS "scheduledDispatchDate",
      o."stockDeducted", o.total::text AS total, o.currency, o.delivery ->> 'method' AS method, pay.reported AS "hasReportedPayment",
      CASE WHEN o."stockDeducted" THEN o."stockWarehouseId" ELSE place."warehouseId" END AS "warehouseId",
      (SELECT coalesce(json_agg(json_build_object('variantId', i."variantId", 'quantity', i.quantity, 'deducted', i."stockDeductedQuantity") ORDER BY i.id), '[]'::json)
         FROM "OrderItem" i WHERE i."companyId" = o."companyId" AND i."orderId" = o.id) AS items,
      pay.confirmed AS payments
      FROM "Order" o
      JOIN place ON place."branchId" = o."branchId"
      LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"
      CROSS JOIN LATERAL (SELECT coalesce(json_agg(json_build_object('amount', p.amount, 'currency', p.currency, 'deductStockIfPartial', p."deductStockIfPartial") ORDER BY p.id)
          FILTER (WHERE p.status = 'confirmed'), '[]'::json) AS confirmed, coalesce(bool_or(p.status = 'reported'), false) AS reported
        FROM "Payment" p WHERE p."companyId" = o."companyId" AND p."orderId" = o.id) pay
      WHERE ${Prisma.join(aggregatePredicates(criteria, companyId), " AND ")} AND NOT o.cancelled AND o."deliveryStatus" = 'pending'
        AND o."scheduledDispatchDate" <= ${through}::date
      ORDER BY o."scheduledDispatchDate", o.number LIMIT ${max + 1}`);
    if (raw.length > max) return ok<readonly DispatchCandidate[] | "too_many">("too_many");
    const candidates = raw.map((row): DispatchCandidate => {
      const parsed = dispatchCandidateRow.safeParse(row);
      const [first, ...rest] = parsed.success ? parsed.data.items : [];
      const number = parsed.success ? parseOrderNumber(Number(parsed.data.number)) : null;
      const date = parsed.success ? parseDispatchDate(parsed.data.scheduledDispatchDate) : null;
      if (!parsed.success || !first || !number?.success || !date?.success || !isCurrency(parsed.data.currency) || parsed.data.payments.some((payment) => payment.currency !== parsed.data.currency))
        throw new InvalidStoredOrderError("Invalid stored dispatch candidate");
      const currency = parsed.data.currency;
      const line = (item: typeof first) => ({ variantId: item.variantId as VariantId, quantity: item.quantity as PositiveInteger, deducted: item.deducted as NonNegativeInteger });
      return { id: parsed.data.id as OrderId, createdAt: parsed.data.createdAt, cancelled: false, stockDeducted: parsed.data.stockDeducted, deliveryStatus: "pending",
        total: { amount: Number(parsed.data.total), currency }, items: [line(first), ...rest.map(line)],
        confirmedPayments: parsed.data.payments.map((payment) => ({ amount: { amount: payment.amount, currency }, deductStockIfPartial: payment.deductStockIfPartial })),
        warehouseId: parsed.data.warehouseId as WarehouseId, number: number.data, scheduledDispatchDate: date.data, deliveryMethod: parsed.data.method, hasReportedPayment: parsed.data.hasReportedPayment };
    });
    return ok<readonly DispatchCandidate[] | "too_many">(candidates);
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) {
      log.error({ event: "dispatch_candidate_invalid", errorCode: "INVALID_STORED_ORDER", err: cause }, "Invalid stored dispatch candidate");
      return err({ code: "INVALID_ORDER" as const, message: "Invalid stored order" });
    }
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_dispatch_candidates", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_dispatch_candidates");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read the dispatch queue" });
  }
}

function storedNumber(value: bigint): OrderNumber {
  const parsed = parseOrderNumber(Number(value));
  if (!parsed.success) throw new InvalidStoredOrderError("Invalid stored order number");
  return parsed.data;
}

export async function allocateOrderNumber(companyId: CompanyId) {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<Array<{ number: bigint }>>`UPDATE "Company" SET "nextOrderNumber" = "nextOrderNumber" + 1 WHERE id = ${companyId}::uuid AND "nextOrderNumber" <= 9007199254740991 RETURNING "nextOrderNumber" - 1 AS number`;
    if (!rows.length) {
      log.error({ event: "unable_to_allocate_order_number", operation: "create_order", errorCode: "ORDER_NUMBER_EXHAUSTED" }, "Unable to allocate order number");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to allocate order number" });
    }
    return ok(storedNumber(rows[0].number));
  } catch (cause) {
    if (!knownFailure(cause) && !(cause instanceof InvalidStoredOrderError)) throw cause;
    log.error({ event: "unable_to_allocate_order_number", operation: "create_order", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to allocate order number");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to allocate order number" });
  }
}

/** Most recent order of the chat that still accepts items; mirrors `isOpenForMessageItems` and is re-checked after locking. */
export async function findOpenChatOrderCandidate(chatId: ChatId, closing: OrderClosing) {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT o.id FROM "Order" o
      WHERE o."companyId" = ${companyId}::uuid AND o."chatId" = ${chatId}::uuid
        AND ${openForMessagesSql(closing)}
      ORDER BY o."createdAt" DESC, o.number DESC LIMIT 1`;
    return ok(rows[0] ? rows[0].id as OrderId : null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_open_chat_order", err: cause }, "unable_to_find_open_chat_order");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find open chat order" });
  }
}

type ItemChangesFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }> | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>;

/** What an item change can move of the order's discounts; the delivery charge follows a free delivery that was given or taken. */
function itemDiscountColumns(order: OrderAggregate) {
  const { discount, discountAmount, freeDelivery } = orderDiscountColumns(order);
  return { discount: jsonColumn(discount), discountAmount, freeDelivery: jsonColumn(freeDelivery), deliveryCharge: new Prisma.Decimal(order.deliveryCharge.amount.toString()) };
}

/** Whether a line of the order carries this addition from the order detail. */
export async function findOrderAddition(orderId: OrderId, companyId: CompanyId, additionId: AdditionId): Promise<Result<boolean, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  requireActiveTransaction(companyId);
  try {
    return ok(await prisma.orderItem.findFirst({ where: { companyId, orderId, lastAdditionId: additionId }, select: { id: true } }) !== null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_order_addition", orderId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_order_addition");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read the order" });
  }
}

/** Marks the line that an addition from the order detail created or raised. */
export async function saveOrderAddition(orderId: OrderId, companyId: CompanyId, itemId: OrderItemId, additionId: AdditionId): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  requireActiveTransaction(companyId);
  try {
    const { count } = await prisma.orderItem.updateMany({ where: { companyId, orderId, id: itemId }, data: { lastAdditionId: additionId } });
    if (count === 1) return ok(null);
    log.error({ event: "unable_to_save_order_addition", orderId, errorCode: "UNEXPECTED_ROW_COUNT" }, "unable_to_save_order_addition");
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_order_addition", orderId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_order_addition");
  }
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save the addition" });
}

/**
 * Applies the row changes of an item edit to the locked order and stores its recalculated totals, in a fixed number of statements:
 * one delete, one update of every kept line (the order discount moves the share of all), one insert of the added items, one update of the line positions and the totals.
 */
export async function saveItemChanges(order: OrderAggregate, changes: OrderItemChanges): Promise<Result<null, ItemChangesFailure>> {
  requireActiveTransaction(order.companyId);
  const money = (value: number) => new Prisma.Decimal(value.toString());
  const unavailable = (message: string) => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
  try {
    // Removals first: a replaced variant frees its (order, variant) pair for the item that takes its place.
    if (changes.removedItemIds.length) await prisma.orderItem.deleteMany({ where: { orderId: order.id, id: { in: [...changes.removedItemIds] } } });
    const added = new Set(changes.added.map((item) => item.id));
    const lines = order.items.filter((item) => !added.has(item.id));
    // An updated item that is not a line of the order stays in the statement, so the row count refuses it.
    const lineIds = new Set(lines.map((item) => item.id));
    const kept = [...lines, ...changes.updated.filter((item) => !lineIds.has(item.id))];
    if (kept.length) {
      const values = Prisma.join(kept.map((item) => {
        const { regularUnitPrice, discounts, orderDiscountShare } = lineDiscountColumns(item);
        return Prisma.sql`(${item.id}::uuid, ${BigInt(item.quantity)}::bigint, ${money(item.unitPrice.amount).toString()}::numeric(11,2), ${money(item.subtotal.amount).toString()}::numeric(15,2),
        ${item.mentionedPrice ? money(item.mentionedPrice.amount.amount).toString() : null}::numeric(11,2), ${item.mentionedPrice?.units ?? null}::int,
        ${regularUnitPrice?.toString() ?? null}::numeric(11,2), ${discounts ? JSON.stringify(discounts) : null}::jsonb, ${orderDiscountShare.toString()}::numeric(15,2))`;
      }));
      const count = await prisma.$executeRaw`UPDATE "OrderItem" i SET quantity = v.quantity, "unitPrice" = v."unitPrice", subtotal = v.subtotal, "mentionedPriceAmount" = v.amount, "mentionedPriceUnits" = v.units,
        "regularUnitPrice" = v.regular, discounts = v.discounts, "orderDiscountShare" = v.share
        FROM (VALUES ${values}) AS v(id, quantity, "unitPrice", subtotal, amount, units, regular, discounts, share)
        WHERE i.id = v.id AND i."orderId" = ${order.id}::uuid AND i."companyId" = ${order.companyId}::uuid`;
      if (count !== kept.length) {
        log.error({ event: "unable_to_save_item_changes", orderId: order.id, errorCode: "UNEXPECTED_ROW_COUNT" }, "unable_to_save_item_changes");
        return unavailable("Unable to save item changes");
      }
    }
    // Inserts take their locks on the variants in a fixed order, so two concurrent additions cannot wait for each other.
    const inserts = [...changes.added].sort((a, b) => a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0);
    if (inserts.length) {
      // The driver does not expose the key detail of a foreign-key violation, so the variants are locked (KEY SHARE, in id order, as the inserts would)
      // and the first one that is gone is named before the insert; the violation below only remains for a company mismatch.
      const ids = inserts.map((item) => item.variantId);
      const present = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "ProductVariant" WHERE id = ANY(${ids}::uuid[]) AND "companyId" = ${order.companyId}::uuid ORDER BY id FOR KEY SHARE`;
      const found = new Set(present.map((row) => row.id));
      const missing = ids.find((id) => !found.has(id));
      if (missing) return err({ code: "VARIANT_NOT_FOUND" as const, message: "Variant is not available", variantId: missing as VariantId });
    }
    if (inserts.length) await prisma.orderItem.createMany({ data: inserts.map((item) => ({ id: item.id, orderId: order.id, orderCreatedAt: order.createdAt, variantId: item.variantId, productName: item.productName,
      variantAttributes: item.variantAttributes as Prisma.InputJsonObject, sku: item.sku, quantity: BigInt(item.quantity),
      unitPrice: money(item.unitPrice.amount), subtotal: money(item.subtotal.amount), ...mentionedPriceColumns(item.mentionedPrice), ...newLineDiscountColumns(item) })) });
    // The lines keep the order the seller entered them in: the stored position follows the order of the aggregate.
    const places = Prisma.join(order.items.map((item, position) => Prisma.sql`(${item.id}::uuid, ${position}::int)`));
    await prisma.$executeRaw`UPDATE "OrderItem" i SET "position" = v.position FROM (VALUES ${places}) AS v(id, position)
      WHERE i.id = v.id AND i."orderId" = ${order.id}::uuid AND i."companyId" = ${order.companyId}::uuid AND i."position" <> v.position`;
    const updated = await prisma.order.updateMany({ where: { id: order.id, companyId: order.companyId, cancelled: false },
      data: { itemsTotal: money(order.itemsTotal.amount), total: money(order.total.amount), ...itemDiscountColumns(order) } });
    if (updated.count !== 1) throw new Error("Locked order was not available for item changes");
    return ok(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    if (isMissingVariantViolation(cause)) return unavailable("Variant is not available");
    log.error({ event: "unable_to_save_item_changes", orderId: order.id, err: cause }, "unable_to_save_item_changes");
    return unavailable("Unable to save item changes");
  }
}

/** Sets or replaces the order's buyer (nulls included), or removes the row when the order has no buyer left. */
export async function saveOrderCustomer(id: OrderId, companyId: CompanyId, buyer: OrderBuyer | null): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  requireActiveTransaction(companyId);
  try {
    if (buyer) await prisma.orderBuyer.upsert({ where: { companyId_orderId: { companyId, orderId: id } },
      create: { companyId, orderId: id, contactId: buyer.contactId, name: buyer.name, phone: buyer.phone },
      update: { contactId: buyer.contactId, name: buyer.name, phone: buyer.phone } });
    else await prisma.orderBuyer.deleteMany({ where: { companyId, orderId: id } });
    return ok(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_order_customer", orderId: id, err: cause }, "unable_to_save_order_customer");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order customer" });
  }
}

/** Sets or clears the order's billing data. */
export async function saveOrderBilling(id: OrderId, companyId: CompanyId, billing: OrderBilling | null): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.order.updateMany({ where: { id, companyId }, data: { billing: billing === null ? Prisma.DbNull : billing } });
    return ok(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_order_billing", orderId: id, err: cause }, "unable_to_save_order_billing");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save order billing data" });
  }
}

/** Ties the order to a customer of its company, or clears the link (`null`). Requires the transaction that holds the order lock. */
export async function setOrderCustomer(id: OrderId, companyId: CompanyId, customerId: CustomerId | null): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  requireActiveTransaction(companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id, companyId }, data: { customerId } });
    if (updated.count !== 1) {
      log.error({ event: "order_customer_target_missing", orderId: id }, "order_customer_target_missing");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Order was not available for its customer" });
    }
    return ok(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_set_order_customer", orderId: id, err: cause }, "unable_to_set_order_customer");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to set order customer" });
  }
}

/** The contact of the order's buyer, read without a lock (the caller locks the contact before the order). Null when the order has no buyer contact or does not exist. */
export async function findOrderContact(id: OrderId, companyId: CompanyId): Promise<Result<ContactId | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const row = await prisma.orderBuyer.findFirst({ where: { companyId, orderId: id }, select: { contactId: true } });
    return ok(row?.contactId ? row.contactId as ContactId : null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_order_contact", orderId: id, err: cause }, "unable_to_find_order_contact");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find order contact" });
  }
}

const currentCustomerRowSchema = z.object({ orderId: z.uuid(), customerId: z.uuid().nullable(), name: z.string().nullable(), phone: z.string().nullable(), documentType: z.enum(customerDocumentTypes).nullable(), documentNumber: z.string().regex(/^[A-Z0-9]{1,12}$/).nullable(),
  favoritePaymentMethodId: z.uuid().nullable() }).refine((row) => (row.documentType === null) === (row.documentNumber === null));

const paymentMethodNameRowSchema = z.object({ orderId: z.string(), paymentId: z.string().nullable(), method: z.enum(["digital_wallet", "bank_transfer", "cash", "card"]).nullable(),
  paymentMethodId: z.string().nullable(), paymentMethodName: z.string().nullable() });
export type OrderPaymentMethodName = Readonly<{ paymentId: PaymentId; kind: PaymentKind; paymentMethod: Readonly<{ id: PaymentMethodId; name: string }> | null }>;

/**
 * The real kind and the method copied at confirmation of each confirmed or voided payment of one order, in one statement that also checks the order exists.
 * It reads no `data` and never loads the aggregate; its cost is bounded by the order's payments. `null` when the order does not exist.
 */
export async function findPaymentMethodNames(id: OrderId, companyId: CompanyId): Promise<Result<readonly OrderPaymentMethodName[] | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT o.id AS "orderId", p.id AS "paymentId", p.method, p."paymentMethodId", p."paymentMethodName"
      FROM "Order" o LEFT JOIN "Payment" p ON p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status IN ('confirmed', 'voided')
      WHERE o."companyId" = ${companyId}::uuid AND o.id = ${id}::uuid ORDER BY p.id`;
    if (rows.length === 0) return ok(null);
    const names: OrderPaymentMethodName[] = [];
    for (const raw of rows) {
      const row = paymentMethodNameRowSchema.safeParse(raw);
      if (!row.success || (row.data.paymentId !== null && row.data.method === null) || (row.data.paymentMethodId === null) !== (row.data.paymentMethodName === null)) {
        log.error({ event: "invalid_stored_payment", companyId, orderId: id, operation: "find_payment_method_names", errorCode: "INVALID_STORED_DATA" }, "invalid_stored_payment");
        return err({ code: "INVALID_STORED_DATA" as const, message: "Invalid stored payment" });
      }
      if (row.data.paymentId === null || row.data.method === null) continue;
      names.push({ paymentId: row.data.paymentId as PaymentId, kind: row.data.method,
        paymentMethod: row.data.paymentMethodId && row.data.paymentMethodName ? { id: row.data.paymentMethodId as PaymentMethodId, name: row.data.paymentMethodName } : null });
    }
    return ok(names);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_payment_method_names", companyId, orderId: id, err: cause }, "unable_to_find_payment_method_names");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find payment method names" });
  }
}

/**
 * The order's current customer in one query: the order by primary key and its customer by the company-scoped key.
 * `null` when the order does not exist; `{ customer: null }` when it has none.
 */
export async function findOrderCustomer(id: OrderId, companyId: CompanyId): Promise<Result<Readonly<{ customer: CurrentOrderCustomer | null }> | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT o.id AS "orderId", c.id AS "customerId", c.name, c.phone, c."documentType", c."documentNumber", c."favoritePaymentMethodId"
      FROM "Order" o LEFT JOIN "Customer" c ON c."companyId" = o."companyId" AND c.id = o."customerId"
      WHERE o."companyId" = ${companyId}::uuid AND o.id = ${id}::uuid`;
    if (rows.length === 0) return ok(null);
    const row = currentCustomerRowSchema.safeParse(rows[0]);
    if (!row.success) return err({ code: "INVALID_STORED_DATA" as const, message: "Invalid stored customer" });
    if (row.data.customerId === null) return ok({ customer: null });
    const document: CustomerDocument | null = row.data.documentType && row.data.documentNumber ? { type: row.data.documentType, number: row.data.documentNumber as DocumentNumber } : null;
    return ok({ customer: { id: row.data.customerId as CustomerId, name: row.data.name as CustomerName | null, phone: row.data.phone as PhoneNumber | null, document,
      favoritePaymentMethodId: row.data.favoritePaymentMethodId as FavoritePaymentMethodId | null } });
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_order_customer", orderId: id, err: cause }, "unable_to_find_order_customer");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find order customer" });
  }
}

const checkoutPaymentRowSchema = z.object({ favoritePaymentMethodId: z.uuid().nullable(), earlierCheckout: z.boolean() });

/**
 * What a private design's payment step needs about the order's customer: their «Pago favorito» and whether they confirmed another checkout before this order.
 * `null` when the order does not exist; no customer reads as no favorite and no earlier checkout.
 */
export async function findCheckoutPaymentChoice(id: OrderId, companyId: CompanyId): Promise<Result<Readonly<{ favoritePaymentMethodId: string | null; earlierCheckout: boolean }> | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT c."favoritePaymentMethodId",
        EXISTS (SELECT 1 FROM "Order" earlier WHERE earlier."companyId" = o."companyId" AND earlier."customerId" = o."customerId" AND earlier.id <> o.id
          AND earlier."checkoutConfirmedAt" IS NOT NULL AND (o."checkoutConfirmedAt" IS NULL OR earlier."checkoutConfirmedAt" < o."checkoutConfirmedAt")) AS "earlierCheckout"
      FROM "Order" o LEFT JOIN "Customer" c ON c."companyId" = o."companyId" AND c.id = o."customerId"
      WHERE o."companyId" = ${companyId}::uuid AND o.id = ${id}::uuid`;
    if (rows.length === 0) return ok(null);
    const row = checkoutPaymentRowSchema.safeParse(rows[0]);
    return row.success ? ok(row.data) : err({ code: "INVALID_STORED_DATA" as const, message: "Invalid stored customer" });
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_checkout_payment_choice", orderId: id, err: cause }, "unable_to_find_checkout_payment_choice");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find checkout payment choice" });
  }
}

type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type FindProductIds = (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>>;

/**
 * The state of the chat's order under lock: the open order with the product of every item, or why there is none.
 * `findProductIds` is the products capability that names the product of each item's variant.
 */
export function findChatOrderTargetForUpdate(chatId: ChatId, closing: OrderClosing, findProductIds: FindProductIds) {
  return readChatOrderTarget(chatId, closing, findProductIds, true);
}

/** The same target without locks: what the reader sees. The transaction reads it again under lock. */
export function findChatOrderTarget(chatId: ChatId, closing: OrderClosing, findProductIds: FindProductIds) {
  return readChatOrderTarget(chatId, closing, findProductIds, false);
}

async function readChatOrderTarget(chatId: ChatId, closing: OrderClosing, findProductIds: FindProductIds, lock: boolean) {
  const companyId = getCompanyId();
  const candidate = await findOpenChatOrderCandidate(chatId, closing);
  if (!candidate.success) return candidate;
  if (candidate.data) {
    const found = lock ? await findOrderForUpdate(candidate.data, companyId as CompanyId) : await findOrderAggregate(candidate.data, companyId as CompanyId, "apply_chat_message");
    if (!found.success) return found.error.code === "PERSISTENCE_UNAVAILABLE" ? err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: found.error.message })
      : err<InvalidStoredData>({ code: "INVALID_STORED_DATA", message: "Invalid stored chat order" });
    if (found.data && isOpenForMessageItems(found.data, chatId, closing)) {
      const productIds = await findProductIds(found.data.items.map((item) => item.variantId));
      if (!productIds.success) return productIds;
      if (found.data.items.some((item) => !productIds.data.has(item.variantId))) return err<InvalidStoredData>({ code: "INVALID_STORED_DATA", message: "Order item without product" });
      return ok<ChatOrderTarget>({ kind: "open", order: found.data, productIds: productIds.data });
    }
  }
  return findLatestChatOrderState(chatId, companyId as CompanyId);
}

/** At most this many orders come back from `findChatOrdersOpenedSince`: the earliest ones, which are the ones a pending joins. */
const maxOrdersOpenedSince = 20;

/**
 * The aggregates of the chat's orders that may have opened for messages after `since`: created after it, or with a payment voided after it.
 * The earliest `maxOrdersOpenedSince` by that time come back, ordered by it, because a pending joins the earliest interval that starts after its last change.
 */
export async function findChatOrdersOpenedSince(chatId: ChatId, since: Date) {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT o.id FROM "Order" o
      CROSS JOIN LATERAL (SELECT LEAST(
        CASE WHEN o."createdAt" > ${since} THEN o."createdAt" END,
        (SELECT min((p.data->>'voidedAt')::timestamptz) FROM "Payment" p
          WHERE p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'voided' AND (p.data->>'voidedAt')::timestamptz > ${since})
      ) AS "openedAt") opened
      WHERE o."companyId" = ${companyId}::uuid AND o."chatId" = ${chatId}::uuid AND opened."openedAt" IS NOT NULL
      ORDER BY opened."openedAt", o.id LIMIT ${maxOrdersOpenedSince + 1}`;
    if (rows.length > maxOrdersOpenedSince) log.warn({ event: "chat_orders_opened_since_capped", companyId, chatId, count: rows.length - 1 }, "chat_orders_opened_since_capped");
    const ids = rows.slice(0, maxOrdersOpenedSince).map(({ id }) => id as OrderId);
    if (!ids.length) return ok<readonly OrderAggregate[]>([]);
    const found = await prisma.order.findMany({ where: { companyId, id: { in: ids } }, include: aggregateInclude });
    const byId = new Map(found.map((row) => [row.id, row]));
    return ok<readonly OrderAggregate[]>(ids.flatMap((id) => { const row = byId.get(id); return row ? [mapAggregate(row, "apply_chat_message")] : []; }));
  } catch (cause) {
    if (cause instanceof InvalidStoredOrderError) return err<InvalidStoredData>({ code: "INVALID_STORED_DATA", message: "Invalid stored chat order" });
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_chat_orders_opened_since", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_chat_orders_opened_since");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find chat orders opened since" });
  }
}

async function findLatestChatOrderState(chatId: ChatId, companyId: CompanyId) {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; number: bigint; cancelled: boolean }>>`SELECT id, number, cancelled FROM "Order"
      WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid ORDER BY "createdAt" DESC, number DESC LIMIT 1`;
    const [latest] = rows;
    if (!latest) return ok<ChatOrderTarget>({ kind: "none" });
    if (latest.cancelled) return ok<ChatOrderTarget>({ kind: "cancelled" });
    const number = parseOrderNumber(Number(latest.number));
    if (!number.success) return err<InvalidStoredData>({ code: "INVALID_STORED_DATA", message: "Invalid stored order number" });
    return ok<ChatOrderTarget>({ kind: "closed", orderId: latest.id as OrderId, number: number.data });
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_latest_chat_order", err: cause }, "unable_to_find_latest_chat_order");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find chat order" });
  }
}

/** `linkChangeNotice`: the message's notice closes the «Pedido #N cambió» cycle (it arms the next one only after a newer link action). */
export async function recordProcessedMessage(orderId: OrderId, messageId: ChatMessageId, linkChangeNotice = false) {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.orderMessage.create({ data: { companyId, orderId, messageId, createdAt: new Date(), linkChangeNotice } });
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002")
      return err({ code: "MESSAGE_ALREADY_PROCESSED" as const, message: "Message already processed" });
    log.error({ event: "unable_to_record_processed_message", orderId, err: cause }, "unable_to_record_processed_message");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to record processed message" });
  }
}

/** Closes the «Pedido #N cambió» cycle from a message already recorded, once its notice is decided. */
export async function markLinkChangeNotice(orderId: OrderId, messageId: ChatMessageId) {
  const companyId = getCompanyId();
  try {
    await prisma.orderMessage.updateMany({ where: { companyId, orderId, messageId }, data: { linkChangeNotice: true } });
    return ok<null>(null);
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_mark_link_change_notice", orderId, err: cause }, "unable_to_mark_link_change_notice");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to mark the link change notice" });
  }
}

/** The sequential numbers of the orders that exist, in one query; an order that was deleted is absent. */
export async function findOrderNumbers(ids: readonly OrderId[]) {
  if (ids.length === 0) return ok<ReadonlyMap<OrderId, number>>(new Map());
  try {
    const rows = await prisma.order.findMany({ where: { id: { in: [...ids] } }, select: { id: true, number: true } });
    return ok<ReadonlyMap<OrderId, number>>(new Map(rows.map((row) => [row.id as OrderId, Number(row.number)])));
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_order_numbers", err: cause }, "unable_to_read_order_numbers");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read order numbers" });
  }
}


/**
 * The warehouse of each branch of the company, resolved once per statement: the view is the only SQL that knows the feature.
 * Prefixes a statement, which left-joins `place` to reach the warehouse of an order not yet deducted: a plain join lets the planner drive from
 * `branchId` over every order of the branch instead of from the partial index of the undeducted ones.
 */
const branchWarehouses = (companyId: CompanyId) => Prisma.sql`WITH place AS MATERIALIZED (
  SELECT "branchId", "warehouseId" FROM "BranchStockWarehouse" WHERE "companyId" = ${companyId}::uuid)`;

/**
 * The due-and-fit rule in SQL, for an order aliased `o`, as two branches: an undeducted order that is paid enough, against the warehouse of its branch
 * (first line repeats the `Order_undeducted_pending_idx` predicate with the same literals), or a deducted order with pending lines, against the warehouse
 * it was deducted from (probed through the `(companyId, orderId, variantId)` unique index). Both require every pending unit to fit; the three stock queries
 * and the definer function share it.
 */
const undeductedDueAndFit = Prisma.sql`NOT o."stockDeducted" AND NOT o.cancelled AND o."deliveryStatus" = 'pending'
  AND (
    (SELECT coalesce(sum(p.amount), 0) FROM "Payment" p
       WHERE p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'confirmed') >= o.total
    OR EXISTS (SELECT 1 FROM "Payment" p WHERE p."companyId" = o."companyId" AND p."orderId" = o.id
       AND p.status = 'confirmed' AND p."deductStockIfPartial")
  )
  AND NOT EXISTS (SELECT 1 FROM "OrderItem" i LEFT JOIN "WarehouseStock" s
         ON s."companyId" = i."companyId" AND s."variantId" = i."variantId" AND s."warehouseId" = place."warehouseId"
       WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND coalesce(s.quantity, 0) < i.quantity)`;
const pendingDueAndFit = Prisma.sql`o."stockDeducted" AND NOT o.cancelled AND o."deliveryStatus" = 'pending'
  AND EXISTS (SELECT 1 FROM "OrderItem" u WHERE u."companyId" = o."companyId" AND u."orderId" = o.id AND u."stockDeductedQuantity" < u.quantity)
  AND NOT EXISTS (SELECT 1 FROM "OrderItem" i LEFT JOIN "WarehouseStock" s
         ON s."companyId" = i."companyId" AND s."variantId" = i."variantId" AND s."warehouseId" = o."stockWarehouseId"
       WHERE i."companyId" = o."companyId" AND i."orderId" = o.id AND i."stockDeductedQuantity" < i.quantity
         AND coalesce(s.quantity, 0) < i.quantity - i."stockDeductedQuantity")`;
/**
 * Oldest first; the branches are unioned instead of OR-ed so the first keeps its partial index. `filter` is a condition on `o`;
 * `warehouseId` keeps only the orders that take their stock from it, before the limit.
 */
const dueAndFitIds = (companyId: CompanyId, filter: Prisma.Sql, limit: number, warehouseId?: WarehouseId) => Prisma.sql`${branchWarehouses(companyId)} SELECT id FROM (
  SELECT o.id, o."createdAt" FROM "Order" o LEFT JOIN place ON place."branchId" = o."branchId"
    WHERE o."companyId" = ${companyId}::uuid AND ${filter} ${warehouseId ? Prisma.sql`AND coalesce(place."warehouseId" = ${warehouseId}::uuid, false)` : Prisma.empty} AND ${undeductedDueAndFit}
  UNION ALL
  SELECT o.id, o."createdAt" FROM "Order" o
    WHERE o."companyId" = ${companyId}::uuid AND ${filter} ${warehouseId ? Prisma.sql`AND o."stockWarehouseId" = ${warehouseId}::uuid` : Prisma.empty} AND ${pendingDueAndFit}
) due ORDER BY "createdAt", id LIMIT ${limit}`;

const stockOrderRow = z.object({
  id: z.uuid(), warehouseId: z.uuid(), createdAt: z.date(), cancelled: z.boolean(), stockDeducted: z.boolean(), deliveryStatus: z.enum(["pending", "shipped", "delivered"]),
  total: z.string().regex(/^\d+(\.\d+)?$/), currency: z.string(),
  items: z.array(z.object({ variantId: z.uuid(), quantity: z.number().int().positive().safe(), deducted: z.number().int().nonnegative().safe() })).min(1),
  payments: z.array(z.object({ amount: z.number().positive().finite(), currency: z.string(), deductStockIfPartial: z.boolean() })),
});

/** One statement for any number of orders: core fields, items and confirmed payments aggregated per order. A row that does not validate comes back as `ok: false`, after the query, so it never aborts the transaction. */
export async function loadStockOrders(ids: readonly OrderId[], companyId: CompanyId): Promise<Result<readonly StockOrderRow[], TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT o.id, o."createdAt", o.cancelled, o."stockDeducted", o."deliveryStatus", o.total::text AS total, o.currency,
      CASE WHEN o."stockDeducted" THEN o."stockWarehouseId" ELSE v."warehouseId" END AS "warehouseId",
      (SELECT coalesce(json_agg(json_build_object('variantId', i."variantId", 'quantity', i.quantity, 'deducted', i."stockDeductedQuantity") ORDER BY i.id), '[]'::json)
         FROM "OrderItem" i WHERE i."companyId" = o."companyId" AND i."orderId" = o.id) AS items,
      (SELECT coalesce(json_agg(json_build_object('amount', p.amount, 'currency', p.currency, 'deductStockIfPartial', p."deductStockIfPartial") ORDER BY p.id), '[]'::json)
         FROM "Payment" p WHERE p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'confirmed') AS payments
      FROM "Order" o JOIN "BranchStockWarehouse" v ON v."companyId" = o."companyId" AND v."branchId" = o."branchId"
      WHERE o."companyId" = ${companyId}::uuid AND o.id = ANY(${[...ids]}::uuid[])`;
    return ok(rows.map((raw): StockOrderRow => {
      const id = (raw as { id: string }).id as OrderId;
      const parsed = stockOrderRow.safeParse(raw);
      const [first, ...rest] = parsed.success ? parsed.data.items : [];
      if (!parsed.success || !first || !isCurrency(parsed.data.currency) || parsed.data.payments.some((payment) => payment.currency !== parsed.data.currency)) return { ok: false, id };
      const currency = parsed.data.currency;
      const line = (item: typeof first) => ({ variantId: item.variantId as VariantId, quantity: item.quantity as PositiveInteger, deducted: item.deducted as NonNegativeInteger });
      return { ok: true, order: { id, warehouseId: parsed.data.warehouseId as WarehouseId, createdAt: parsed.data.createdAt, cancelled: parsed.data.cancelled, stockDeducted: parsed.data.stockDeducted,
        deliveryStatus: parsed.data.deliveryStatus, total: { amount: Number(parsed.data.total), currency }, items: [line(first), ...rest.map(line)],
        confirmedPayments: parsed.data.payments.map((payment) => ({ amount: { amount: payment.amount, currency }, deductStockIfPartial: payment.deductStockIfPartial })) } };
    }));
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to load orders for stock deduction")); }
}

/** Locks the orders not held elsewhere in one statement, oldest first. FOR NO KEY UPDATE: foreign-key inserts on the order are not blocked, mutual exclusion with FOR UPDATE holds. */
export async function lockOrdersSkipLocked(ids: readonly OrderId[], companyId: CompanyId): Promise<Result<readonly OrderId[], TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE "companyId" = ${companyId}::uuid AND id = ANY(${[...ids]}::uuid[])
      ORDER BY "createdAt", id FOR NO KEY UPDATE SKIP LOCKED`;
    return ok(rows.map((row) => row.id as OrderId));
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to lock orders")); }
}

/**
 * One statement; returns how many orders it marked. Every item of those orders ends at its full quantity. A deduction time already stored (the first deduction) is never moved.
 * Like `saveStockDeduction`, an order already deducted with no pending line is not marked again, so a repeated mark answers 0.
 */
export async function saveStockDeductions(ids: readonly OrderId[], companyId: CompanyId, stockDeductedAt: Date, warehouseId: WarehouseId): Promise<Result<number, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(companyId);
  try {
    return ok(await prisma.$executeRaw`WITH marked AS (UPDATE "Order" SET "stockDeducted" = true, "stockDeductedAt" = COALESCE("stockDeductedAt", ${stockDeductedAt}::timestamptz),
        "stockWarehouseId" = CASE WHEN "stockDeducted" THEN "stockWarehouseId" ELSE ${warehouseId}::uuid END
      WHERE "companyId" = ${companyId}::uuid AND id = ANY(${[...ids]}::uuid[])
        AND (NOT "stockDeducted" OR EXISTS (SELECT 1 FROM "OrderItem" u WHERE u."companyId" = "Order"."companyId" AND u."orderId" = "Order".id AND u."stockDeductedQuantity" < u.quantity))
      RETURNING id),
      settled AS (UPDATE "OrderItem" i SET "stockDeductedQuantity" = i.quantity FROM marked WHERE i."companyId" = ${companyId}::uuid AND i."orderId" = marked.id AND i."stockDeductedQuantity" <> i.quantity RETURNING i.id)
      SELECT 1 FROM marked`);
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to save stock deductions")); }
}

/** One statement: stores the deducted figure of each listed line (by variant) of the locked order. */
export async function saveLineDeductions(orderId: OrderId, companyId: CompanyId, deducted: ReadonlyMap<VariantId, NonNegativeInteger>): Promise<Result<number, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(companyId);
  try {
    const values = Prisma.join([...deducted].map(([variantId, quantity]) => Prisma.sql`(${variantId}::uuid, ${BigInt(quantity)}::bigint)`));
    return ok(await prisma.$executeRaw`UPDATE "OrderItem" i SET "stockDeductedQuantity" = v.deducted FROM (VALUES ${values}) AS v(variant, deducted)
      WHERE i."companyId" = ${companyId}::uuid AND i."orderId" = ${orderId}::uuid AND i."variantId" = v.variant`);
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to save line deductions")); }
}

/** Orders of one warehouse with an item on one of these variants that are due and now fit there, oldest first. Walks the partial index. */
export async function listWaitingOrderIds(companyId: CompanyId, warehouseId: WarehouseId, variantIds: readonly VariantId[], limit: number): Promise<Result<readonly OrderId[], TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(dueAndFitIds(companyId,
      Prisma.sql`EXISTS (SELECT 1 FROM "OrderItem" w WHERE w."companyId" = o."companyId" AND w."orderId" = o.id AND w."variantId" = ANY(${[...variantIds]}::uuid[]))`, limit, warehouseId));
    return ok(rows.map((row) => row.id as OrderId));
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to list waiting orders")); }
}

export async function listOverdueOrderIds(companyId: CompanyId, limit: number, exclude: readonly OrderId[]) {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(dueAndFitIds(companyId, Prisma.sql`o.id <> ALL(${[...exclude]}::uuid[])`, limit));
    return ok<readonly OrderId[]>(rows.map((row) => row.id as OrderId));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_list_overdue_stock_deductions", stage: "list_overdue_orders", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_list_overdue_stock_deductions");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to list overdue stock deductions" });
  }
}

/** Definer function: returns only company ids, so each deduction still runs under RLS. */
export async function listCompaniesWithOverdueStockDeductions() {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.list_companies_with_overdue_stock_deductions() AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "stock_deduction_recovery_failed", stage: "list_companies", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "stock_deduction_recovery_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to list companies with overdue stock deductions" });
  }
}

const reportMatchRow = z.strictObject({ paymentId: z.uuid(), orderId: z.uuid(), createdAt: z.date(), total: z.string().regex(/^\d+(?:\.\d{1,2})?$/), currency: z.string(),
  buyerName: z.string().nullable(), noticed: z.boolean(), waitingForDetails: z.boolean() });
const reportLookupRow = reportMatchRow.extend({ status: z.string(), cancelled: z.boolean(), hasConfirmed: z.boolean() });
type MatchReadFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

function toNamedReport(row: z.infer<typeof reportMatchRow>): NamedReport | null {
  if (!isCurrency(row.currency)) return null;
  return { orderId: row.orderId as OrderId, paymentId: row.paymentId as PaymentId, orderCreatedAt: row.createdAt, total: { amount: Number(row.total), currency: row.currency },
    buyerName: row.buyerName, noticed: row.noticed, waitingForDetails: row.waitingForDetails };
}

/** A report taken in a chat whose order lacks the delivery or the buyer name (the same rule as `reportForMatch`). */
const waitingForDetails = Prisma.sql`(p.data ? 'capture' AND (o.delivery IS NULL OR btrim(coalesce(b.name, '')) = ''))`;

function matchReadFailure(cause: unknown, event: string): Result<never, MatchReadFailure> {
  if (!knownFailure(cause)) throw cause;
  log.error({ event, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read payment reports" });
}

const invalidMatchRow = (event: string): Result<never, MatchReadFailure> => {
  log.error({ event, errorCode: "INVALID_STORED_DATA" }, event);
  return err({ code: "INVALID_STORED_DATA" as const, message: "Invalid stored payment report" });
};

/**
 * Pending reports of the company on orders that can still be paid, in this currency and created before `before`: not cancelled, no confirmed payment (a voided one does not count).
 * Each comes with the order's buyer name and whether it carries the amount mismatch notice. It starts from the few `reported` payments (`Payment_companyId_reported_idx`)
 * and reads no locks; the confirmation re-checks under the order lock.
 */
export async function findEligibleReportsBefore(before: Date, currency: Currency): Promise<Result<readonly NamedReport[], MatchReadFailure>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT p.id AS "paymentId", p."orderId", o."createdAt", o.total::text AS total, o.currency, b.name AS "buyerName",
        (p.data ? 'amountMismatch') AS noticed, ${waitingForDetails} AS "waitingForDetails"
      FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" AND o."companyId" = p."companyId"
      LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"
      WHERE p."companyId" = ${getCompanyId()}::uuid AND p.status = 'reported' AND o.cancelled = false AND ${visibleOrder}
        AND o."createdAt" < (${before.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND o.currency = ${currency}
        AND NOT EXISTS (SELECT 1 FROM "Payment" c WHERE c."companyId" = p."companyId" AND c."orderId" = o.id AND c.status = 'confirmed')
      ORDER BY p.id`);
    const reports: NamedReport[] = [];
    for (const row of rows) {
      const parsed = reportMatchRow.safeParse(row);
      const report = parsed.success ? toNamedReport(parsed.data) : null;
      if (report) { reports.push(report); continue; }
      // One bad row must not stop matching for the whole company: it is left out and logged with ids only.
      const ids = (row ?? {}) as { paymentId?: unknown; orderId?: unknown };
      log.error({ event: "wallet_match_report_invalid", companyId: getCompanyId(), orderId: ids.orderId, paymentId: ids.paymentId, errorCode: "INVALID_STORED_DATA" }, "wallet_match_report_invalid");
    }
    return ok(reports);
  } catch (cause) { return matchReadFailure(cause, "unable_to_find_eligible_reports"); }
}

/** One report with its buyer name and notice flag, and whether it can still be confirmed; `null` when the order or the payment is not the company's. */
export async function findReportForMatch(orderId: OrderId, paymentId: PaymentId): Promise<Result<NamedReportForMatch | null, MatchReadFailure>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT p.id AS "paymentId", p."orderId", o."createdAt", o.total::text AS total, o.currency, p.status, o.cancelled, b.name AS "buyerName", (p.data ? 'amountMismatch') AS noticed, ${waitingForDetails} AS "waitingForDetails",
        EXISTS (SELECT 1 FROM "Payment" c WHERE c."companyId" = p."companyId" AND c."orderId" = o.id AND c.status = 'confirmed') AS "hasConfirmed"
      FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" AND o."companyId" = p."companyId"
      LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"
      WHERE p."companyId" = ${getCompanyId()}::uuid AND p.id = ${paymentId}::uuid AND o.id = ${orderId}::uuid AND ${visibleOrder}`);
    if (!rows.length) return ok(null);
    const parsed = reportLookupRow.safeParse(rows[0]);
    const report = parsed.success ? toNamedReport(parsed.data) : null;
    if (!parsed.success || !report) return invalidMatchRow("wallet_match_report_invalid");
    return ok({ report, eligible: parsed.data.status === "reported" && !parsed.data.cancelled && !parsed.data.hasConfirmed });
  } catch (cause) { return matchReadFailure(cause, "unable_to_find_report_for_match"); }
}

const shiftSaleRowSchema = z.object({ orderId: z.uuid(), sellerId: z.string().min(1), paymentMethodId: z.uuid().nullable(), paymentMethodName: z.string().nullable(),
  method: z.enum(["digital_wallet", "bank_transfer", "cash", "card"]), currency: z.enum(currencies), cents: centsText });

/**
 * The confirmed payments of a shift's orders, one row per order, method and copied name, in one statement so its caller sees a single snapshot.
 * `confirmedAt` is inside `data`; the ISO text of every payment sorts as time.
 */
export async function readShiftSales(shiftId: RegisterShiftId, companyId: CompanyId): Promise<Result<readonly ShiftSale[], ShiftSalesFailure>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT o.id AS "orderId", o."sellerId", p."paymentMethodId", p."paymentMethodName", p.method, p.currency,
        round(sum(p.amount) * 100)::bigint::text AS cents
      FROM "Order" o JOIN "Payment" p ON p."companyId" = o."companyId" AND p."orderId" = o.id AND p.status = 'confirmed'
      WHERE o."companyId" = ${companyId}::uuid AND o."registerShiftId" = ${shiftId}::uuid
      GROUP BY o.id, o."sellerId", p."paymentMethodId", p."paymentMethodName", p.method, p.currency
      ORDER BY min(p.data->>'confirmedAt'), o.id`;
    const parsed = z.array(shiftSaleRowSchema).safeParse(rows);
    if (!parsed.success) {
      log.error({ event: "invalid_stored_payment", companyId, shiftId, operation: "read_shift_sales", errorCode: "INVALID_STORED_DATA" }, "invalid_stored_payment");
      return err({ code: "INVALID_STORED_DATA" as const, message: "Invalid stored payment" });
    }
    return ok(parsed.data.map((row) => ({ orderId: row.orderId as OrderId, sellerId: row.sellerId as UserId,
      method: { id: row.paymentMethodId as PaymentMethodId | null, name: row.paymentMethodName, kind: row.method }, amount: moneyOfCents(row.cents, row.currency) })));
  } catch (cause) {
    if (!knownFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_shift_sales", companyId, shiftId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_shift_sales");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read the shift's sales" });
  }
}

/** When the first message that built the order was sent; null when no message did. */
export async function findOrderFirstMessageAt(orderId: OrderId) {
  try {
    const row = await prisma.orderMessage.findFirst({ where: { companyId: getCompanyId(), orderId }, orderBy: { message: { sentAt: "asc" } },
      select: { message: { select: { sentAt: true, receivedAt: true } } } });
    return ok(row ? row.message.sentAt ?? row.message.receivedAt : null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_order_first_message", companyId: getCompanyId(), orderId, err: cause }, "unable_to_find_order_first_message");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to find the messages of the order" });
  }
}
