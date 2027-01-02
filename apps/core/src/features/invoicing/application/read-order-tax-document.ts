import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentRequest } from "@core/src/features/orders/domain/document-request";
import { sendLineOf, type DocumentShare, type SendLine } from "@core/src/features/invoicing/domain/document-share";
import type { SaleDocumentId, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import type { NotIssuedReason } from "@core/src/features/orders/domain/team-notice";
import type { TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, PersistenceUnavailable, SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type OrderTaxDocument = Readonly<{
  /** The document Yoyos issued by itself for the order. */
  document: Readonly<{ kind: TaxDocumentKind; number: string; status: "queued" | "unconfirmed" | "issued" | "rejected"; voided: boolean }> | null;
  /** Null for a rejected or voided document: there is nothing to send. */
  send: Readonly<{ line: SendLine | null; at: Date | null; sendUrl: string | null }> | null;
  notIssued: Readonly<{ kind: TaxDocumentKind; reason: NotIssuedReason }> | null;
  preparing: boolean;
}>;

/** What the link to the buyer is written from. `phone` is the number of the order's chat or, without one, the buyer's. */
export type DocumentRecipient = Readonly<{ orderNumber: number; phone: string | null }>;

type Failure = PersistenceUnavailable | InvalidStoredData;
export type OrderNotFound = Readonly<{ code: "ORDER_NOT_FOUND"; message: string }>;

export type ReadOrderTaxDocumentDeps = Readonly<{
  /** Whether the company's country issues documents at all. */
  countryOf: (country: string) => unknown;
  /** Null when the company has no such order. */
  findDocumentRecipient: (orderId: OrderId) => Promise<Result<DocumentRecipient | null, Failure>>;
  findDocumentRequest: (orderId: OrderId) => Promise<Result<DocumentRequest | null, Failure>>;
  findOrderTaxDocumentId: (orderId: OrderId) => Promise<Result<SaleDocumentId | null, Failure>>;
  findTaxSubmission: (saleDocumentId: SaleDocumentId) => Promise<Result<TaxSubmissionWithDocument | null, Failure>>;
  findDocumentShare: (saleDocumentId: SaleDocumentId) => Promise<Result<DocumentShare | null, Failure>>;
  /** The address that opens the buyer's chat with the message and the link written. */
  sendUrlOf: (input: Readonly<{ phone: string; kind: TaxDocumentKind; number: string; orderNumber: number; shareId: string }>) => string;
}>;

const nothing: OrderTaxDocument = { document: null, send: null, notIssued: null, preparing: false };

/** The document of an order as its screens show it: only what Yoyos did by itself. Documents issued by hand are not part of it. */
export async function readOrderTaxDocument(input: Readonly<{ orderId: OrderId }>, access: SellerAccess, deps: ReadOrderTaxDocumentDeps):
Promise<Result<OrderTaxDocument, Failure | OrderNotFound>> {
  if (!deps.countryOf(access.country)) return ok(nothing);
  const recipient = await deps.findDocumentRecipient(input.orderId);
  if (!recipient.success) return recipient;
  if (!recipient.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const request = await deps.findDocumentRequest(input.orderId);
  if (!request.success) return request;
  switch (request.data?.state) {
    case "due": return ok({ ...nothing, preparing: true });
    case "not_issued": return notIssuedOf(request.data, deps);
    case "issued": return issuedOf(request.data.id as SaleDocumentId, recipient.data, deps);
    default: return ok(nothing);
  }
}

/** The line stays until the order has a document, whoever issues it. */
async function notIssuedOf(request: DocumentRequest, deps: ReadOrderTaxDocumentDeps): Promise<Result<OrderTaxDocument, Failure>> {
  const documentId = await deps.findOrderTaxDocumentId(request.orderId);
  if (!documentId.success) return documentId;
  if (documentId.data || !request.reason || !request.kind) return ok(nothing);
  return ok({ ...nothing, notIssued: { kind: request.kind, reason: request.reason } });
}

async function issuedOf(saleDocumentId: SaleDocumentId, recipient: DocumentRecipient, deps: ReadOrderTaxDocumentDeps): Promise<Result<OrderTaxDocument, Failure>> {
  const found = await deps.findTaxSubmission(saleDocumentId);
  if (!found.success) return found;
  const share = await deps.findDocumentShare(saleDocumentId);
  if (!share.success) return share;
  if (!found.data || !share.data) return ok(nothing);
  const { submission } = found.data;
  const { kind, series, number } = submission.document;
  const voided = submission.status === "issued" && submission.taxAuthority?.kind === "voided";
  const document = { kind, number: `${series}-${number}`, status: submission.status, voided };
  if (submission.status === "rejected" || voided) return ok({ ...nothing, document });
  const sendUrl = recipient.phone ? deps.sendUrlOf({ phone: recipient.phone, kind, number: document.number, orderNumber: recipient.orderNumber, shareId: share.data.id }) : null;
  return ok({ ...nothing, document, send: { line: sendLineOf(share.data, recipient.phone), at: null, sendUrl } });
}
