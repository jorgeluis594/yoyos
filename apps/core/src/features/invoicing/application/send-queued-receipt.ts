import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import { applySendOutcome, changesLock, lockFor, noteOverdue, startSending, type Cadence, type IssuedReceipt, type QueuedReceipt, type Receipt } from "@core/src/features/invoicing/domain/receipt";
import { storeXml, type CheckReceiptDeps, type CheckSummary } from "@core/src/features/invoicing/application/check-receipt";
import type { InvoicingLog, NotSentStage, SendOutcome, UnconfirmedStage } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import type { ReceiptStoreOps } from "@core/src/features/invoicing/application/receipt-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-receipt-xml";
import type { UnconfirmedReceipt } from "@core/src/features/invoicing/domain/receipt";

export type SendTrigger = "created" | "scheduled";
export type SendQueuedReceiptInput = Readonly<{ companyId: string; receipt: QueuedReceipt; trigger: SendTrigger }>;
export type SendQueuedReceiptError = PersistenceUnavailable | InvalidStoredData | Readonly<{ code: "RECEIPT_NOT_FOUND"; message: string }>;

export type SendQueuedReceiptDeps = Pick<ReceiptStoreOps, "findReceipt"> & Readonly<{
  /** queued → unconfirmed with `lastSentAt` and `unconfirmedAt`, in one conditional statement (`WHERE status = 'queued'`) that keeps the claim. False when the row is no longer queued. */
  markSending: (sending: UnconfirmedReceipt) => Promise<Result<boolean, PersistenceUnavailable>>;
  sendReceipt: ReceiptProvider["send"];
  /** The verdict's transaction in the company's scope: lock 1000 / statement 1000 / timer 3000 ms. */
  transaction: <T>(companyId: string, work: () => Promise<Result<T, PersistenceUnavailable>>) => Promise<Result<T, PersistenceUnavailable>>;
  /** Waits for the order row up to the transaction's lock timeout (no `SKIP LOCKED`): the send holds a verdict the provider will not give again by a send. */
  lockOrderReceiptLock: (orderId: OrderId, options: Readonly<{ skipLocked: false }>) => Promise<Result<ReceiptLock | null, PersistenceUnavailable | InvalidStoredData>>;
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
  saveCheckResult: CheckReceiptDeps["saveCheckResult"];
  deferCheck: CheckReceiptDeps["deferCheck"];
  releaseClaim: CheckReceiptDeps["releaseClaim"];
  storeReceiptXml: (receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ sendTimeoutMs: number; xmlFetchTimeoutMs: number; lockedDeferMs: number; overdueAfterMs: number }>;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

type Identity = Readonly<{ companyId: string; orderId: OrderId; receiptId: string; receiptKind: string; series: string; number: number }>;
type Written = "saved" | "moved";

const lockOf = (receipt: Receipt): ReceiptLock | null => {
  const lock = lockFor(receipt);
  return lock ? { receiptId: receipt.id, status: lock.status } : null;
};

/**
 * Sends one claimed `queued` document (section 5.2). The row becomes `unconfirmed` with its send time before the HTTP call, so from then on a lost verdict is looked up and
 * never resent. No transaction is open during the call; the verdict is written only for this send's row.
 */
export async function sendQueuedReceipt(input: SendQueuedReceiptInput, signal: AbortSignal, deps: SendQueuedReceiptDeps): Promise<Result<CheckSummary, SendQueuedReceiptError>> {
  const { companyId, receipt, trigger } = input;
  const previousSentAt = receipt.lastSentAt;
  const identity: Identity = { companyId, orderId: receipt.orderId, receiptId: receipt.id, receiptKind: receipt.receiptKind, series: receipt.series, number: receipt.number };
  const loaded = await deps.findReceipt(receipt.id);
  if (!loaded.success) return loaded;
  if (!loaded.data) return err({ code: "RECEIPT_NOT_FOUND", message: "Receipt not found" });

  const now = deps.clock();
  const started = startSending(receipt, now);
  if (!started.success) return skipped(receipt, identity, trigger, deps);
  const sending = started.data;
  // A failure writing it sends nothing: the claim's lease ends and the row is due again as queued.
  const marked = await deps.markSending(sending);
  if (!marked.success) return marked;
  if (!marked.data) return skipped(receipt, identity, trigger, deps);

  const sentAt = deps.clock();
  const outcome = await deps.sendReceipt(companyId, loaded.data.document, AbortSignal.any([signal, deps.signalAfter(deps.limits.sendTimeoutMs)]));
  const providerDurationMs = deps.clock().getTime() - sentAt.getTime();
  const decided = deps.clock();
  const moved = applySendOutcome(sending, outcome, previousSentAt, decided, deps.cadence);
  if (!moved.success) {
    // Impossible by construction (the row is the one `startSending` wrote); the row stays unconfirmed and a lookup decides.
    deps.log.error({ event: "electronic_receipt_result_not_saved", ...identity, outcome: "invalid_transition", errorCode: moved.error.code, stage: "persistence" }, "electronic_receipt_result_not_saved");
    await deps.deferCheck(receipt.id, new Date(decided.getTime() + deps.limits.lockedDeferMs));
    return ok({ receipt: sending, kind: "deferred" });
  }
  const overdue = noteOverdue(moved.data.receipt, decided, deps.limits.overdueAfterMs);
  const next = overdue.receipt;

  const needsOrder = changesLock(sending, next);
  const written = await deps.transaction<Written>(companyId, async () => {
    if (needsOrder) {
      const locked = await deps.lockOrderReceiptLock(receipt.orderId, { skipLocked: false });
      if (!locked.success) return locked as Result<never, PersistenceUnavailable>;
    }
    const saved = await deps.saveCheckResult({ receipt: next, expected: ["unconfirmed"], sentAt: sending.lastSentAt }, { keepClaim: next.status === "issued" });
    if (!saved.success) return saved;
    if (!saved.data) return ok("moved");
    if (needsOrder) {
      const set = await deps.setReceiptLock(receipt.orderId, lockOf(next));
      if (!set.success) return set;
    }
    return ok("saved");
  });
  if (!written.success) {
    // The row is already unconfirmed, so the next pass looks it up and records the verdict. If even the deferral fails, the lease ends and it is looked up at its due time.
    deps.log.error({ event: "electronic_receipt_result_not_saved", ...identity, outcome: next.status, errorCode: written.error.code, stage: needsOrder ? "order_lock_timeout" : "persistence" }, "electronic_receipt_result_not_saved");
    await deps.deferCheck(receipt.id, new Date(deps.clock().getTime() + deps.limits.lockedDeferMs));
    return ok({ receipt: sending, kind: "deferred" });
  }
  if (written.data === "moved") return ok({ receipt: sending, kind: "unchanged" });

  logOutcome(sending, next, outcome, previousSentAt, trigger, identity, providerDurationMs, deps);
  if (overdue.noted) {
    deps.log.error({ event: "electronic_receipt_overdue", ...identity, status: next.status, stage: "send", reason: lastStage(outcome, previousSentAt) ?? "no_verdict",
      ageMs: decided.getTime() - receipt.requestedAt.getTime() }, "electronic_receipt_overdue");
  }
  if (next.status !== "issued") return ok({ receipt: next, kind: next.status === "rejected" ? "resolved" : "updated" });

  const stored = await storeXml(next, deps, signal, { companyId, orderId: receipt.orderId, receiptId: receipt.id }, "send");
  return ok({ receipt: stored, kind: "resolved" });
}

function skipped(receipt: QueuedReceipt, identity: Identity, trigger: SendTrigger, deps: SendQueuedReceiptDeps): Result<CheckSummary, never> {
  deps.log.info({ event: "electronic_receipt_send_skipped", companyId: identity.companyId, receiptId: identity.receiptId, trigger, reason: "not_queued" }, "electronic_receipt_send_skipped");
  return ok({ receipt, kind: "unchanged" });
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
function logOutcome(sending: UnconfirmedReceipt, next: Receipt, outcome: SendOutcome, previousSentAt: Date | null, trigger: SendTrigger, identity: Identity, providerDurationMs: number, deps: SendQueuedReceiptDeps): void {
  const providerStatusCode = "providerStatusCode" in outcome ? outcome.providerStatusCode : null;
  if (next.status === "issued") {
    deps.log.info({ event: "electronic_receipt_issued", ...identity, trigger, result: "issued", taxAuthorityCode: next.taxAuthority.code, xmlStored: false, providerDurationMs,
      ageMs: deps.clock().getTime() - sending.requestedAt.getTime() }, "electronic_receipt_issued");
  } else if (next.status === "rejected") {
    deps.log.warn({ event: "electronic_receipt_rejected", ...identity, trigger, stage: "send", result: "rejected", reason: next.reason, providerStatusCode }, "electronic_receipt_rejected");
  } else if (next.status === "queued") {
    deps.log.warn({ event: "electronic_receipt_not_sent", ...identity, trigger, stage: lastStage(outcome, previousSentAt), result: "queued", providerStatusCode, providerDurationMs }, "electronic_receipt_not_sent");
  } else {
    deps.log.warn({ event: "electronic_receipt_unconfirmed", ...identity, trigger, stage: lastStage(outcome, previousSentAt), result: "unconfirmed", providerStatusCode, providerDurationMs }, "electronic_receipt_unconfirmed");
  }
}
