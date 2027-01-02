import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { findOrderAggregate } from "@core/src/features/orders/infrastructure/order-repository";

// Apart from `composition`, which `invoicing` does not need for these.
export { chatSendUrl } from "@core/src/features/orders/presentation/chat-send-link";

/** Where the link of an order's document goes: the number of its chat or, without one, the buyer's. Null when the company has no such order. Needs the company context. */
export async function findDocumentRecipient(orderId: OrderId):
Promise<Result<Readonly<{ orderNumber: number; phone: string | null }> | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>> {
  const found = await findOrderAggregate(orderId, getCompanyId() as CompanyId, "find_order_for_sale_document");
  if (!found.success) return err({ code: found.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE", message: found.error.message });
  return ok(found.data && { orderNumber: found.data.number, phone: found.data.buyerContact?.phone ?? found.data.buyer?.phone ?? null });
}
