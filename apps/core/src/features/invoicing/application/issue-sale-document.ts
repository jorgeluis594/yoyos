import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument, TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { canIssue, type IssueRefusal } from "@core/src/features/invoicing/domain/issue-rules";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { BuyerError, InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { startTaxSubmission, type QueuedTaxSubmission, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { type TaxDocumentKind, type TaxSnapshot, type SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import { issuingProfile, requireConnected } from "@core/src/features/invoicing/application/voucher-check";
import { previewOf, type SaleDocumentPreview } from "@core/src/features/invoicing/application/sale-document-rules";
import type { SaleDocumentStoreOps, TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type IssueSaleDocumentInput = Readonly<{ saleDocumentId: SaleDocumentId; orderId: OrderId; kind: TaxDocumentKind; buyer: unknown; expectedDigest: string }>;

export type IssueSaleDocumentError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | IssueRefusal | BuildLinesError | BuyerError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "PROFILE_INCOMPLETE" | "DOCUMENT_ID_CONFLICT" | "TOKEN_REFUSED"; message: string }>
  | Readonly<{ code: "ORDER_CHANGED"; message: string; preview: SaleDocumentPreview }>;

export type IssueSaleDocumentDeps = Pick<SaleDocumentStoreOps, "findTaxSubmission" | "findOrderTaxDocumentId" | "takeNextNumber" | "insertQueuedTaxSubmission"> & Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** The one issue transaction (lock 2000 ms, statement 3000 ms). A persistence failure is PERSISTENCE_UNAVAILABLE. */
  transaction: <T>(companyId: string, work: () => Promise<Result<T, IssueSaleDocumentError>>) => Promise<Result<T, IssueSaleDocumentError>>;
  findOrderForSaleDocument: (orderId: OrderId) => Promise<Result<OrderForSaleDocument | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE inside a transaction
  setTaxSubmissionLock: (orderId: OrderId, lock: TaxSubmissionLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  /** Publishes `tax_submission_queued` after the commit. A failure never changes the answer: the row is due and the scheduled job sends it. */
  publishTaxSubmissionQueued: (payload: Readonly<{ companyId: string; saleDocumentId: SaleDocumentId }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
  sha256Hex: (text: string) => string;
  log: InvoicingLog;
  clock: () => Date;
}>;

/** What the transaction decided: a document stored now, or the id of a document an earlier request with the same submission id already stored. */
export type Recorded = Readonly<{ kind: "created"; submission: QueuedTaxSubmission; document: TaxSnapshot }> | Readonly<{ kind: "replay" }> | Readonly<{ kind: "stopped" }>;

export type RecordSaleDocumentDeps = Pick<IssueSaleDocumentDeps, "findOrderForSaleDocument" | "findOrderTaxDocumentId" | "takeNextNumber" | "insertQueuedTaxSubmission" | "setTaxSubmissionLock" | "sha256Hex" | "clock">;
export type RecordSaleDocumentInput = Omit<IssueSaleDocumentInput, "expectedDigest"> & Readonly<{
  /** The digest of what the person previewed; null when nobody did. */
  expectedDigest: string | null;
  /** Asked just before the number is taken; `false` saves nothing and answers `stopped`. */
  beforeNumber?: () => Promise<Result<boolean, IssueSaleDocumentError>>;
}>;

/**
 * Issuing is one short transaction: under the order row lock it checks the rules, takes the number and stores the document `queued`, which is the outbox of the
 * background send. It never waits for the provider.
 */
export async function issueSaleDocument(input: IssueSaleDocumentInput, access: SellerAccess, deps: IssueSaleDocumentDeps): Promise<Result<TaxSubmissionWithDocument, IssueSaleDocumentError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const started = deps.clock();
  // Without I/O: the shape of the buyer. The rule that requires the buyer above a total needs the order's total and is applied under the order lock.
  const shape = rules.parseTaxBuyer(input.kind, { amount: 0, currency: rules.currency }, input.buyer);
  if (!shape.success) return shape;
  const profile = await issuingProfile(access.companyId, rules, deps.findFiscalProfile);
  if (!profile.success) return profile;
  const replay = await findReplay(input, deps);
  if (!replay.success || replay.data) return replay.success ? ok(replay.data as TaxSubmissionWithDocument) : replay;

  // A profile saved before the business is set up at the provider (or whose new series is not created there yet) cannot issue: nothing is numbered.
  // After the replay lookup, so a retried submission id still returns the document already stored.
  const connected = requireConnected(profile.data);
  if (!connected.success) {
    deps.log.info({ event: "tax_submission_not_connected", companyId: access.companyId, orderId: input.orderId, kind: input.kind }, "tax_submission_not_connected");
    return connected;
  }

  const recorded = await deps.transaction(access.companyId, () => recordSaleDocument(input, access, profile.data, rules, deps));
  if (!recorded.success) return recorded;
  if (recorded.data.kind === "replay") {
    // The first request with this submission id committed while this one waited for the order row: its document is the answer.
    const stored = await deps.findTaxSubmission(input.saleDocumentId);
    if (!stored.success) return stored;
    return stored.data ? ok(stored.data) : err({ code: "PERSISTENCE_UNAVAILABLE", message: "The submission is no longer stored" });
  }
  // Only a caller that passes `beforeNumber` can be stopped.
  if (recorded.data.kind === "stopped") return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The issue was stopped" });
  const { submission, document } = recorded.data;
  deps.log.info({ event: "sale_document_issued", companyId: access.companyId, orderId: input.orderId, saleDocumentId: input.saleDocumentId, kind: input.kind,
    series: submission.document.series, number: submission.document.number, durationMs: deps.clock().getTime() - started.getTime() }, "sale_document_issued");
  const published = await deps.publishTaxSubmissionQueued({ companyId: access.companyId, saleDocumentId: input.saleDocumentId });
  if (!published.success) {
    deps.log.warn({ event: "tax_submission_delivery_not_published", companyId: access.companyId, saleDocumentId: input.saleDocumentId, errorCode: published.error.code }, "tax_submission_delivery_not_published");
  }
  return ok({ submission, document });
}

/** A submission stored with this id is the answer to a retry, whatever its status; one that belongs to another order is a conflict. */
async function findReplay(input: IssueSaleDocumentInput, deps: IssueSaleDocumentDeps): Promise<Result<TaxSubmissionWithDocument | null, IssueSaleDocumentError>> {
  const found = await deps.findTaxSubmission(input.saleDocumentId);
  if (!found.success) return found;
  if (!found.data) return ok(null);
  return found.data.submission.document.orderId === input.orderId ? ok(found.data) : err({ code: "DOCUMENT_ID_CONFLICT", message: "The submission id belongs to another order" });
}

/** The work of the issue transaction: under the order row lock, applies the rules, takes the number, stores the queued document and freezes the order. */
export async function recordSaleDocument(input: RecordSaleDocumentInput, access: Pick<SellerAccess, "companyId">, profile: FiscalProfileView, rules: InvoicingCountryRules, deps: RecordSaleDocumentDeps): Promise<Result<Recorded, IssueSaleDocumentError>> {
  const found = await deps.findOrderForSaleDocument(input.orderId);
  if (!found.success) return found;
  const order = found.data;
  if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const existing = await deps.findOrderTaxDocumentId(input.orderId);
  if (!existing.success) return existing;
  // The same submission id is a retry that raced its first request: nothing is written, the caller re-reads the stored document.
  if (existing.data === input.saleDocumentId) return ok({ kind: "replay" });
  const allowed = canIssue(order, existing.data);
  if (!allowed.success) return allowed;
  const now = deps.clock();
  const previewed = previewOf(order, input.kind, profile.series[input.kind].series, now, rules, deps.sha256Hex);
  if (!previewed.success) return previewed;
  if (input.expectedDigest !== null && previewed.data.digest !== input.expectedDigest) return err({ code: "ORDER_CHANGED", message: "The order changed after the preview", preview: previewed.data });
  const buyer = rules.parseTaxBuyer(input.kind, order.total, input.buyer);
  if (!buyer.success) return buyer;
  if (input.beforeNumber) {
    const proceed = await input.beforeNumber();
    if (!proceed.success) return proceed;
    if (!proceed.data) return ok({ kind: "stopped" });
  }
  const taken = await deps.takeNextNumber(input.kind);
  if (!taken.success) return taken;
  const { lines, totals } = previewed.data;
  const document: TaxSnapshot = {
    kind: input.kind, series: taken.data.series, number: taken.data.number, issuedOn: previewed.data.issueDate,
    issuer: { taxId: profile.issuer.taxId as TaxSnapshot["issuer"]["taxId"], legalName: profile.issuer.legalName, tradeName: profile.issuer.tradeName, address: profile.issuer.address,
      establishmentCode: profile.issuer.establishmentCode },
    buyer: buyer.data, lines, totals, currency: rules.currency, payment: "cash",
  };
  const started = startTaxSubmission({ companyId: access.companyId as TaxSubmission["companyId"], document: { id: input.saleDocumentId, orderId: input.orderId, kind: input.kind,
    series: taken.data.series, number: taken.data.number, totals } }, now);
  if (started.submission.status !== "queued") return err({ code: "PERSISTENCE_UNAVAILABLE", message: "A new submission must start queued" });
  const inserted = await deps.insertQueuedTaxSubmission(started.submission, document);
  if (!inserted.success) return inserted;
  const locked = await deps.setTaxSubmissionLock(input.orderId, { saleDocumentId: input.saleDocumentId, ...started.lock! });
  if (!locked.success) return locked;
  return ok({ kind: "created", submission: started.submission, document });
}
