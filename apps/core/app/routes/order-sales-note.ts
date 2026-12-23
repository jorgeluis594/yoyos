import type { ActionFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { isOrderId } from "@core/src/features/orders/domain/order";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { saleDocumentErrorStatus, toSalesNotePreviewJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { salesNoteActionSchema, salesNoteIssuedSchema } from "@core/src/features/invoicing/presentation/schemas";
import { noStore, sellerOf } from "@core/app/routes/invoicing-seller";
import { requireActionPermission } from "@core/app/page-access";

export { middleware } from "@core/app/private-access";
export const headers = () => noStore;

type Refusal = Readonly<{ code: string; message: string; preview?: Parameters<typeof toSalesNotePreviewJson>[0] }>;

/** A refusal as JSON with its HTTP status. `ORDER_CHANGED` carries the fresh preview. */
function refusal(error: Refusal): Response {
  const status = saleDocumentErrorStatus[error.code] ?? 500;
  return Response.json({ error: { code: error.code, message: error.message, ...error.preview ? { preview: toSalesNotePreviewJson(error.preview) } : {} } }, { status, headers: noStore });
}

/** `preview` shows the nota de venta Yoyos would issue; `issue` stores it (a replay answers the stored one) and answers its row. The PDF comes from the download route. */
export async function action({ context, params, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "sale_documents.issue");
  if (!params.orderId || !isOrderId(params.orderId)) return refusal({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const parsed = salesNoteActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refusal({ code: "INVALID_REQUEST", message: "Invalid request" });
  const access = sellerOf(context);
  if (parsed.data.intent === "preview") {
    const preview = await saleDocuments.previewSalesNote(access, { orderId: params.orderId });
    return preview.success ? Response.json(toSalesNotePreviewJson(preview.data), { headers: noStore }) : refusal(preview.error);
  }
  const { documentId, customerName, expectedDigest } = parsed.data;
  const issued = await saleDocuments.issueSalesNote(access, { documentId: documentId as never, orderId: params.orderId, customerName, companyName: context.get(privateUserContext).company.name, expectedDigest });
  if (!issued.success) return refusal(issued.error);
  const { id, series, number } = issued.data;
  return Response.json(salesNoteIssuedSchema.parse({ salesNote: { id, series, number } }), { headers: noStore });
}
