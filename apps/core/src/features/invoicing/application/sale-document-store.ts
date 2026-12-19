import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { QueuedTaxSubmission, TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { TaxDocumentKind, TaxSnapshot, SaleDocumentId, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

/** A submission with the document it was issued with. Checks and the card never load the document. */
export type TaxSubmissionWithDocument = Readonly<{ submission: TaxSubmission; document: TaxSnapshot }>;
export type SaleDocumentCode = Readonly<{ code: "ORDER_HAS_TAX_DOCUMENT" | "DOCUMENT_ID_CONFLICT"; message: string }>;
/** Writes the mutable columns of `submission`, only while the stored status is one of `expected` (and, when `sentAt` is given, while `lastSentAt` still equals it: the write of one send); it also clears the claim. */
export type TaxSubmissionChange = Readonly<{ submission: TaxSubmission; expected: readonly TaxSubmission["status"][]; sentAt?: Date | null }>;

export type SaleDocumentStoreOps = Readonly<{
  findTaxSubmission: (saleDocumentId: SaleDocumentId) => Promise<Result<TaxSubmissionWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  takeNextNumber: (kind: TaxDocumentKind) => Promise<Result<Readonly<{ series: Series; number: DocumentNumber }>, PersistenceUnavailable>>;
  /** Requires the issue transaction. `pdfSource` is `own`; a violation of the id, or of the one-document-per-order indexes, is a `SaleDocumentCode`. */
  insertQueuedTaxSubmission: (submission: QueuedTaxSubmission, document: TaxSnapshot) => Promise<Result<null, PersistenceUnavailable | SaleDocumentCode>>;
  /** The id of any submission of the order, whatever its status; `null` when it has none. One indexed row, `LIMIT 1`. */
  findOrderTaxDocumentId: (orderId: OrderId) => Promise<Result<SaleDocumentId | null, PersistenceUnavailable>>;
  /** True when the write applied; false when the submission was no longer in an expected status (someone else resolved it). */
  saveTaxSubmissionOutcome: (change: TaxSubmissionChange) => Promise<Result<boolean, PersistenceUnavailable>>;
}>;
