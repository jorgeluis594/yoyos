import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, PdfSource, SaleDocumentId, Series, TaxDocumentKind, TaxTotals } from "@core/src/features/invoicing/domain/sale-document";

export type ProviderRecord = Readonly<{ filename: string; hash: string; qr: string; amountInWords: string | null;
  files: Readonly<{ pdf: string | null; xml: string | null; cdr: string | null }> }>;

/** What the tax authority last said about an issued submission. The code and the text are the provider's own, kept only for display and audit: nothing branches on them. */
export type TaxAuthorityAnswer = Readonly<{ kind: "pending" | "accepted" | "voided"; code: string | null; description: string }>;

export type AmountsCheck = "matches" | "tax_adjusted" | "total_differs";
export type RejectionReason = "provider_rejected" | "duplicate_number" | "tax_authority_rejected" | "not_registered";

/** What a submission needs from its document: read with it in the same statement, never written by a transition. */
export type SubmittedDocument = Readonly<{ id: SaleDocumentId; orderId: OrderId; kind: TaxDocumentKind; series: Series; number: DocumentNumber; requestedAt: Date; totals: TaxTotals; pdfSource: PdfSource }>;
/** Why the last send or lookup gave no verdict. Null while a send runs and once there is a verdict. */
export const submissionFailureReasons = [
  "no_response", "error_response", "other_number", "number_taken",   // unconfirmed
  "access_refused", "access_unreadable", "no_connection",            // queued
  "not_recorded",                                                     // from before this was stored
] as const;
export type SubmissionFailureReason = (typeof submissionFailureReasons)[number];

type TaxSubmissionBase = Readonly<{ saleDocumentId: SaleDocumentId; companyId: CompanyId; document: SubmittedDocument; amountsCheck: AmountsCheck | null;
  nextCheckAt: Date | null; lastSentAt: Date | null; overdueLoggedAt: Date | null; failureReason: SubmissionFailureReason | null }>;
/** Stored in Yoyos and not yet at the provider (or certainly not received by it). The row is the outbox of the background send. */
export type QueuedTaxSubmission = TaxSubmissionBase & Readonly<{ status: "queued" }>;
export type UnconfirmedTaxSubmission = TaxSubmissionBase & Readonly<{ status: "unconfirmed"; unconfirmedAt: Date }>;
export type IssuedTaxSubmission = TaxSubmissionBase & Readonly<{ status: "issued"; issuedAt: Date; provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer; xmlStoredAt: Date | null }>;
export type RejectedTaxSubmission = TaxSubmissionBase & Readonly<{ status: "rejected"; rejectedAt: Date; issuedAt: Date | null; reason: RejectionReason; providerMessage: string | null; provider: ProviderRecord | null }>;
export type TaxSubmission = QueuedTaxSubmission | UnconfirmedTaxSubmission | IssuedTaxSubmission | RejectedTaxSubmission;

export type OrderLockStatus = Readonly<{ status: "issued" | "in_doubt" }>;
export type TaxSubmissionTransitionError = Readonly<{ code: "INVALID_TRANSITION"; message: string }>;
/** The next submission and the order lock to write: `null` releases the order. */
export type TaxSubmissionTransition = Readonly<{ submission: TaxSubmission; lock: OrderLockStatus | null }>;

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;

/** Every interval of the check schedule; the environment can override the defaults. */
export type Cadence = Readonly<{
  deliveryFastEveryMs: number; deliveryFastForMs: number; deliverySlowEveryMs: number;     // queued and unconfirmed: no end
  taxAuthorityFirstMs: number; taxAuthorityEveryMs: number; taxAuthorityUntilMs: number;
  xmlFastEveryMs: number; xmlFastForMs: number; xmlSlowEveryMs: number; xmlUntilMs: number;
}>;
export const defaultCadence: Cadence = {
  deliveryFastEveryMs: 5 * minute, deliveryFastForMs: 24 * hour, deliverySlowEveryMs: hour,
  taxAuthorityFirstMs: 10 * minute, taxAuthorityEveryMs: hour, taxAuthorityUntilMs: 72 * hour,
  xmlFastEveryMs: 5 * minute, xmlFastForMs: hour, xmlSlowEveryMs: hour, xmlUntilMs: 72 * hour,
};

export function isLive(submission: TaxSubmission): boolean {
  return submission.status !== "rejected";
}

/** `in_doubt` for queued and unconfirmed, `issued` for issued, none for rejected. */
export function lockFor(submission: TaxSubmission): OrderLockStatus | null {
  if (submission.status === "rejected") return null;
  return { status: submission.status === "issued" ? "issued" : "in_doubt" };
}

/** What the overdue rules read: the card row has no more than this. */
export type OverdueFacts = Readonly<{ status: TaxSubmission["status"]; nextCheckAt: Date | null; document: Readonly<{ requestedAt: Date }> }>;

/** A `queued` submission without a next check: Yoyos tried every send it allows (the handler's last retry) and stopped. No other path leaves a queued row without a due time. */
export function isSendGivenUp(submission: OverdueFacts): boolean {
  return submission.status === "queued" && submission.nextCheckAt === null;
}

/** True when the submission has no verdict yet and `now − requestedAt` reached the threshold, or Yoyos gave up sending it: the card warns the seller. */
export function isOverdue(submission: OverdueFacts, now: Date, overdueAfterMs: number): boolean {
  if (isSendGivenUp(submission)) return true;
  return (submission.status === "queued" || submission.status === "unconfirmed") && now.getTime() - submission.document.requestedAt.getTime() >= overdueAfterMs;
}

/** True when moving from `before` to `after` changes the order lock, so the write needs the order row. */
export function changesLock(before: TaxSubmission, after: TaxSubmission): boolean {
  return lockFor(before)?.status !== lockFor(after)?.status;
}

function after(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms);
}

/** Retry rule shared by the delivery and the XML fetch: `fastEvery` until `fastFor`, then `slowEvery`, `null` past `until` (no `until`: never). */
function retryAt(since: Date, now: Date, fastEvery: number, fastFor: number, slowEvery: number, until: number = Number.POSITIVE_INFINITY): Date | null {
  const next = after(now, now.getTime() - since.getTime() < fastFor ? fastEvery : slowEvery);
  return next.getTime() - since.getTime() > until ? null : next;
}

function earliest(dates: readonly (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((best, date) => date !== null && (best === null || date < best) ? date : best, null);
}

export function nextCheckAt(submission: TaxSubmission, now: Date, cadence: Cadence = defaultCadence): Date | null {
  switch (submission.status) {
    case "rejected": return null;
    // Every 5 minutes the first day, then hourly, with no end: the document is looked up (or sent) until there is a verdict.
    case "queued":
    case "unconfirmed": return retryAt(submission.document.requestedAt, now, cadence.deliveryFastEveryMs, cadence.deliveryFastForMs, cadence.deliverySlowEveryMs);
    case "issued": {
      const xml = submission.xmlStoredAt === null
        ? retryAt(submission.issuedAt, now, cadence.xmlFastEveryMs, cadence.xmlFastForMs, cadence.xmlSlowEveryMs, cadence.xmlUntilMs) : null;
      const first = after(submission.issuedAt, cadence.taxAuthorityFirstMs);
      const taxAuthorityNext = now < first ? first : after(now, cadence.taxAuthorityEveryMs);
      const taxAuthority = submission.taxAuthority.kind === "pending" && taxAuthorityNext.getTime() - submission.issuedAt.getTime() <= cadence.taxAuthorityUntilMs ? taxAuthorityNext : null;
      return earliest([xml, taxAuthority]);
    }
  }
}

export type NewTaxSubmission = Readonly<{ companyId: CompanyId; document: Omit<SubmittedDocument, "requestedAt" | "pdfSource"> }>;

/** A new document is stored queued, due at once (the row is the outbox), never sent, and prints Yoyos's own PDF. */
export function startTaxSubmission(input: NewTaxSubmission, requestedAt: Date): TaxSubmissionTransition {
  const submission: QueuedTaxSubmission = { saleDocumentId: input.document.id, companyId: input.companyId, document: { ...input.document, requestedAt, pdfSource: "own" },
    status: "queued", amountsCheck: null, nextCheckAt: requestedAt, lastSentAt: null, overdueLoggedAt: null, failureReason: null };
  return { submission, lock: lockFor(submission) };
}

function invalid(message: string): Result<never, TaxSubmissionTransitionError> {
  return err({ code: "INVALID_TRANSITION", message });
}

function transition(submission: TaxSubmission): Result<TaxSubmissionTransition, TaxSubmissionTransitionError> {
  return ok({ submission, lock: lockFor(submission) });
}

/** The fields every status shares, so a transition never carries the previous status's fields along. */
function baseOf(submission: TaxSubmission): TaxSubmissionBase {
  const { saleDocumentId, companyId, document, amountsCheck, lastSentAt, overdueLoggedAt } = submission;
  // The reason is not carried along: only a transition that ends without a verdict sets one.
  return { saleDocumentId, companyId, document, amountsCheck, nextCheckAt: null, lastSentAt, overdueLoggedAt, failureReason: null };
}

function withNextCheck<R extends TaxSubmission>(submission: R, now: Date, cadence: Cadence): R {
  return { ...submission, nextCheckAt: nextCheckAt(submission, now, cadence) };
}

/** queued or unconfirmed becomes issued: the provider answered a success, or a lookup found the document. */
export function issue(submission: TaxSubmission, input: Readonly<{ provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer }>, now: Date, cadence: Cadence = defaultCadence): Result<TaxSubmissionTransition, TaxSubmissionTransitionError> {
  if (submission.status !== "queued" && submission.status !== "unconfirmed") return invalid(`A ${submission.status} submission cannot be issued`);
  const issued: IssuedTaxSubmission = { ...baseOf(submission), status: "issued", issuedAt: now, provider: input.provider, taxAuthority: input.taxAuthority, xmlStoredAt: null };
  return transition(withNextCheck(issued, now, cadence));
}

/** queued or unconfirmed becomes rejected, or an issued submission that the tax authority rejected (`tax_authority_rejected`, which keeps the provider record). */
export function reject(submission: TaxSubmission, input: Readonly<{ reason: RejectionReason; providerMessage: string | null; provider?: ProviderRecord | null }>, now: Date): Result<TaxSubmissionTransition, TaxSubmissionTransitionError> {
  if (submission.status === "rejected") return invalid("A rejected submission accepts no transition");
  if (submission.status === "issued" && (input.reason !== "tax_authority_rejected" || submission.taxAuthority.kind !== "pending")) return invalid("Only an issued submission with the tax authority pending can be rejected by it");
  const provider = input.provider ?? (submission.status === "issued" ? submission.provider : null);
  return transition({ ...baseOf(submission), status: "rejected", rejectedAt: now, issuedAt: submission.status === "issued" ? submission.issuedAt : null, reason: input.reason, providerMessage: input.providerMessage, provider });
}

/** A tax authority answer on an issued submission that is not a rejection: it updates its answer and reschedules. */
export function applyTaxAuthorityAnswer(submission: TaxSubmission, taxAuthority: TaxAuthorityAnswer, now: Date, cadence: Cadence = defaultCadence): Result<TaxSubmissionTransition, TaxSubmissionTransitionError> {
  if (submission.status !== "issued") return invalid(`A ${submission.status} submission has no tax authority state`);
  return transition(withNextCheck({ ...submission, taxAuthority }, now, cadence));
}

/** What the XML step writes: the submission's transition and the amounts the document takes from the signed XML (the repository writes both in one transaction). */
export type XmlStoredTransition = TaxSubmissionTransition & Readonly<{ totals: TaxTotals }>;

/** The signed XML was stored: records the amounts check and returns the reconciled totals the document takes. */
export function recordXmlStored(submission: TaxSubmission, input: Readonly<{ totals: TaxTotals; amountsCheck: AmountsCheck }>, now: Date, cadence: Cadence = defaultCadence): Result<XmlStoredTransition, TaxSubmissionTransitionError> {
  if (submission.status !== "issued") return invalid(`A ${submission.status} submission has no XML`);
  const next = withNextCheck({ ...submission, xmlStoredAt: now, amountsCheck: input.amountsCheck }, now, cadence);
  return ok({ submission: next, lock: lockFor(next), totals: input.totals });
}

/** Schedules the next check after an inconclusive lookup, without changing the state. */
export function rescheduleCheck(submission: TaxSubmission, now: Date, cadence: Cadence = defaultCadence): TaxSubmission {
  return withNextCheck(submission, now, cadence);
}

/** What the provider answered to a send, as far as the transitions need it. The application's `SendOutcome` fits it. */
export type SendResult =
  | Readonly<{ outcome: "issued"; provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer }>
  | Readonly<{ outcome: "rejected"; reason: "provider_rejected" | "duplicate_number" | "tax_authority_rejected"; providerMessage: string | null; provider: ProviderRecord | null }>
  | Readonly<{ outcome: "token_refused" | "not_reached" | "unknown" }>;

/** The send starts: queued becomes unconfirmed with its send time, before any call. From here on «a send may have reached the provider». */
export function startSending(submission: TaxSubmission, now: Date): Result<UnconfirmedTaxSubmission, TaxSubmissionTransitionError> {
  if (submission.status !== "queued") return invalid(`A ${submission.status} submission cannot start sending`);
  return ok({ ...baseOf(submission), status: "unconfirmed", unconfirmedAt: now, lastSentAt: now, nextCheckAt: submission.nextCheckAt });
}

/**
 * The state after a send: the row `startSending` wrote moves to issued, rejected, back to queued (only when the request provably never reached the provider,
 * restoring the previous send time) or stays unconfirmed (no verdict, or «number already used» on a resend, which a lookup decides).
 */
export function applySendOutcome(sending: UnconfirmedTaxSubmission, outcome: SendResult, previousSentAt: Date | null, now: Date, cadence: Cadence = defaultCadence): Result<TaxSubmissionTransition, TaxSubmissionTransitionError> {
  switch (outcome.outcome) {
    case "issued": return issue(sending, { provider: outcome.provider, taxAuthority: outcome.taxAuthority }, now, cadence);
    case "rejected":
      if (outcome.reason === "duplicate_number" && previousSentAt !== null) return transition(withNextCheck(sending, now, cadence));
      return reject(sending, { reason: outcome.reason, providerMessage: outcome.providerMessage, provider: outcome.provider }, now);
    case "token_refused":
    case "not_reached": {
      const queued: QueuedTaxSubmission = { ...baseOf(sending), status: "queued", lastSentAt: previousSentAt, nextCheckAt: null };
      return transition(withNextCheck(queued, now, cadence));
    }
    case "unknown": return transition(withNextCheck(sending, now, cadence));
  }
}

/** An unconfirmed submission goes back to queued, due now, once the provider certainly does not have it: a «not found» at least `notFoundGraceMs` after the last send. */
export function requeue(submission: TaxSubmission, now: Date, notFoundGraceMs: number): Result<TaxSubmissionTransition, TaxSubmissionTransitionError> {
  if (submission.status !== "unconfirmed") return invalid(`A ${submission.status} submission cannot be requeued`);
  if (submission.lastSentAt !== null && now.getTime() - submission.lastSentAt.getTime() < notFoundGraceMs) return invalid("The last send is too recent to requeue");
  const queued: QueuedTaxSubmission = { ...baseOf(submission), status: "queued", nextCheckAt: now };
  return transition(queued);
}

/** Marks the 24-hour warning as logged, once. `noted` is true only the first time the threshold is reached by a queued or unconfirmed submission. */
export function noteOverdue(submission: TaxSubmission, now: Date, overdueAfterMs: number): Readonly<{ submission: TaxSubmission; noted: boolean }> {
  if (submission.overdueLoggedAt !== null || !isOverdue(submission, now, overdueAfterMs)) return { submission, noted: false };
  return { submission: { ...submission, overdueLoggedAt: now }, noted: true };
}
