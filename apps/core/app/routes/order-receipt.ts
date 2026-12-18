import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { isOrderId } from "@core/src/features/orders/domain/order";
import { receipts } from "@core/src/features/invoicing/receipt-composition";
import { cardRowOf, receiptErrorStatus, toPreviewJson, toReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import { receiptActionSchema } from "@core/src/features/invoicing/presentation/schemas";
import { noStore, sellerOf } from "@core/app/routes/invoicing-seller";

export { middleware } from "@core/app/private-access";
export const headers = () => noStore;

type Refusal = Readonly<{ code: string; message: string; issues?: unknown; preview?: Parameters<typeof toPreviewJson>[0] }>;

/** A refusal as JSON with its HTTP status (section 8). `ORDER_CHANGED` carries the fresh preview and `INVALID_BUYER` its field issues. */
function refusal(error: Refusal): Response {
  const status = receiptErrorStatus[error.code] ?? 500;
  return Response.json({ error: { code: error.code, message: error.message, ...error.issues === undefined ? {} : { issues: error.issues },
    ...error.preview ? { preview: toPreviewJson(error.preview) } : {} } }, { status, headers: noStore });
}

const notFound = () => refusal({ code: "ORDER_NOT_FOUND", message: "Order not found" });

/** The card of the order's receipt: the cheap refresh of an existing document, or the order's blocking reason. */
export async function loader({ context, params }: LoaderFunctionArgs) {
  if (!params.orderId || !isOrderId(params.orderId)) return notFound();
  const card = await receipts.readReceiptCard(sellerOf(context), params.orderId);
  if (!card.success) return refusal(card.error);
  return Response.json(toReceiptCardJson(card.data), { headers: noStore });
}

/** `preview` shows the document; `issue` stores it queued, without waiting for the provider, and answers the document's card (a replay answers the stored one). */
export async function action({ context, params, request }: ActionFunctionArgs) {
  if (!params.orderId || !isOrderId(params.orderId)) return notFound();
  const parsed = receiptActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refusal({ code: "INVALID_REQUEST", message: "Invalid request" });
  const access = sellerOf(context);
  if (parsed.data.intent === "preview") {
    const preview = await receipts.previewReceipt(access, { orderId: params.orderId, receiptKind: parsed.data.receiptKind });
    if (!preview.success) return refusal(preview.error);
    return Response.json(toPreviewJson(preview.data), { headers: noStore });
  }
  const { receiptId, receiptKind, buyer, expectedDigest } = parsed.data;
  const issued = await receipts.issueReceipt(access, { receiptId: receiptId as never, orderId: params.orderId, receiptKind, buyer, expectedDigest });
  if (!issued.success) return refusal(issued.error);
  return Response.json(toReceiptCardJson({ kind: "receipt", receipt: cardRowOf(issued.data), overdue: false }), { headers: noStore });
}
