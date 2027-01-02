import { orderAggregateSchema } from "@shared/contracts/orders";

/**
 * The order as the apps installed before `x-order-fulfillment-authors` parse it. The top-level keys are written one by one on purpose: one
 * added to the contract later is not picked, and this strict object refuses an answer that carries it. Nested schemas follow the current contract.
 */
export const mainOrderSchema = orderAggregateSchema.pick({ checkoutEnabledAt: true, checkoutConfirmedAt: true, number: true, id: true, companyId: true,
  sellerId: true, buyer: true, buyerContact: true, source: true, createdAt: true, scheduledDispatchDate: true, shippedAt: true, deliveredAt: true,
  completedAt: true, cancelledAt: true, stockDeductedAt: true, status: true, paymentStatus: true, paidAmount: true, balanceDue: true,
  overpaidAmount: true, cancelled: true, delivery: true, deliveryStatus: true, stockDeducted: true, stockDue: true, inStore: true, place: true,
  items: true, payments: true, itemsTotal: true, deliveryCost: true, deliveryCharge: true, extraFeeCharge: true, total: true,
  taxSubmissionLock: true, billing: true, revisions: true, deliveryTransitDays: true, discounts: true, checkoutLink: true });

const authorKeys = ["deliveredBy", "shippedByVoucher"] as const;

/** Throws unless `order` is what the client asked for: both keys with the header, the shape installed apps parse without it. */
export function parseAsClient(order: unknown, readsAuthors: boolean): void {
  if (!readsAuthors) { mainOrderSchema.parse(order); return; }
  const missing = authorKeys.filter((key) => !Object.hasOwn(order as object, key));
  if (missing.length > 0) throw new Error(`Order without ${missing.join(", ")}`);
  orderAggregateSchema.parse(order);
}
