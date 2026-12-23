import type { ActionFunctionArgs } from "react-router";
import { isOrderId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { saleDocumentErrorStatus, toSaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { saleDocumentCheckSchema } from "@core/src/features/invoicing/presentation/schemas";
import { noStore, sellerOf } from "@core/app/routes/invoicing-seller";
import { requireActionPermission } from "@core/app/page-access";

export { middleware } from "@core/app/private-access";
export const headers = () => noStore;

/** A refusal as JSON with its HTTP status (section 8). */
function refusal(error: Readonly<{ code: string; message: string }>): Response {
  return Response.json({ error: { code: error.code, message: error.message } }, { status: saleDocumentErrorStatus[error.code] ?? 500, headers: noStore });
}

/** Comprobar ahora: looks the tax document up in the provider now, through the same claim as the scheduled job, and answers the order's card as stored. */
export async function action({ context, params, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "sale_documents.issue");
  if (!params.orderId || !isOrderId(params.orderId)) return refusal({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const parsed = saleDocumentCheckSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refusal({ code: "INVALID_REQUEST", message: "Invalid request" });
  const access = sellerOf(context);
  const checked = await saleDocuments.checkTaxSubmission(access, { orderId: params.orderId, saleDocumentId: parsed.data.saleDocumentId as SaleDocumentId }, request.signal);
  if (!checked.success) return refusal(checked.error);
  // The card is read back from the stored row: a concurrent write or the XML step may have moved it after the check decided.
  const card = await saleDocuments.readSaleDocumentCard(access, params.orderId);
  if (!card.success) return refusal(card.error);
  return Response.json(toSaleDocumentCardJson(card.data), { headers: noStore });
}
