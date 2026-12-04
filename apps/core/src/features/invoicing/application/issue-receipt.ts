import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt, ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { canIssue, type IssueRefusal } from "@core/src/features/invoicing/domain/issue-rules";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/receipt-lines";
import type { BuyerError, InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import {
  issue, markUnconfirmed, reject, startReceipt, type Cadence, type ReceiptKind, type IssuedReceipt, type Receipt, type ReceiptDocument, type ReceiptId,
} from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import { previewOf, type ReceiptPreview } from "@core/src/features/invoicing/application/receipt-rules";
import type { ReceiptStoreOps, ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-receipt-xml";

export type IssueReceiptInput = Readonly<{ receiptId: ReceiptId; orderId: OrderId; receiptKind: ReceiptKind; buyer: unknown; expectedDigest: string }>;

export type IssueReceiptError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | IssueRefusal | BuildLinesError | BuyerError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "PROFILE_INCOMPLETE" | "RECEIPT_ALREADY_LIVE" | "RECEIPT_ID_CONFLICT" | "TOKEN_REFUSED" | "PROVIDER_UNREACHABLE"; message: string }>
  | Readonly<{ code: "ORDER_CHANGED"; message: string; preview: ReceiptPreview }>;

export type IssueTransaction = <T>(companyId: string, work: () => Promise<Result<T, IssueReceiptError>>, stage: "issue" | "outcome") => Promise<Result<T, IssueReceiptError>>;

export type IssueReceiptDeps = ReceiptStoreOps & Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** Tx1 (`issue`: lock 2000 ms, statement 3000 ms) and Tx2 (`outcome`: the same plus a 4000 ms transaction timer). A persistence failure is PERSISTENCE_UNAVAILABLE. */
  transaction: IssueTransaction;
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE inside a transaction
  lockOrderReceiptLock: (orderId: OrderId, options: Readonly<{ skipLocked: false }>) => Promise<Result<ReceiptLock | null, PersistenceUnavailable | InvalidStoredData>>;
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  /** Never throws: every answer, including a deadline, is an outcome. */
  sendReceipt: ReceiptProvider["send"];
  /** Fetches, checks, reconciles and stores the XML (5.10). */
  storeReceiptXml: (receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>;
  /** A signal that aborts after `ms`; tests pass their own to read the deadline. */
  signalAfter: (ms: number) => AbortSignal;
  sha256Hex: (text: string) => string;
  limits: Readonly<{ sendTimeoutMs: number; requestBudgetMs: number; tx2ReserveMs: number; xmlFetchTimeoutMs: number }>;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

const unavailable = (message: string): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message });

/** Numbers the attempt and records it (Tx1), sends it to the provider outside any transaction, and stores the provider's answer (Tx2). An attempt in doubt keeps its number. */
export async function issueReceipt(input: IssueReceiptInput, access: SellerAccess, deps: IssueReceiptDeps): Promise<Result<ReceiptWithDocument, IssueReceiptError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const started = deps.clock();
  const elapsed = () => deps.clock().getTime() - started.getTime();
  // Without I/O: the shape of the buyer. The rule that requires the buyer above a total needs the order's total and is applied under the order lock.
  const shape = rules.parseReceiptBuyer(input.receiptKind, { amount: 0, currency: rules.currency }, input.buyer);
  if (!shape.success) return shape;
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  if (!profile.data) return err({ code: "PROFILE_INCOMPLETE", message: "The fiscal profile is not configured" });
  const replay = await deps.findReceipt(input.receiptId);
  if (!replay.success) return replay;
  if (replay.data) return replay.data.receipt.orderId === input.orderId ? ok(replay.data) : err({ code: "RECEIPT_ID_CONFLICT", message: "The receipt id belongs to another order" });

  // A profile saved before the business is set up at the provider (or whose new series is not created there yet) cannot issue: nothing is numbered or sent.
  // After the replay lookup, so a retried receipt id still returns the attempt already stored.
  if (!profile.data.connected) {
    deps.log.info({ event: "electronic_receipt_not_connected", companyId: access.companyId, orderId: input.orderId, receiptKind: input.receiptKind }, "electronic_receipt_not_connected");
    return err({ code: "TOKEN_REFUSED", message: "The business is not set up at the invoicing provider" });
  }

  const recorded = await deps.transaction(access.companyId, () => record(input, access, profile.data as FiscalProfileView, rules, deps), "issue");
  if (!recorded.success) return recorded;
  const { receipt: pending, document } = recorded.data;

  const sendMs = Math.max(1, Math.min(deps.limits.sendTimeoutMs, deps.limits.requestBudgetMs - elapsed() - deps.limits.tx2ReserveMs));
  const sentAt = deps.clock().getTime();
  const outcome = await deps.sendReceipt(access.companyId, document, deps.signalAfter(sendMs));
  const providerDurationMs = deps.clock().getTime() - sentAt;

  const stored = await deps.transaction(access.companyId, () => applyOutcome(pending, document, outcome, deps), "outcome");
  if (!stored.success) {
    if (stored.error.code !== "PERSISTENCE_UNAVAILABLE") return stored;
    // The provider's answer is lost, but the series and number are not: the recovery check finds the attempt through its `nextCheckAt`.
    deps.log.error({ event: "electronic_receipt_result_not_saved", companyId: access.companyId, orderId: input.orderId, receiptId: input.receiptId, outcome: outcome.outcome,
      errorCode: stored.error.code }, "electronic_receipt_result_not_saved");
    return ok({ receipt: pending, document });
  }
  const answer = stored.data;
  const base = { companyId: access.companyId, orderId: input.orderId, receiptId: input.receiptId, receiptKind: input.receiptKind, series: pending.series, number: pending.number };
  switch (answer.kind) {
    case "refused":
      // A company with no usable token (the setup at the provider never finished, or the sealed token cannot be read) is the same unavailable answer as a refused one.
      if (answer.cause === "token_refused" || (outcome.outcome === "not_reached" && outcome.stage === "unreadable_token")) {
        deps.log.info({ event: "electronic_receipt_token_refused", companyId: access.companyId, orderId: input.orderId, receiptKind: input.receiptKind,
          numberReturned: answer.numberReturned, probe: outcome.outcome === "token_refused" ? outcome.probe : null }, "electronic_receipt_token_refused");
        return err({ code: "TOKEN_REFUSED", message: "The invoicing provider refused the connection token" });
      }
      deps.log.warn({ event: "electronic_receipt_not_sent", companyId: access.companyId, orderId: input.orderId, receiptKind: input.receiptKind,
        stage: outcome.outcome === "not_reached" ? outcome.stage : null, numberReturned: answer.numberReturned }, "electronic_receipt_not_sent");
      return err({ code: "PROVIDER_UNREACHABLE", message: "The invoicing provider could not be reached" });
    case "stored": break;
  }
  const result = answer.receipt;
  if (result.status === "rejected") {
    deps.log.info({ event: "electronic_receipt_rejected", ...base, reason: result.reason, providerStatusCode: outcome.outcome === "rejected" ? outcome.providerStatusCode : null, trigger: "issue" }, "electronic_receipt_rejected");
  } else if (result.status === "unconfirmed" && outcome.outcome === "unknown") {
    deps.log.warn({ event: "electronic_receipt_unconfirmed", companyId: access.companyId, orderId: input.orderId, receiptId: input.receiptId, series: pending.series, number: pending.number,
      stage: outcome.stage, providerStatusCode: outcome.providerStatusCode, providerDurationMs }, "electronic_receipt_unconfirmed");
  }
  if (result.status !== "issued") return ok({ receipt: result, document });
  if (answer.resolvedByOther) return ok({ receipt: result, document });

  const left = deps.limits.requestBudgetMs - elapsed();
  const withXml = left < 1000
    ? await skipXml(result, deps)
    : await deps.storeReceiptXml(result, "issue", deps.signalAfter(Math.min(deps.limits.xmlFetchTimeoutMs, left)));
  const final = withXml.success ? withXml.data : result;
  deps.log.info({ event: "electronic_receipt_issued", ...base, trigger: "issue", taxAuthorityCode: final.taxAuthority.code, xmlStored: final.xmlStoredAt !== null, providerDurationMs,
    durationMs: elapsed() }, "electronic_receipt_issued");
  return ok({ receipt: final, document });
}

/** Less than a second of the request budget is left: the first XML fetch belongs to the check due in 5 minutes. */
async function skipXml(receipt: IssuedReceipt, deps: IssueReceiptDeps): Promise<Result<IssuedReceipt, XmlUnavailable>> {
  deps.log.warn({ event: "electronic_receipt_xml_not_stored", companyId: receipt.companyId, receiptId: receipt.id, trigger: "issue_budget_spent", errorCode: "XML_FETCH_FAILED",
    providerStatusCode: null, byteSize: null }, "electronic_receipt_xml_not_stored");
  return err({ code: "XML_FETCH_FAILED", message: "The request budget was spent" });
}

/** Tx1: under the order row lock, applies the rules, takes the number, records the pending attempt and freezes the order. */
async function record(input: IssueReceiptInput, access: SellerAccess, profile: FiscalProfileView, rules: InvoicingCountryRules, deps: IssueReceiptDeps):
  Promise<Result<ReceiptWithDocument & Readonly<{ receipt: Extract<Receipt, { status: "pending" }> }>, IssueReceiptError>> {
  const found = await deps.findOrderForReceipt(input.orderId);
  if (!found.success) return found;
  const order = found.data;
  if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const allowed = canIssue(order);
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
    issuer: { taxId: profile.issuer.taxId as ReceiptDocument["issuer"]["taxId"], legalName: profile.issuer.legalName, establishmentCode: profile.issuer.establishmentCode },
    buyer: buyer.data, lines, totals, currency: rules.currency, payment: "cash",
  };
  const started = startReceipt({ id: input.receiptId, companyId: access.companyId as Receipt["companyId"], orderId: input.orderId, receiptKind: input.receiptKind,
    series: taken.data.series, number: taken.data.number, totals }, now, deps.cadence);
  if (started.receipt.status !== "pending") return err(unavailable("A new receipt must start pending"));
  const inserted = await deps.insertPendingReceipt(started.receipt, document);
  if (!inserted.success) return inserted;
  const locked = await deps.setReceiptLock(input.orderId, { receiptId: input.receiptId, ...started.lock! });
  if (!locked.success) return locked;
  return ok({ receipt: started.receipt, document });
}

type Applied =
  | Readonly<{ kind: "stored"; receipt: Receipt; resolvedByOther: boolean }>
  | Readonly<{ kind: "refused"; cause: "token_refused" | "not_reached"; numberReturned: boolean }>;

/** Tx2: takes the order row only (no aggregate), applies the provider's answer with the receipt state machine and writes it conditionally. */
async function applyOutcome(pending: Extract<Receipt, { status: "pending" }>, document: ReceiptDocument, outcome: SendOutcome, deps: IssueReceiptDeps): Promise<Result<Applied, IssueReceiptError>> {
  const held = await deps.lockOrderReceiptLock(pending.orderId, { skipLocked: false });
  if (!held.success) return held;
  const current = await deps.findReceipt(pending.id);
  if (!current.success) return current;
  // Gone or resolved by the recovery check meanwhile: the stored state is authoritative.
  if (!current.data) return err(unavailable("The attempt is no longer stored"));
  const stored = current.data.receipt;
  if (stored.status !== "pending" && stored.status !== "unconfirmed") return ok({ kind: "stored", receipt: stored, resolvedByOther: true });
  const now = deps.clock();

  if (outcome.outcome === "token_refused" || outcome.outcome === "not_reached") {
    const removed = await deps.deleteReceipt(pending.id);
    if (!removed.success) return removed;
    const returned = await deps.returnNumber(document.receiptKind, document.series, document.number);
    if (!returned.success) return returned;
    const released = await deps.setReceiptLock(pending.orderId, null);
    if (!released.success) return released;
    return ok({ kind: "refused", cause: outcome.outcome, numberReturned: returned.data });
  }

  let next: Receipt;
  if (outcome.outcome === "issued") {
    const moved = issue(stored, { provider: outcome.provider, taxAuthority: outcome.taxAuthority }, now, deps.cadence);
    if (!moved.success) return err(unavailable(moved.error.message));
    next = moved.data.receipt;
  } else if (outcome.outcome === "rejected") {
    const moved = reject(stored, { reason: outcome.reason, providerMessage: outcome.providerMessage, provider: outcome.provider }, now);
    if (!moved.success) return err(unavailable(moved.error.message));
    next = moved.data.receipt;
  } else if (stored.status === "pending") {
    const moved = markUnconfirmed(stored, now, { numberMismatch: outcome.stage === "number_mismatch" }, deps.cadence);
    if (!moved.success) return err(unavailable(moved.error.message));
    next = moved.data.receipt;
  } else {
    return ok({ kind: "stored", receipt: stored, resolvedByOther: false });
  }
  const written = await deps.saveReceiptOutcome({ receipt: next, expected: ["pending", "unconfirmed"] });
  if (!written.success) return written;
  if (!written.data) {
    const reread = await deps.findReceipt(pending.id);
    if (!reread.success) return reread;
    return reread.data ? ok({ kind: "stored", receipt: reread.data.receipt, resolvedByOther: true }) : err(unavailable("The attempt is no longer stored"));
  }
  const lock = next.status === "issued" ? { status: "issued" as const } : next.status === "rejected" ? null : { status: "in_doubt" as const };
  const set = await deps.setReceiptLock(pending.orderId, lock && { receiptId: pending.id, ...lock });
  if (!set.success) return set;
  return ok({ kind: "stored", receipt: next, resolvedByOther: false });
}
