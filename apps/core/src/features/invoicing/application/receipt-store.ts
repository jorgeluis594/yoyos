import type { Result } from "@shared/result";
import type { DocumentType, PendingReceipt, Receipt, ReceiptDocument, ReceiptId, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

/** A receipt with the document it was issued with. Checks and the card never load the document. */
export type ReceiptWithDocument = Readonly<{ receipt: Receipt; document: ReceiptDocument }>;
export type ReceiptCode = Readonly<{ code: "RECEIPT_ALREADY_LIVE" | "RECEIPT_ID_CONFLICT"; message: string }>;
/** Writes the mutable columns of `receipt`, only while the stored status is one of `expected`; it also clears the claim. */
export type ReceiptChange = Readonly<{ receipt: Receipt; expected: readonly Receipt["status"][] }>;

export type ReceiptStoreOps = Readonly<{
  findReceipt: (receiptId: ReceiptId) => Promise<Result<ReceiptWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  takeNextNumber: (documentType: DocumentType) => Promise<Result<Readonly<{ series: Series; number: ReceiptNumber }>, PersistenceUnavailable>>;
  /** True when the number went back (it was still the last one taken). */
  returnNumber: (documentType: DocumentType, series: Series, number: ReceiptNumber) => Promise<Result<boolean, PersistenceUnavailable>>;
  insertPendingReceipt: (receipt: PendingReceipt, document: ReceiptDocument) => Promise<Result<null, PersistenceUnavailable | ReceiptCode>>;
  /** True when the write applied; false when the receipt was no longer in an expected status (someone else resolved it). */
  saveReceiptOutcome: (change: ReceiptChange) => Promise<Result<boolean, PersistenceUnavailable>>;
  /** Deletes a pending or unconfirmed attempt. */
  deleteReceipt: (receiptId: ReceiptId) => Promise<Result<null, PersistenceUnavailable>>;
}>;
