import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptKind, QueuedReceipt, Receipt, ReceiptDocument, ReceiptId, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

/** A receipt with the document it was issued with. Checks and the card never load the document. */
export type ReceiptWithDocument = Readonly<{ receipt: Receipt; document: ReceiptDocument }>;
export type ReceiptCode = Readonly<{ code: "ORDER_HAS_RECEIPT" | "RECEIPT_ID_CONFLICT"; message: string }>;
/** Writes the mutable columns of `receipt`, only while the stored status is one of `expected` (and, when `sentAt` is given, while `lastSentAt` still equals it: the write of one send); it also clears the claim. */
export type ReceiptChange = Readonly<{ receipt: Receipt; expected: readonly Receipt["status"][]; sentAt?: Date | null }>;

export type ReceiptStoreOps = Readonly<{
  findReceipt: (receiptId: ReceiptId) => Promise<Result<ReceiptWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  takeNextNumber: (receiptKind: ReceiptKind) => Promise<Result<Readonly<{ series: Series; number: ReceiptNumber }>, PersistenceUnavailable>>;
  /** Requires the issue transaction. `pdfSource` is `own`; a violation of the id, or of the one-document-per-order indexes, is a `ReceiptCode`. */
  insertQueuedReceipt: (receipt: QueuedReceipt, document: ReceiptDocument) => Promise<Result<null, PersistenceUnavailable | ReceiptCode>>;
  /** The id of any receipt of the order, whatever its status; `null` when it has none. One indexed row, `LIMIT 1`. */
  findOrderReceiptId: (orderId: OrderId) => Promise<Result<ReceiptId | null, PersistenceUnavailable>>;
  /** True when the write applied; false when the receipt was no longer in an expected status (someone else resolved it). */
  saveReceiptOutcome: (change: ReceiptChange) => Promise<Result<boolean, PersistenceUnavailable>>;
}>;
