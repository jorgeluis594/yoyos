import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt, ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { canIssue, type IssueRefusal } from "@core/src/features/invoicing/domain/issue-rules";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/receipt-lines";
import type { BuyerError, InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import { startReceipt, type ReceiptKind, type QueuedReceipt, type Receipt, type ReceiptDocument, type ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import { previewOf, type ReceiptPreview } from "@core/src/features/invoicing/application/receipt-rules";
import type { ReceiptStoreOps, ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type IssueReceiptInput = Readonly<{ receiptId: ReceiptId; orderId: OrderId; receiptKind: ReceiptKind; buyer: unknown; expectedDigest: string }>;

export type IssueReceiptError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | IssueRefusal | BuildLinesError | BuyerError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "PROFILE_INCOMPLETE" | "RECEIPT_ID_CONFLICT" | "TOKEN_REFUSED"; message: string }>
  | Readonly<{ code: "ORDER_CHANGED"; message: string; preview: ReceiptPreview }>;

export type IssueReceiptDeps = Pick<ReceiptStoreOps, "findReceipt" | "findOrderReceiptId" | "takeNextNumber" | "insertQueuedReceipt"> & Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** The one issue transaction (lock 2000 ms, statement 3000 ms). A persistence failure is PERSISTENCE_UNAVAILABLE. */
  transaction: <T>(companyId: string, work: () => Promise<Result<T, IssueReceiptError>>) => Promise<Result<T, IssueReceiptError>>;
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE inside a transaction
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  /** Publishes `electronic_receipt_created` after the commit. A failure never changes the answer: the row is due and the scheduled job sends it. */
  publishReceiptCreated: (payload: Readonly<{ companyId: string; receiptId: ReceiptId }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
  sha256Hex: (text: string) => string;
  log: InvoicingLog;
  clock: () => Date;
}>;

/** What the transaction decided: a document stored now, or the id of a document an earlier request with the same receipt id already stored. */
type Recorded = Readonly<{ kind: "created"; receipt: QueuedReceipt; document: ReceiptDocument }> | Readonly<{ kind: "replay" }>;

/**
 * Issuing is one short transaction: under the order row lock it checks the rules, takes the number and stores the document `queued`, which is the outbox of the
 * background send. It never waits for the provider.
 */
export async function issueReceipt(input: IssueReceiptInput, access: SellerAccess, deps: IssueReceiptDeps): Promise<Result<ReceiptWithDocument, IssueReceiptError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const started = deps.clock();
  // Without I/O: the shape of the buyer. The rule that requires the buyer above a total needs the order's total and is applied under the order lock.
  const shape = rules.parseReceiptBuyer(input.receiptKind, { amount: 0, currency: rules.currency }, input.buyer);
  if (!shape.success) return shape;
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  if (!profile.data) return err({ code: "PROFILE_INCOMPLETE", message: "The fiscal profile is not configured" });
  const replay = await findReplay(input, deps);
  if (!replay.success || replay.data) return replay.success ? ok(replay.data as ReceiptWithDocument) : replay;

  // A profile saved before the business is set up at the provider (or whose new series is not created there yet) cannot issue: nothing is numbered.
  // After the replay lookup, so a retried receipt id still returns the document already stored.
  if (!profile.data.connected) {
    deps.log.info({ event: "electronic_receipt_not_connected", companyId: access.companyId, orderId: input.orderId, receiptKind: input.receiptKind }, "electronic_receipt_not_connected");
    return err({ code: "TOKEN_REFUSED", message: "The business is not set up at the invoicing provider" });
  }

  const recorded = await deps.transaction(access.companyId, () => record(input, access, profile.data as FiscalProfileView, rules, deps));
  if (!recorded.success) return recorded;
  if (recorded.data.kind === "replay") {
    // The first request with this receipt id committed while this one waited for the order row: its document is the answer.
    const stored = await deps.findReceipt(input.receiptId);
    if (!stored.success) return stored;
    return stored.data ? ok(stored.data) : err({ code: "PERSISTENCE_UNAVAILABLE", message: "The receipt is no longer stored" });
  }
  const { receipt, document } = recorded.data;
  deps.log.info({ event: "electronic_receipt_created", companyId: access.companyId, orderId: input.orderId, receiptId: input.receiptId, receiptKind: input.receiptKind,
    series: receipt.series, number: receipt.number, durationMs: deps.clock().getTime() - started.getTime() }, "electronic_receipt_created");
  const published = await deps.publishReceiptCreated({ companyId: access.companyId, receiptId: input.receiptId });
  if (!published.success) {
    deps.log.warn({ event: "electronic_receipt_delivery_not_published", companyId: access.companyId, receiptId: input.receiptId, errorCode: published.error.code }, "electronic_receipt_delivery_not_published");
  }
  return ok({ receipt, document });
}

/** A receipt stored with this id is the answer to a retry, whatever its status; one that belongs to another order is a conflict. */
async function findReplay(input: IssueReceiptInput, deps: IssueReceiptDeps): Promise<Result<ReceiptWithDocument | null, IssueReceiptError>> {
  const found = await deps.findReceipt(input.receiptId);
  if (!found.success) return found;
  if (!found.data) return ok(null);
  return found.data.receipt.orderId === input.orderId ? ok(found.data) : err({ code: "RECEIPT_ID_CONFLICT", message: "The receipt id belongs to another order" });
}

/** The transaction: under the order row lock, applies the rules, takes the number, stores the queued document and freezes the order. */
async function record(input: IssueReceiptInput, access: SellerAccess, profile: FiscalProfileView, rules: InvoicingCountryRules, deps: IssueReceiptDeps): Promise<Result<Recorded, IssueReceiptError>> {
  const found = await deps.findOrderForReceipt(input.orderId);
  if (!found.success) return found;
  const order = found.data;
  if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const existing = await deps.findOrderReceiptId(input.orderId);
  if (!existing.success) return existing;
  // The same receipt id is a retry that raced its first request: nothing is written, the caller re-reads the stored document.
  if (existing.data === input.receiptId) return ok({ kind: "replay" });
  const allowed = canIssue(order, existing.data);
  if (!allowed.success) return allowed;
  const now = deps.clock();
  const previewed = previewOf(order, input.receiptKind, profile.series[input.receiptKind].series, now, rules, deps.sha256Hex);
  if (!previewed.success) return previewed;
  if (previewed.data.digest !== input.expectedDigest) return err({ code: "ORDER_CHANGED", message: "The order changed after the preview", preview: previewed.data });
  const buyer = rules.parseReceiptBuyer(input.receiptKind, order.total, input.buyer);
  if (!buyer.success) return buyer;
  const taken = await deps.takeNextNumber(input.receiptKind);
  if (!taken.success) return taken;
  const { lines, totals } = previewed.data;
  const document: ReceiptDocument = {
    receiptKind: input.receiptKind, series: taken.data.series, number: taken.data.number, issuedOn: previewed.data.issueDate,
    issuer: { taxId: profile.issuer.taxId as ReceiptDocument["issuer"]["taxId"], legalName: profile.issuer.legalName, tradeName: profile.issuer.tradeName, address: profile.issuer.address,
      establishmentCode: profile.issuer.establishmentCode },
    buyer: buyer.data, lines, totals, currency: rules.currency, payment: "cash",
  };
  const started = startReceipt({ id: input.receiptId, companyId: access.companyId as Receipt["companyId"], orderId: input.orderId, receiptKind: input.receiptKind,
    series: taken.data.series, number: taken.data.number, totals }, now);
  if (started.receipt.status !== "queued") return err({ code: "PERSISTENCE_UNAVAILABLE", message: "A new receipt must start queued" });
  const inserted = await deps.insertQueuedReceipt(started.receipt, document);
  if (!inserted.success) return inserted;
  const locked = await deps.setReceiptLock(input.orderId, { receiptId: input.receiptId, ...started.lock! });
  if (!locked.success) return locked;
  return ok({ kind: "created", receipt: started.receipt, document });
}
