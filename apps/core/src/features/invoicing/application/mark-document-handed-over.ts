import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentRequest } from "@core/src/features/orders/domain/document-request";
import type { DocumentShare } from "@core/src/features/invoicing/domain/document-share";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

type Failure = PersistenceUnavailable | InvalidStoredData;
export type SharedDocumentNotFound = Readonly<{ code: "SHARED_DOCUMENT_NOT_FOUND"; message: string }>;

export type MarkDocumentHandedOverDeps = Readonly<{
  findDocumentRequest: (orderId: OrderId) => Promise<Result<DocumentRequest | null, Failure>>;
  findDocumentShare: (saleDocumentId: SaleDocumentId) => Promise<Result<DocumentShare | null, Failure>>;
  markDocumentShareHandedOver: (saleDocumentId: SaleDocumentId, at: Date) => Promise<Result<null, PersistenceUnavailable>>;
  clock: () => Date;
}>;

/** A seller opened the buyer's chat with the link: the send line goes away for everyone. Repeating it changes nothing. */
export async function markDocumentHandedOver(input: Readonly<{ orderId: OrderId }>, deps: MarkDocumentHandedOverDeps): Promise<Result<null, Failure | SharedDocumentNotFound>> {
  const notFound = () => err({ code: "SHARED_DOCUMENT_NOT_FOUND" as const, message: "The order has no document link" });
  const request = await deps.findDocumentRequest(input.orderId);
  if (!request.success) return request;
  if (request.data?.state !== "issued") return notFound();
  const saleDocumentId = request.data.id as SaleDocumentId;
  const share = await deps.findDocumentShare(saleDocumentId);
  if (!share.success) return share;
  return share.data ? deps.markDocumentShareHandedOver(saleDocumentId, deps.clock()) : notFound();
}
