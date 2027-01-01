import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import { applyTaxAuthorityAnswer, changesLock, isSendGivenUp, issue, lockFor, nextCheckAt, noteOverdue, reject, requeue, rescheduleCheck, type Cadence, type IssuedTaxSubmission, type SubmissionFailureReason, type TaxSubmission, type TaxSubmissionTransition } from "@core/src/features/invoicing/domain/tax-submission";
import { type SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingLog, LookupOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionProvider } from "@core/src/features/invoicing/application/tax-submission-provider";
import type { TaxSubmissionChange, SaleDocumentStoreOps } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, InvoicingUnavailable, PersistenceUnavailable, SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { invoicingUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { NoteVerdict } from "@core/src/features/invoicing/application/note-verdict";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-tax-submission-xml";

/** The submission a claim returned: the submission without its `document`, which a check never needs. */
export type ClaimedTaxSubmission = TaxSubmission;
export type CheckTrigger = "manual" | "scheduled";
/** What the check did: `resolved` (the status changed), `updated` (the tax authority answer or XML), `deferred` (a seller held the order), `unchanged` (someone else moved it first). */
export type CheckSummary = Readonly<{ submission: TaxSubmission; kind: "resolved" | "updated" | "deferred" | "unchanged" }>;
type Refusal<C extends string> = Readonly<{ code: C; message: string }>;
export type CheckTaxSubmissionError =
  | Refusal<"SALE_DOCUMENT_NOT_FOUND"> | Refusal<"NOTHING_TO_CHECK"> | Refusal<"CHECK_IN_PROGRESS"> | Refusal<"CHECK_INCONCLUSIVE">
  | InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData;

export type CheckTaxSubmissionInput =
  /** `recheckAccepted` looks up once an issued submission the tax authority accepted, to learn that it was voided by hand. */
  | Readonly<{ trigger: "manual"; access: SellerAccess; saleDocumentId: SaleDocumentId; orderId: OrderId; recheckAccepted?: boolean }>
  | Readonly<{ trigger: "scheduled"; companyId: string; submission: ClaimedTaxSubmission }>;

export type CheckTaxSubmissionDeps = Readonly<{
  countryOf: (country: string) => unknown;
  /** The write's transaction in the company's scope: scheduled lock 1000 / statement 1000 / timer 3000 ms, manual lock 2000 / statement 3000 / timer 4000 ms. */
  transaction: <T>(companyId: string, trigger: CheckTrigger, work: () => Promise<Result<T, PersistenceUnavailable>>) => Promise<Result<T, PersistenceUnavailable>>;
  /** Manual only: sets the lease unless a live claim exists. `null` = not found for this order; the order id keeps another order's submission out. */
  claimTaxSubmission: (saleDocumentId: SaleDocumentId, orderId: OrderId, now: Date, leaseUntil: Date) => Promise<Result<ClaimedTaxSubmission | "claimed_elsewhere" | null, PersistenceUnavailable | InvalidStoredData>>;
  findTaxSubmission: SaleDocumentStoreOps["findTaxSubmission"];
  lockOrderTaxSubmissionLock: (orderId: OrderId, options: Readonly<{ skipLocked: boolean }>) => Promise<Result<TaxSubmissionLock | null | "skipped", PersistenceUnavailable | InvalidStoredData>>;
  setTaxSubmissionLock: (orderId: OrderId, lock: TaxSubmissionLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  /** Conditional on the expected status; writes the check's columns and `nextCheckAt`, and clears the claim unless `keepClaim` (the XML step is still to run). */
  saveCheckResult: (change: TaxSubmissionChange, options?: Readonly<{ keepClaim: boolean }>) => Promise<Result<boolean, PersistenceUnavailable>>;
  noteVerdict: NoteVerdict;
  /** Clears the claim and sets `nextCheckAt` (`null` ends the checks). */
  deferCheck: (saleDocumentId: SaleDocumentId, nextCheckAt: Date | null) => Promise<Result<null, PersistenceUnavailable>>;
  /** Clears the claim only, for a check whose own write already set the schedule. */
  releaseClaim: (saleDocumentId: SaleDocumentId) => Promise<Result<null, PersistenceUnavailable>>;
  lookupTaxSubmission: TaxSubmissionProvider["lookup"];
  storeTaxSubmissionXml: (submission: IssuedTaxSubmission, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedTaxSubmission, XmlUnavailable>>;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ claimLeaseMs: number; lookupTimeoutMs: number; xmlFetchTimeoutMs: number; notFoundGraceMs: number; lockedDeferMs: number; overdueAfterMs: number }>;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

type Next = Readonly<{ kind: "transition"; transition: TaxSubmissionTransition } | { kind: "inconclusive"; submission: TaxSubmission; stage: string; providerStatusCode: number | null; overdueNoted: boolean }>;
type Written = "saved" | "skipped" | "moved";

const lockOf = (submission: TaxSubmission): TaxSubmissionLock | null => {
  const lock = lockFor(submission);
  return lock ? { saleDocumentId: submission.saleDocumentId, status: lock.status } : null;
};

/** The XML step follows the lookup for an issued submission without its copy, unless the lookup was inconclusive on another number (A1). */
function runsXmlStep(after: TaxSubmission, inconclusive: Extract<Next, { kind: "inconclusive" }> | null): after is IssuedTaxSubmission {
  return after.status === "issued" && after.xmlStoredAt === null && inconclusive?.stage !== "number_mismatch";
}

/** True while the submission still has something the checks are meant to settle. */
function isUnresolved(submission: TaxSubmission): boolean {
  return submission.status === "unconfirmed" || (submission.status === "issued" && (submission.taxAuthority.kind === "pending" || submission.xmlStoredAt === null));
}

/**
 * One check of one submission (section 5.5): claim, decide without I/O, look up outside any transaction, then write conditionally.
 * The order row is taken only when the transition changes the order lock, and never held during an HTTP call.
 */
export async function checkTaxSubmission(input: CheckTaxSubmissionInput, signal: AbortSignal, deps: CheckTaxSubmissionDeps): Promise<Result<CheckSummary, CheckTaxSubmissionError>> {
  const { trigger } = input;
  const companyId = input.trigger === "manual" ? input.access.companyId : input.companyId;
  const started = deps.clock();
  let submission: TaxSubmission;
  if (input.trigger === "manual") {
    if (!deps.countryOf(input.access.country)) return err(invoicingUnavailable());
    const claimed = await deps.claimTaxSubmission(input.saleDocumentId, input.orderId, started, new Date(started.getTime() + deps.limits.claimLeaseMs));
    if (!claimed.success) return claimed;
    if (claimed.data === null) return err({ code: "SALE_DOCUMENT_NOT_FOUND", message: "TaxSubmission not found" });
    if (claimed.data === "claimed_elsewhere") return err({ code: "CHECK_IN_PROGRESS", message: "Another check of this submission is running" });
    submission = claimed.data;
  } else {
    submission = input.submission;
  }
  const base = { companyId, orderId: submission.document.orderId, saleDocumentId: submission.saleDocumentId };

  // Decide what is needed, without I/O.
  // A `queued` document is sent by the background send, never looked up: its check answers NOTHING_TO_CHECK and only moves the next due time.
  // One whose sends were given up gets no due time: scheduling it again would send it.
  const rechecksAccepted = input.trigger === "manual" && input.recheckAccepted === true;
  const needsLookup = submission.status === "unconfirmed"
    || (submission.status === "issued" && (submission.taxAuthority.kind === "pending" || (rechecksAccepted && submission.taxAuthority.kind === "accepted")));
  const needsXml = submission.status === "issued" && submission.xmlStoredAt === null;
  if (!needsLookup && !needsXml) {
    if (isSendGivenUp(submission)) await deps.releaseClaim(submission.saleDocumentId);
    else await deps.deferCheck(submission.saleDocumentId, nextCheckAt(submission, started, deps.cadence));
    return err({ code: "NOTHING_TO_CHECK", message: "The submission needs no check" });
  }

  let current = submission;
  let inconclusive: Extract<Next, { kind: "inconclusive" }> | null = null;
  if (needsLookup) {
    const lookup = await deps.lookupTaxSubmission(companyId, { series: submission.document.series, number: submission.document.number }, AbortSignal.any([signal, deps.signalAfter(deps.limits.lookupTimeoutMs)]));
    const next = decide(submission, lookup, deps, base);
    const after = next.kind === "transition" ? next.transition.submission : next.submission;
    const written = await write(submission, after, trigger, deps, base, runsXmlStep(after, next.kind === "inconclusive" ? next : null));
    if (!written.success) return written;
    if (written.data === "skipped") {
      const deferred = new Date(deps.clock().getTime() + deps.limits.lockedDeferMs);
      await deps.deferCheck(submission.saleDocumentId, deferred);
      deps.log.info({ event: "tax_submission_check_deferred", companyId, saleDocumentId: submission.saleDocumentId }, "tax_submission_check_deferred");
      return ok({ submission, kind: "deferred" });
    }
    if (written.data === "moved") {
      const stored = await deps.findTaxSubmission(submission.saleDocumentId);
      if (!stored.success) return stored;
      return stored.data ? ok({ submission: stored.data.submission, kind: "unchanged" }) : err({ code: "SALE_DOCUMENT_NOT_FOUND", message: "TaxSubmission not found" });
    }
    if (next.kind === "inconclusive") {
      inconclusive = next;
      if (next.overdueNoted) {
        deps.log.error({ event: "tax_submission_overdue", ...base, kind: submission.document.kind, series: submission.document.series, number: submission.document.number, status: submission.status, stage: "lookup",
          reason: next.stage, ageMs: deps.clock().getTime() - submission.document.requestedAt.getTime() }, "tax_submission_overdue");
      }
    }
    current = next.kind === "transition" ? next.transition.submission : next.submission;
    if (next.kind === "transition") logTransition(submission, current, trigger, deps, base);
  }

  // The XML: a submission that is (or became) issued without its copy fetches it now, from the stored link.
  if (runsXmlStep(current, inconclusive)) current = await storeXml(current, deps, signal, base);

  const stoppedNow = current.nextCheckAt === null && submission.nextCheckAt !== null && isUnresolved(current);
  if (stoppedNow) {
    deps.log.warn({ event: "tax_submission_checks_stopped", ...base, status: current.status, taxAuthorityCode: current.status === "issued" ? current.taxAuthority.code : null,
      xmlStored: current.status === "issued" && current.xmlStoredAt !== null }, "tax_submission_checks_stopped");
  }
  if (inconclusive) {
    // Scheduled checks are routine until the last one; a manual check that fails is worth a look.
    const level = trigger === "scheduled" && current.nextCheckAt !== null ? "info" : "warn";
    deps.log[level]({ event: "tax_submission_check_inconclusive", companyId, saleDocumentId: submission.saleDocumentId, trigger, stage: inconclusive.stage,
      providerStatusCode: inconclusive.providerStatusCode }, "tax_submission_check_inconclusive");
    return err({ code: "CHECK_INCONCLUSIVE", message: "The invoicing provider could not confirm the submission" });
  }
  return ok({ submission: current, kind: current.status !== submission.status ? "resolved" : "updated" });
}

/** The state after the lookup (section 5.5's table). */
function decide(submission: TaxSubmission, lookup: LookupOutcome, deps: CheckTaxSubmissionDeps, base: Readonly<{ companyId: string; orderId: OrderId; saleDocumentId: SaleDocumentId }>): Next {
  const now = deps.clock();
  const unsettled = (stage: string, providerStatusCode: number | null): Next => {
    // The 24-hour warning is logged once: the submission carries `overdueLoggedAt` into the write.
    const rescheduled = rescheduleCheck(submission, now, deps.cadence);
    // The reason is the one that opened the doubt, so a later lookup only fills it when the send left none.
    const doubted = rescheduled.status === "unconfirmed" ? { ...rescheduled, failureReason: rescheduled.failureReason ?? lookupFailureReason(stage) } : rescheduled;
    const { submission: noted, noted: overdueNoted } = noteOverdue(doubted, now, deps.limits.overdueAfterMs);
    return { kind: "inconclusive", submission: noted, stage, providerStatusCode, overdueNoted };
  };
  // A number mismatch no longer stops the checks: the document stays unconfirmed and is looked up at the delivery cadence.
  if (lookup.outcome === "unknown") return unsettled(lookup.stage, lookup.providerStatusCode);
  if (lookup.outcome === "not_found") {
    // «Not found» is identifiable only for an unconfirmed submission a while after its last send: the provider certainly does not have it, so it goes back to queued and is sent again with the same number.
    // An issued one that the provider does not show stays inconclusive.
    if (submission.status !== "unconfirmed") return unsettled("not_found", null);
    const requeued = requeue(submission, now, deps.limits.notFoundGraceMs);
    return requeued.success ? { kind: "transition", transition: requeued.data } : unsettled("not_found", null);
  }
  const state = lookup.taxAuthority;
  if (state.kind === "unknown") {
    deps.log.warn({ event: "tax_submission_tax_authority_unknown_state", companyId: base.companyId, saleDocumentId: base.saleDocumentId, taxAuthorityCode: state.code }, "tax_submission_tax_authority_unknown_state");
    // A found document exists: an unconfirmed one is issued with the state's fallback (pending); an issued one keeps its answer.
    if (submission.status === "issued") return unsettled("unknown_state", null);
  }
  if (state.kind === "rejected") {
    const rejected = reject(submission, { reason: "tax_authority_rejected", providerMessage: state.description || null, ...submission.status === "issued" ? {} : { provider: lookup.provider } }, now);
    return rejected.success ? { kind: "transition", transition: rejected.data } : unsettled("invalid_transition", null);
  }
  const taxAuthority = state.kind === "answer" ? state.answer : state.fallback;
  // A recheck of an accepted document only learns that it was voided: it never goes back to pending.
  if (submission.status === "issued" && submission.taxAuthority.kind === "accepted" && taxAuthority.kind === "pending") return unsettled("pending_after_accepted", null);
  const moved = submission.status === "issued" ? applyTaxAuthorityAnswer(submission, taxAuthority, now, deps.cadence) : issue(submission, { provider: lookup.provider, taxAuthority }, now, deps.cadence);
  return moved.success ? { kind: "transition", transition: moved.data } : unsettled("invalid_transition", null);
}

/** A «not found» within the grace period, or an unreadable token, says nothing new about a send that left no answer. */
function lookupFailureReason(stage: string): SubmissionFailureReason {
  if (stage === "http_status" || stage === "unreadable_body") return "error_response";
  return stage === "number_mismatch" ? "other_number" : "no_response";
}

/** One transaction: the order row only when the lock changes, then the conditional submission write, then the lock. */
async function write(before: TaxSubmission, after: TaxSubmission, trigger: CheckTrigger, deps: CheckTaxSubmissionDeps, base: Readonly<{ companyId: string; orderId: OrderId; saleDocumentId: SaleDocumentId }>, keepClaim: boolean)
  : Promise<Result<Written, PersistenceUnavailable | InvalidStoredData>> {
  const needsOrder = changesLock(before, after);
  const written = await deps.transaction<Written>(base.companyId, trigger, async () => {
    if (needsOrder) {
      const locked = await deps.lockOrderTaxSubmissionLock(before.document.orderId, { skipLocked: trigger === "scheduled" });
      if (!locked.success) return locked as Result<never, PersistenceUnavailable>;
      if (locked.data === "skipped") return ok("skipped");
    }
    const saved = await deps.saveCheckResult({ submission: after, expected: [before.status] }, { keepClaim });
    if (!saved.success) return saved;
    if (!saved.data) return ok("moved");
    if (needsOrder) {
      const set = await deps.setTaxSubmissionLock(before.document.orderId, lockOf(after));
      if (!set.success) return set;
    }
    await deps.noteVerdict(before, after);
    return ok("saved");
  });
  if (!written.success) {
    // The claim stays: its lease expires before the run after next (5.6), so the lookup is not repeated within this due time.
    deps.log.error({ event: "tax_submission_result_not_saved", ...base, outcome: after.status, errorCode: written.error.code }, "tax_submission_result_not_saved");
  }
  return written;
}

/** What the XML step needs; the check and the send both provide it. */
export type XmlStepDeps = Pick<CheckTaxSubmissionDeps, "storeTaxSubmissionXml" | "signalAfter" | "releaseClaim" | "saveCheckResult" | "cadence" | "log" | "clock"> & Readonly<{ limits: Readonly<{ xmlFetchTimeoutMs: number }> }>;

/** The check's last step: it holds the claim from the lookup's write. On success it releases it and keeps the schedule `storeTaxSubmissionXml` wrote; on failure it reschedules, which also releases it. */
export async function storeXml(submission: IssuedTaxSubmission, deps: XmlStepDeps, signal: AbortSignal, base: Readonly<{ companyId: string; orderId: OrderId; saleDocumentId: SaleDocumentId }>, trigger: XmlTrigger = "check"): Promise<TaxSubmission> {
  const stored = await deps.storeTaxSubmissionXml(submission, trigger, AbortSignal.any([signal, deps.signalAfter(deps.limits.xmlFetchTimeoutMs)]));
  if (stored.success) {
    await deps.releaseClaim(submission.saleDocumentId);
    return stored.data;
  }
  const rescheduled = rescheduleCheck(submission, deps.clock(), deps.cadence);
  const saved = await deps.saveCheckResult({ submission: rescheduled, expected: ["issued"] });
  if (!saved.success) deps.log.error({ event: "tax_submission_result_not_saved", ...base, outcome: "xml_retry", errorCode: saved.error.code }, "tax_submission_result_not_saved");
  return rescheduled;
}

function logTransition(before: TaxSubmission, after: TaxSubmission, trigger: CheckTrigger, deps: CheckTaxSubmissionDeps, base: Readonly<{ companyId: string; orderId: OrderId; saleDocumentId: SaleDocumentId }>): void {
  const identity = { ...base, kind: after.document.kind, series: after.document.series, number: after.document.number };
  if (after.status === "issued" && before.status !== "issued") {
    deps.log.info({ event: "tax_submission_issued", ...identity, trigger, taxAuthorityCode: after.taxAuthority.code, xmlStored: false, providerDurationMs: null, durationMs: null }, "tax_submission_issued");
  }
  if (after.status === "rejected") {
    deps.log.warn({ event: "tax_submission_rejected", ...identity, stage: "lookup", reason: after.reason, providerStatusCode: null, trigger }, "tax_submission_rejected");
  }
  if (before.status === "issued" && before.taxAuthority.kind === "accepted" && after.status === "issued" && after.taxAuthority.kind === "voided") {
    // Without the order id: it is the checkout credential.
    deps.log.info({ event: "tax_submission_voided", companyId: base.companyId, saleDocumentId: base.saleDocumentId, kind: after.document.kind, series: after.document.series, number: after.document.number, trigger }, "tax_submission_voided");
  }
  if (after.status === "queued" && before.status === "unconfirmed") {
    deps.log.info({ event: "tax_submission_requeued", ...identity, trigger, sinceLastSendMs: before.lastSentAt ? deps.clock().getTime() - before.lastSentAt.getTime() : null }, "tax_submission_requeued");
  }
}
