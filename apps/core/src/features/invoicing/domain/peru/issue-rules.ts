import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";

export type IssueRefusal = Readonly<{ code: "ORDER_CANCELLED" | "RECEIPT_ALREADY_LIVE" | "ORDER_NOT_PAID" | "DELIVERY_UNDEFINED" | "NOTHING_TO_INVOICE"; message: string }>;

const refuse = (code: IssueRefusal["code"], message: string): Result<null, IssueRefusal> => err({ code, message });

/** Reads `paymentStatus`, never the payments. Precedence: cancelled, live receipt, not paid, delivery undefined, nothing to invoice. */
export function canIssue(order: OrderForReceipt): Result<null, IssueRefusal> {
  if (order.cancelled) return refuse("ORDER_CANCELLED", "The order is cancelled");
  if (order.receiptLock !== null) return refuse("RECEIPT_ALREADY_LIVE", "The order already has a live receipt");
  if (order.paymentStatus !== "paid") return refuse("ORDER_NOT_PAID", "Confirmed payments do not cover the order total");
  if (order.delivery === null) return refuse("DELIVERY_UNDEFINED", "The order has no delivery yet");
  if (order.total.amount <= 0) return refuse("NOTHING_TO_INVOICE", "The order total is S/ 0.00");
  return ok(null);
}
