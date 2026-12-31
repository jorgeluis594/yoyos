import { acceptsOnlyAdditions } from "@core/src/features/orders/domain/message-order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** The latest instant of each kind the store keeps about an order; null when it never happened. */
export type ChangeNoticeFacts = Readonly<{
  /** The last link a person took, and the last one of anyone, Yoyos included. */
  personLinkAt: Date | null;
  linkAt: Date | null;
  reviewedAt: Date | null;
  /** The last message whose notice told the order changed. */
  noticedAt: Date | null;
}>;

/** The instants of a payment that start counting again: its report and its confirmation, whatever became of it. */
function paymentTimes(payment: OrderAggregate["payments"][number]): readonly Date[] {
  switch (payment.status) {
    case "reported": return [payment.data.reportedAt];
    case "rejected": return [payment.data.report.reportedAt];
    case "confirmed": case "voided":
      return [payment.data.confirmedAt, ...(payment.data.evidence.kind === "buyer_report" ? [payment.data.evidence.report.reportedAt] : [])];
  }
}

/**
 * Whether the next change of the order is told. Until the order is committed it takes a link; after it, a confirmation or a payment also starts
 * the count, and a link Yoyos sent does not, or every answered addition would notify again.
 */
export function isChangeNoticeArmed(order: OrderAggregate, facts: ChangeNoticeFacts): boolean {
  const starts = acceptsOnlyAdditions(order)
    ? [facts.personLinkAt, facts.reviewedAt, order.checkoutConfirmedAt, ...order.payments.flatMap(paymentTimes)]
    : [facts.linkAt];
  return starts.some((at) => at !== null && (facts.noticedAt === null || at.getTime() > facts.noticedAt.getTime()));
}
