import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { isOrderId } from "@core/src/features/orders/domain/order";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { cardRowOf, saleDocumentErrorStatus, toPreviewJson, toSaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { saleDocumentActionSchema } from "@core/src/features/invoicing/presentation/schemas";
import { noStore, sellerOf } from "@core/app/routes/invoicing-seller";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";

export { middleware } from "@core/app/private-access";
export const headers = () => noStore;

type Refusal = Readonly<{ code: string; message: string; issues?: unknown; preview?: Parameters<typeof toPreviewJson>[0] }>;

/** A refusal as JSON with its HTTP status (section 8). `ORDER_CHANGED` carries the fresh preview and `INVALID_BUYER` its field issues. */
function refusal(error: Refusal): Response {
  const status = saleDocumentErrorStatus[error.code] ?? 500;
  return Response.json({ error: { code: error.code, message: error.message, ...error.issues === undefined ? {} : { issues: error.issues },
    ...error.preview ? { preview: toPreviewJson(error.preview) } : {} } }, { status, headers: noStore });
}

const notFound = () => refusal({ code: "ORDER_NOT_FOUND", message: "Order not found" });

/** The card of the order's tax document: the cheap refresh of an existing document, or the order's blocking reason. */
export async function loader({ context, params }: LoaderFunctionArgs) {
  requirePagePermission(context, "sale_documents.issue");
  if (!params.orderId || !isOrderId(params.orderId)) return notFound();
  const card = await saleDocuments.readSaleDocumentCard(sellerOf(context), params.orderId);
  if (!card.success) return refusal(card.error);
  return Response.json(toSaleDocumentCardJson(card.data), { headers: noStore });
}

/** `preview` shows the document; `issue` stores it queued, without waiting for the provider, and answers the document's card (a replay answers the stored one). */
export async function action({ context, params, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "sale_documents.issue");
  if (!params.orderId || !isOrderId(params.orderId)) return notFound();
  const parsed = saleDocumentActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refusal({ code: "INVALID_REQUEST", message: "Invalid request" });
  const access = sellerOf(context);
  if (parsed.data.intent === "preview") {
    const preview = await saleDocuments.previewSaleDocument(access, { orderId: params.orderId, kind: parsed.data.kind });
    if (!preview.success) return refusal(preview.error);
    return Response.json(toPreviewJson(preview.data), { headers: noStore });
  }
  const { saleDocumentId, kind, buyer, expectedDigest } = parsed.data;
  const issued = await saleDocuments.issueSaleDocument(access, { saleDocumentId: saleDocumentId as never, orderId: params.orderId, kind, buyer, expectedDigest });
  if (!issued.success) return refusal(issued.error);
  // The order's nota de venta shows after the new document: the card is read again, and a failed read still answers the document just stored.
  const read = await saleDocuments.readSaleDocumentCard(access, params.orderId);
  const salesNote = read.success && read.data.kind === "tax_document" ? read.data.salesNote : null;
  return Response.json(toSaleDocumentCardJson({ kind: "tax_document", taxDocument: cardRowOf(issued.data), overdue: false, salesNote }), { headers: noStore });
}
