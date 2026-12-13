import type { ActionFunctionArgs } from "react-router";
import { isOrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import { receipts } from "@core/src/features/invoicing/receipt-composition";
import { receiptErrorStatus, toReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import { receiptCheckSchema } from "@core/src/features/invoicing/presentation/schemas";
import { noStore, sellerOf } from "@core/app/routes/invoicing-seller";

export { middleware } from "@core/app/private-access";
export const headers = () => noStore;

/** A refusal as JSON with its HTTP status (section 8). */
function refusal(error: Readonly<{ code: string; message: string }>): Response {
  return Response.json({ error: { code: error.code, message: error.message } }, { status: receiptErrorStatus[error.code] ?? 500, headers: noStore });
}

/** Comprobar ahora: looks the receipt up in the provider now, through the same claim as the scheduled job, and answers the order's card as stored. */
export async function action({ context, params, request }: ActionFunctionArgs) {
  if (!params.orderId || !isOrderId(params.orderId)) return refusal({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const parsed = receiptCheckSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refusal({ code: "INVALID_REQUEST", message: "Invalid request" });
  const access = sellerOf(context);
  const checked = await receipts.checkReceipt(access, { orderId: params.orderId, receiptId: parsed.data.receiptId as ReceiptId }, request.signal);
  if (!checked.success) return refusal(checked.error);
  // The card is read back from the stored row: a concurrent write or the XML step may have moved it after the check decided.
  const card = await receipts.readReceiptCard(access, params.orderId);
  if (!card.success) return refusal(card.error);
  return Response.json(toReceiptCardJson(card.data), { headers: noStore });
}
