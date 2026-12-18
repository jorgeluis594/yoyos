import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";

export type IssueRefusal = Readonly<{ code: "ORDER_HAS_RECEIPT" | "ORDER_CANCELLED" | "NOTHING_TO_INVOICE"; message: string }>;

const refuse = (code: IssueRefusal["code"], message: string): Result<null, IssueRefusal> => err({ code, message });

/**
 * An order has at most one document: a receipt in any status, a rejected one included, blocks a new issue. Then a cancelled order, then an order with nothing to invoice.
 * Payments and delivery are the business's decision.
 */
export function canIssue(order: OrderForReceipt, existingReceipt: ReceiptId | null): Result<null, IssueRefusal> {
  if (existingReceipt !== null) return refuse("ORDER_HAS_RECEIPT", "The order already has a receipt");
  if (order.cancelled) return refuse("ORDER_CANCELLED", "The order is cancelled");
  if (order.total.amount <= 0) return refuse("NOTHING_TO_INVOICE", "The order total is zero");
  return ok(null);
}
