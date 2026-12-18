import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import {
  applyTaxAuthorityAnswer, changesLock, issue, lockFor, nextCheckAt, noteOverdue, reject, requeue, rescheduleCheck,
  type Cadence, type IssuedReceipt, type Receipt, type ReceiptId, type ReceiptTransition,
} from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog, LookupOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import type { ReceiptChange, ReceiptStoreOps } from "@core/src/features/invoicing/application/receipt-store";
import type { InvalidStoredData, InvoicingUnavailable, PersistenceUnavailable, SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { invoicingUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-receipt-xml";

/** The receipt a claim returned: the receipt without its `document`, which a check never needs. */
export type ClaimedReceipt = Receipt;
export type CheckTrigger = "manual" | "scheduled";
/** What the check did: `resolved` (the status changed), `updated` (the tax authority answer or XML), `deferred` (a seller held the order), `unchanged` (someone else moved it first). */
export type CheckSummary = Readonly<{ receipt: Receipt; kind: "resolved" | "updated" | "deferred" | "unchanged" }>;
type Refusal<C extends string> = Readonly<{ code: C; message: string }>;
export type CheckReceiptError =
  | Refusal<"RECEIPT_NOT_FOUND"> | Refusal<"NOTHING_TO_CHECK"> | Refusal<"CHECK_IN_PROGRESS"> | Refusal<"CHECK_INCONCLUSIVE">
  | InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData;

export type CheckReceiptInput =
  | Readonly<{ trigger: "manual"; access: SellerAccess; receiptId: ReceiptId; orderId: OrderId }>
  | Readonly<{ trigger: "scheduled"; companyId: string; receipt: ClaimedReceipt }>;

export type CheckReceiptDeps = Readonly<{
  countryOf: (country: string) => unknown;
  /** The write's transaction in the company's scope: scheduled lock 1000 / statement 1000 / timer 3000 ms, manual lock 2000 / statement 3000 / timer 4000 ms. */
  transaction: <T>(companyId: string, trigger: CheckTrigger, work: () => Promise<Result<T, PersistenceUnavailable>>) => Promise<Result<T, PersistenceUnavailable>>;
  /** Manual only: sets the lease unless a live claim exists. `null` = not found for this order; the order id keeps another order's receipt out. */
  claimReceipt: (receiptId: ReceiptId, orderId: OrderId, now: Date, leaseUntil: Date) => Promise<Result<ClaimedReceipt | "claimed_elsewhere" | null, PersistenceUnavailable | InvalidStoredData>>;
  findReceipt: ReceiptStoreOps["findReceipt"];
  lockOrderReceiptLock: (orderId: OrderId, options: Readonly<{ skipLocked: boolean }>) => Promise<Result<ReceiptLock | null | "skipped", PersistenceUnavailable | InvalidStoredData>>;
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  /** Conditional on the expected status; writes the check's columns and `nextCheckAt`, and clears the claim unless `keepClaim` (the XML step is still to run). */
  saveCheckResult: (change: ReceiptChange, options?: Readonly<{ keepClaim: boolean }>) => Promise<Result<boolean, PersistenceUnavailable>>;
  /** Clears the claim and sets `nextCheckAt` (`null` ends the checks). */
  deferCheck: (receiptId: ReceiptId, nextCheckAt: Date | null) => Promise<Result<null, PersistenceUnavailable>>;
  /** Clears the claim only, for a check whose own write already set the schedule. */
  releaseClaim: (receiptId: ReceiptId) => Promise<Result<null, PersistenceUnavailable>>;
  lookupReceipt: ReceiptProvider["lookup"];
  storeReceiptXml: (receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ claimLeaseMs: number; lookupTimeoutMs: number; xmlFetchTimeoutMs: number; notFoundGraceMs: number; lockedDeferMs: number; overdueAfterMs: number }>;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

type Next = Readonly<{ kind: "transition"; transition: ReceiptTransition } | { kind: "inconclusive"; receipt: Receipt; stage: string; providerStatusCode: number | null; overdueNoted: boolean }>;
type Written = "saved" | "skipped" | "moved";

const lockOf = (receipt: Receipt): ReceiptLock | null => {
  const lock = lockFor(receipt);
  return lock ? { receiptId: receipt.id, status: lock.status } : null;
};

/** The XML step follows the lookup for an issued receipt without its copy, unless the lookup was inconclusive on another number (A1). */
function runsXmlStep(after: Receipt, inconclusive: Extract<Next, { kind: "inconclusive" }> | null): after is IssuedReceipt {
  return after.status === "issued" && after.xmlStoredAt === null && inconclusive?.stage !== "number_mismatch";
}

/** True while the receipt still has something the checks are meant to settle. */
function isUnresolved(receipt: Receipt): boolean {
  return receipt.status === "unconfirmed" || (receipt.status === "issued" && (receipt.taxAuthority.kind === "pending" || receipt.xmlStoredAt === null));
}

/**
 * One check of one receipt (section 5.5): claim, decide without I/O, look up outside any transaction, then write conditionally.
 * The order row is taken only when the transition changes the order lock, and never held during an HTTP call.
 */
export async function checkReceipt(input: CheckReceiptInput, signal: AbortSignal, deps: CheckReceiptDeps): Promise<Result<CheckSummary, CheckReceiptError>> {
  const { trigger } = input;
  const companyId = input.trigger === "manual" ? input.access.companyId : input.companyId;
  const started = deps.clock();
  let receipt: Receipt;
  if (input.trigger === "manual") {
    if (!deps.countryOf(input.access.country)) return err(invoicingUnavailable());
    const claimed = await deps.claimReceipt(input.receiptId, input.orderId, started, new Date(started.getTime() + deps.limits.claimLeaseMs));
    if (!claimed.success) return claimed;
    if (claimed.data === null) return err({ code: "RECEIPT_NOT_FOUND", message: "Receipt not found" });
    if (claimed.data === "claimed_elsewhere") return err({ code: "CHECK_IN_PROGRESS", message: "Another check of this receipt is running" });
    receipt = claimed.data;
  } else {
    receipt = input.receipt;
  }
  const base = { companyId, orderId: receipt.orderId, receiptId: receipt.id };

  // Decide what is needed, without I/O.
  // A `queued` document is sent by the background send, never looked up: its check answers NOTHING_TO_CHECK and only moves the next due time.
  const needsLookup = receipt.status === "unconfirmed" || (receipt.status === "issued" && receipt.taxAuthority.kind === "pending");
  const needsXml = receipt.status === "issued" && receipt.xmlStoredAt === null;
  if (!needsLookup && !needsXml) {
    await deps.deferCheck(receipt.id, nextCheckAt(receipt, started, deps.cadence));
    return err({ code: "NOTHING_TO_CHECK", message: "The receipt needs no check" });
  }

  let current = receipt;
  let inconclusive: Extract<Next, { kind: "inconclusive" }> | null = null;
  if (needsLookup) {
    const lookup = await deps.lookupReceipt(companyId, { series: receipt.series, number: receipt.number }, AbortSignal.any([signal, deps.signalAfter(deps.limits.lookupTimeoutMs)]));
    const next = decide(receipt, lookup, deps, base);
    const after = next.kind === "transition" ? next.transition.receipt : next.receipt;
    const written = await write(receipt, after, trigger, deps, base, runsXmlStep(after, next.kind === "inconclusive" ? next : null));
    if (!written.success) return written;
    if (written.data === "skipped") {
      const deferred = new Date(deps.clock().getTime() + deps.limits.lockedDeferMs);
      await deps.deferCheck(receipt.id, deferred);
      deps.log.info({ event: "electronic_receipt_check_deferred", companyId, receiptId: receipt.id }, "electronic_receipt_check_deferred");
      return ok({ receipt, kind: "deferred" });
    }
    if (written.data === "moved") {
      const stored = await deps.findReceipt(receipt.id);
      if (!stored.success) return stored;
      return stored.data ? ok({ receipt: stored.data.receipt, kind: "unchanged" }) : err({ code: "RECEIPT_NOT_FOUND", message: "Receipt not found" });
    }
    if (next.kind === "inconclusive") {
      inconclusive = next;
      if (next.overdueNoted) {
        deps.log.error({ event: "electronic_receipt_overdue", ...base, receiptKind: receipt.receiptKind, series: receipt.series, number: receipt.number, status: receipt.status, stage: "lookup",
          reason: next.stage, ageMs: deps.clock().getTime() - receipt.requestedAt.getTime() }, "electronic_receipt_overdue");
      }
    }
    current = next.kind === "transition" ? next.transition.receipt : next.receipt;
    if (next.kind === "transition") logTransition(receipt, current, trigger, deps, base);
  }

  // The XML: a receipt that is (or became) issued without its copy fetches it now, from the stored link.
  if (runsXmlStep(current, inconclusive)) current = await storeXml(current, deps, signal, base);

  const stoppedNow = current.nextCheckAt === null && receipt.nextCheckAt !== null && isUnresolved(current);
  if (stoppedNow) {
    deps.log.warn({ event: "electronic_receipt_checks_stopped", ...base, status: current.status, taxAuthorityCode: current.status === "issued" ? current.taxAuthority.code : null,
      xmlStored: current.status === "issued" && current.xmlStoredAt !== null }, "electronic_receipt_checks_stopped");
  }
  if (inconclusive) {
    // Scheduled checks are routine until the last one; a manual check that fails is worth a look.
    const level = trigger === "scheduled" && current.nextCheckAt !== null ? "info" : "warn";
    deps.log[level]({ event: "electronic_receipt_check_inconclusive", companyId, receiptId: receipt.id, trigger, stage: inconclusive.stage,
      providerStatusCode: inconclusive.providerStatusCode }, "electronic_receipt_check_inconclusive");
    return err({ code: "CHECK_INCONCLUSIVE", message: "The invoicing provider could not confirm the receipt" });
  }
  return ok({ receipt: current, kind: current.status !== receipt.status ? "resolved" : "updated" });
}

/** The state after the lookup (section 5.5's table). */
function decide(receipt: Receipt, lookup: LookupOutcome, deps: CheckReceiptDeps, base: Readonly<{ companyId: string; orderId: OrderId; receiptId: ReceiptId }>): Next {
  const now = deps.clock();
  const unsettled = (stage: string, providerStatusCode: number | null): Next => {
    // The 24-hour warning is logged once: the receipt carries `overdueLoggedAt` into the write.
    const { receipt: noted, noted: overdueNoted } = noteOverdue(rescheduleCheck(receipt, now, deps.cadence), now, deps.limits.overdueAfterMs);
    return { kind: "inconclusive", receipt: noted, stage, providerStatusCode, overdueNoted };
  };
  // A number mismatch no longer stops the checks: the document stays unconfirmed and is looked up at the delivery cadence.
  if (lookup.outcome === "unknown") return unsettled(lookup.stage, lookup.providerStatusCode);
  if (lookup.outcome === "not_found") {
    // «Not found» is identifiable only for an unconfirmed receipt a while after its last send: the provider certainly does not have it, so it goes back to queued and is sent again with the same number.
    // An issued one that the provider does not show stays inconclusive.
    if (receipt.status !== "unconfirmed") return unsettled("not_found", null);
    const requeued = requeue(receipt, now, deps.limits.notFoundGraceMs);
    return requeued.success ? { kind: "transition", transition: requeued.data } : unsettled("not_found", null);
  }
  const state = lookup.taxAuthority;
  if (state.kind === "unknown") {
    deps.log.warn({ event: "electronic_receipt_tax_authority_unknown_state", companyId: base.companyId, receiptId: base.receiptId, taxAuthorityCode: state.code }, "electronic_receipt_tax_authority_unknown_state");
    // A found document exists: an unconfirmed one is issued with the state's fallback (pending); an issued one keeps its answer.
    if (receipt.status === "issued") return unsettled("unknown_state", null);
  }
  if (state.kind === "rejected") {
    const rejected = reject(receipt, { reason: "tax_authority_rejected", providerMessage: state.description || null, ...receipt.status === "issued" ? {} : { provider: lookup.provider } }, now);
    return rejected.success ? { kind: "transition", transition: rejected.data } : unsettled("invalid_transition", null);
  }
  const taxAuthority = state.kind === "answer" ? state.answer : state.fallback;
  const moved = receipt.status === "issued" ? applyTaxAuthorityAnswer(receipt, taxAuthority, now, deps.cadence) : issue(receipt, { provider: lookup.provider, taxAuthority }, now, deps.cadence);
  return moved.success ? { kind: "transition", transition: moved.data } : unsettled("invalid_transition", null);
}

/** One transaction: the order row only when the lock changes, then the conditional receipt write, then the lock. */
async function write(before: Receipt, after: Receipt, trigger: CheckTrigger, deps: CheckReceiptDeps, base: Readonly<{ companyId: string; orderId: OrderId; receiptId: ReceiptId }>, keepClaim: boolean)
  : Promise<Result<Written, PersistenceUnavailable | InvalidStoredData>> {
  const needsOrder = changesLock(before, after);
  const written = await deps.transaction<Written>(base.companyId, trigger, async () => {
    if (needsOrder) {
      const locked = await deps.lockOrderReceiptLock(before.orderId, { skipLocked: trigger === "scheduled" });
      if (!locked.success) return locked as Result<never, PersistenceUnavailable>;
      if (locked.data === "skipped") return ok("skipped");
    }
    const saved = await deps.saveCheckResult({ receipt: after, expected: [before.status] }, { keepClaim });
    if (!saved.success) return saved;
    if (!saved.data) return ok("moved");
    if (needsOrder) {
      const set = await deps.setReceiptLock(before.orderId, lockOf(after));
      if (!set.success) return set;
    }
    return ok("saved");
  });
  if (!written.success) {
    // The claim stays: its lease expires before the run after next (5.6), so the lookup is not repeated within this due time.
    deps.log.error({ event: "electronic_receipt_result_not_saved", ...base, outcome: after.status, errorCode: written.error.code }, "electronic_receipt_result_not_saved");
  }
  return written;
}

/** What the XML step needs; the check and the send both provide it. */
export type XmlStepDeps = Pick<CheckReceiptDeps, "storeReceiptXml" | "signalAfter" | "releaseClaim" | "saveCheckResult" | "cadence" | "log" | "clock"> & Readonly<{ limits: Readonly<{ xmlFetchTimeoutMs: number }> }>;

/** The check's last step: it holds the claim from the lookup's write. On success it releases it and keeps the schedule `storeReceiptXml` wrote; on failure it reschedules, which also releases it. */
export async function storeXml(receipt: IssuedReceipt, deps: XmlStepDeps, signal: AbortSignal, base: Readonly<{ companyId: string; orderId: OrderId; receiptId: ReceiptId }>, trigger: XmlTrigger = "check"): Promise<Receipt> {
  const stored = await deps.storeReceiptXml(receipt, trigger, AbortSignal.any([signal, deps.signalAfter(deps.limits.xmlFetchTimeoutMs)]));
  if (stored.success) {
    await deps.releaseClaim(receipt.id);
    return stored.data;
  }
  const rescheduled = rescheduleCheck(receipt, deps.clock(), deps.cadence);
  const saved = await deps.saveCheckResult({ receipt: rescheduled, expected: ["issued"] });
  if (!saved.success) deps.log.error({ event: "electronic_receipt_result_not_saved", ...base, outcome: "xml_retry", errorCode: saved.error.code }, "electronic_receipt_result_not_saved");
  return rescheduled;
}

function logTransition(before: Receipt, after: Receipt, trigger: CheckTrigger, deps: CheckReceiptDeps, base: Readonly<{ companyId: string; orderId: OrderId; receiptId: ReceiptId }>): void {
  const identity = { ...base, receiptKind: after.receiptKind, series: after.series, number: after.number };
  if (after.status === "issued" && before.status !== "issued") {
    deps.log.info({ event: "electronic_receipt_issued", ...identity, trigger, taxAuthorityCode: after.taxAuthority.code, xmlStored: false, providerDurationMs: null, durationMs: null }, "electronic_receipt_issued");
  }
  if (after.status === "rejected") {
    deps.log.warn({ event: "electronic_receipt_rejected", ...identity, stage: "lookup", reason: after.reason, providerStatusCode: null, trigger }, "electronic_receipt_rejected");
  }
  if (after.status === "queued" && before.status === "unconfirmed") {
    deps.log.info({ event: "electronic_receipt_requeued", ...identity, trigger, sinceLastSendMs: before.lastSentAt ? deps.clock().getTime() - before.lastSentAt.getTime() : null }, "electronic_receipt_requeued");
  }
}
