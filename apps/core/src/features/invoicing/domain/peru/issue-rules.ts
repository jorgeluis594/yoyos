import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";

export type IssueRefusal = Readonly<{ code: "RECEIPT_ALREADY_LIVE" | "NOTHING_TO_INVOICE"; message: string }>;

const refuse = (code: IssueRefusal["code"], message: string): Result<null, IssueRefusal> => err({ code, message });

/** Only a live or in-doubt receipt and an order with nothing to invoice block: payments, delivery and cancellation are the business's decision. */
export function canIssue(order: OrderForReceipt): Result<null, IssueRefusal> {
  if (order.receiptLock !== null) return refuse("RECEIPT_ALREADY_LIVE", "The order already has a live receipt");
  if (order.total.amount <= 0) return refuse("NOTHING_TO_INVOICE", "The order total is S/ 0.00");
  return ok(null);
}
