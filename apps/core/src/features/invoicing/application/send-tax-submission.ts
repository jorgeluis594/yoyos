import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import { applySendOutcome, changesLock, lockFor, noteOverdue, startSending, type Cadence, type IssuedTaxSubmission, type QueuedTaxSubmission, type SubmissionFailureReason, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { storeXml, type CheckTaxSubmissionDeps, type CheckSummary } from "@core/src/features/invoicing/application/check-tax-submission";
import type { InvoicingLog, NotSentStage, SendOutcome, UnconfirmedStage } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionProvider } from "@core/src/features/invoicing/application/tax-submission-provider";
import type { SaleDocumentStoreOps } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { NoteVerdict } from "@core/src/features/invoicing/application/note-verdict";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-tax-submission-xml";
import type { UnconfirmedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";

export type SendTrigger = "created" | "scheduled";
export type SendTaxSubmissionInput = Readonly<{ companyId: string; submission: QueuedTaxSubmission; trigger: SendTrigger }>;
export type SendTaxSubmissionError = PersistenceUnavailable | InvalidStoredData | Readonly<{ code: "SALE_DOCUMENT_NOT_FOUND"; message: string }>;

export type SendTaxSubmissionDeps = Pick<SaleDocumentStoreOps, "findTaxSubmission"> & Readonly<{
  /** queued → unconfirmed with `lastSentAt` and `unconfirmedAt`, in one conditional statement (`WHERE status = 'queued'`) that keeps the claim. False when the row is no longer queued. */
  markSending: (sending: UnconfirmedTaxSubmission) => Promise<Result<boolean, PersistenceUnavailable>>;
  sendTaxSubmission: TaxSubmissionProvider["send"];
  /** The verdict's transaction in the company's scope: lock 1000 / statement 1000 / timer 3000 ms. */
  transaction: <T>(companyId: string, work: () => Promise<Result<T, PersistenceUnavailable>>) => Promise<Result<T, PersistenceUnavailable>>;
  /** Waits for the order row up to the transaction's lock timeout (no `SKIP LOCKED`): the send holds a verdict the provider will not give again by a send. */
  lockOrderTaxSubmissionLock: (orderId: OrderId, options: Readonly<{ skipLocked: false }>) => Promise<Result<TaxSubmissionLock | null, PersistenceUnavailable | InvalidStoredData>>;
  setTaxSubmissionLock: (orderId: OrderId, lock: TaxSubmissionLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  saveCheckResult: CheckTaxSubmissionDeps["saveCheckResult"];
  noteVerdict: NoteVerdict;
  deferCheck: CheckTaxSubmissionDeps["deferCheck"];
  releaseClaim: CheckTaxSubmissionDeps["releaseClaim"];
  storeTaxSubmissionXml: (submission: IssuedTaxSubmission, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedTaxSubmission, XmlUnavailable>>;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ sendTimeoutMs: number; xmlFetchTimeoutMs: number; lockedDeferMs: number; overdueAfterMs: number }>;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

type Identity = Readonly<{ companyId: string; orderId: OrderId; saleDocumentId: string; kind: string; series: string; number: number }>;
type Written = "saved" | "moved";

const lockOf = (submission: TaxSubmission): TaxSubmissionLock | null => {
  const lock = lockFor(submission);
  return lock ? { saleDocumentId: submission.saleDocumentId, status: lock.status } : null;
};

/**
 * Sends one claimed `queued` document (section 5.2). The row becomes `unconfirmed` with its send time before the HTTP call, so from then on a lost verdict is looked up and
 * never resent. No transaction is open during the call; the verdict is written only for this send's row.
 */
export async function sendTaxSubmission(input: SendTaxSubmissionInput, signal: AbortSignal, deps: SendTaxSubmissionDeps): Promise<Result<CheckSummary, SendTaxSubmissionError>> {
  const { companyId, submission, trigger } = input;
  const previousSentAt = submission.lastSentAt;
  const identity: Identity = { companyId, orderId: submission.document.orderId, saleDocumentId: submission.saleDocumentId, kind: submission.document.kind, series: submission.document.series, number: submission.document.number };
  const loaded = await deps.findTaxSubmission(submission.saleDocumentId);
  if (!loaded.success) return loaded;
  if (!loaded.data) return err({ code: "SALE_DOCUMENT_NOT_FOUND", message: "TaxSubmission not found" });

  const now = deps.clock();
  const started = startSending(submission, now);
  if (!started.success) return skipped(submission, identity, trigger, deps);
  const sending = started.data;
  // A failure writing it sends nothing: the claim's lease ends and the row is due again as queued.
  const marked = await deps.markSending(sending);
  if (!marked.success) return marked;
  if (!marked.data) return skipped(submission, identity, trigger, deps);

  const sentAt = deps.clock();
  const outcome = await deps.sendTaxSubmission(companyId, loaded.data.document, AbortSignal.any([signal, deps.signalAfter(deps.limits.sendTimeoutMs)]));
  const providerDurationMs = deps.clock().getTime() - sentAt.getTime();
  const decided = deps.clock();
  const moved = applySendOutcome(sending, outcome, previousSentAt, decided, deps.cadence);
  if (!moved.success) {
    // Impossible by construction (the row is the one `startSending` wrote); the row stays unconfirmed and a lookup decides.
    deps.log.error({ event: "tax_submission_result_not_saved", ...identity, outcome: "invalid_transition", errorCode: moved.error.code, stage: "persistence" }, "tax_submission_result_not_saved");
    await deps.deferCheck(submission.saleDocumentId, new Date(decided.getTime() + deps.limits.lockedDeferMs));
    return ok({ submission: sending, kind: "deferred" });
  }
  const overdue = noteOverdue(withFailureReason(moved.data.submission, lastStage(outcome, previousSentAt)), decided, deps.limits.overdueAfterMs);
  const next = overdue.submission;

  const needsOrder = changesLock(sending, next);
  const written = await deps.transaction<Written>(companyId, async () => {
    if (needsOrder) {
      const locked = await deps.lockOrderTaxSubmissionLock(submission.document.orderId, { skipLocked: false });
      if (!locked.success) return locked as Result<never, PersistenceUnavailable>;
    }
    const saved = await deps.saveCheckResult({ submission: next, expected: ["unconfirmed"], sentAt: sending.lastSentAt }, { keepClaim: next.status === "issued" });
    if (!saved.success) return saved;
    if (!saved.data) return ok("moved");
    if (needsOrder) {
      const set = await deps.setTaxSubmissionLock(submission.document.orderId, lockOf(next));
      if (!set.success) return set;
    }
    const noted = await deps.noteVerdict(sending, next);
    if (!noted.success) return noted as Result<never, PersistenceUnavailable>;
    return ok("saved");
  });
  if (!written.success) {
    // The row is already unconfirmed, so the next pass looks it up and records the verdict. If even the deferral fails, the lease ends and it is looked up at its due time.
    deps.log.error({ event: "tax_submission_result_not_saved", ...identity, outcome: next.status, errorCode: written.error.code, stage: needsOrder ? "order_lock_timeout" : "persistence" }, "tax_submission_result_not_saved");
    await deps.deferCheck(submission.saleDocumentId, new Date(deps.clock().getTime() + deps.limits.lockedDeferMs));
    return ok({ submission: sending, kind: "deferred" });
  }
  if (written.data === "moved") return ok({ submission: sending, kind: "unchanged" });

  logOutcome(sending, next, outcome, previousSentAt, trigger, identity, providerDurationMs, deps);
  if (overdue.noted) {
    deps.log.error({ event: "tax_submission_overdue", ...identity, status: next.status, stage: "send", reason: lastStage(outcome, previousSentAt) ?? "no_verdict",
      ageMs: decided.getTime() - submission.document.requestedAt.getTime() }, "tax_submission_overdue");
  }
  if (next.status !== "issued") return ok({ submission: next, kind: next.status === "rejected" ? "resolved" : "updated" });

  const stored = await storeXml(next, deps, signal, { companyId, orderId: submission.document.orderId, saleDocumentId: submission.saleDocumentId }, "send");
  return ok({ submission: stored, kind: "resolved" });
}

function skipped(submission: QueuedTaxSubmission, identity: Identity, trigger: SendTrigger, deps: SendTaxSubmissionDeps): Result<CheckSummary, never> {
  deps.log.info({ event: "tax_submission_send_skipped", companyId: identity.companyId, saleDocumentId: identity.saleDocumentId, trigger, reason: "not_queued" }, "tax_submission_send_skipped");
  return ok({ submission, kind: "unchanged" });
}

/** What is stored for each stage of a send that gave no verdict. */
const failureReasons: Readonly<Record<UnconfirmedStage | NotSentStage, SubmissionFailureReason>> = {
  deadline: "no_response", connection_cut: "no_response", token_unreadable: "access_unreadable", http_status: "error_response", unreadable_body: "error_response",
  number_mismatch: "other_number", duplicate_on_resend: "number_taken", token_refused: "access_refused", unreadable_token: "access_unreadable", connection: "no_connection",
};

/** A send that left the document queued or unconfirmed keeps why; a verdict keeps none. */
function withFailureReason(submission: TaxSubmission, stage: UnconfirmedStage | NotSentStage | null): TaxSubmission {
  return (submission.status === "queued" || submission.status === "unconfirmed") && stage ? { ...submission, failureReason: failureReasons[stage] } : submission;
}

/** The stage the log names for a send that left the document queued or unconfirmed. */
function lastStage(outcome: SendOutcome, previousSentAt: Date | null): UnconfirmedStage | NotSentStage | null {
  switch (outcome.outcome) {
    case "unknown": return outcome.stage === "token_unreadable" ? "unreadable_token" : outcome.stage;
    case "not_reached": return outcome.stage;
    case "token_refused": return "token_refused";
    case "rejected": return outcome.reason === "duplicate_number" && previousSentAt !== null ? "duplicate_on_resend" : null;
    case "issued": return null;
  }
}

/** One log per outcome (section 13): never the token, the document, the buyer, the hash or the amounts. */
function logOutcome(sending: UnconfirmedTaxSubmission, next: TaxSubmission, outcome: SendOutcome, previousSentAt: Date | null, trigger: SendTrigger, identity: Identity, providerDurationMs: number, deps: SendTaxSubmissionDeps): void {
  const providerStatusCode = "providerStatusCode" in outcome ? outcome.providerStatusCode : null;
  if (next.status === "issued") {
    deps.log.info({ event: "tax_submission_issued", ...identity, trigger, result: "issued", taxAuthorityCode: next.taxAuthority.code, xmlStored: false, providerDurationMs,
      ageMs: deps.clock().getTime() - sending.document.requestedAt.getTime() }, "tax_submission_issued");
  } else if (next.status === "rejected") {
    deps.log.warn({ event: "tax_submission_rejected", ...identity, trigger, stage: "send", result: "rejected", reason: next.reason, providerStatusCode }, "tax_submission_rejected");
  } else if (next.status === "queued") {
    deps.log.warn({ event: "tax_submission_not_sent", ...identity, trigger, stage: lastStage(outcome, previousSentAt), result: "queued", providerStatusCode, providerDurationMs }, "tax_submission_not_sent");
  } else {
    deps.log.warn({ event: "tax_submission_unconfirmed", ...identity, trigger, stage: lastStage(outcome, previousSentAt), result: "unconfirmed", providerStatusCode, providerDurationMs }, "tax_submission_unconfirmed");
  }
}
