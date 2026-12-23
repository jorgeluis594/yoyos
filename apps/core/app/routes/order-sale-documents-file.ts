import type { LoaderFunctionArgs } from "react-router";
import { isOrderId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { saleDocumentErrorStatus } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { noStore, sellerOf } from "@core/app/routes/invoicing-seller";
import { requirePagePermission } from "@core/app/page-access";

export { middleware } from "@core/app/private-access";
export const headers = () => noStore;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Descargar PDF and Descargar XML. The links of the provider never reach the browser: the XML comes from Yoyos's copy and the PDF is streamed through here. */
export async function loader({ context, params }: LoaderFunctionArgs) {
  requirePagePermission(context, "sale_documents.issue");
  const { orderId, documentId: saleDocumentId, file } = params;
  if (!orderId || !isOrderId(orderId) || !saleDocumentId || !uuid.test(saleDocumentId) || (file !== "pdf" && file !== "xml")) throw new Response("Not found", { status: 404, headers: noStore });
  const downloaded = await saleDocuments.downloadSaleDocumentFile(sellerOf(context), { orderId, saleDocumentId: saleDocumentId as SaleDocumentId, file });
  if (!downloaded.success) {
    const status = saleDocumentErrorStatus[downloaded.error.code] ?? 500;
    throw new Response(downloaded.error.code === "FILE_UNAVAILABLE" || downloaded.error.code === "PDF_RENDER_FAILED" ? "The file is not available" : "Not found", { status, headers: noStore });
  }
  const { filename } = downloaded.data;
  const disposition = { "Content-Disposition": `attachment; filename="${filename}"`, ...noStore };
  return downloaded.data.kind === "xml"
    ? new Response(downloaded.data.body, { headers: { "Content-Type": "application/xml; charset=utf-8", ...disposition } })
    : new Response(downloaded.data.body instanceof Uint8Array ? new Uint8Array(downloaded.data.body) : downloaded.data.body, { headers: { "Content-Type": downloaded.data.contentType, ...disposition } });
}
