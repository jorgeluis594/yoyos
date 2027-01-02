import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { replySendDeadlineMs } from "@core/src/features/automatic-replies/application/policy";
import type { BuyerReplyId, ReplySender, SendOutcome } from "@core/src/features/automatic-replies/application/reply-sender";
import type { AfterLimit, OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { Logger } from "@core/src/features/automatic-replies/application/reply-log";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

/** A saved message whose send was claimed at `mark`. */
export type ClaimedMessage = Readonly<{
  companyId: CompanyId; replyId: BuyerReplyId; chatId: ChatId; message: OutgoingMessage; mark: Date; afterLimit?: AfterLimit;
}>;

export type DeliverReplyDependencies = Readonly<{
  sender: Pick<ReplySender, "send">;
  signalAfter: (ms: number) => AbortSignal;
  /** Gives the claim back: false when the message is no longer this run's. */
  release: () => Promise<Result<boolean, Readonly<{ code: string; message: string }>>>;
  log: Logger;
}>;

/** The exit towards the buyer, with no transaction open. Whatever cannot be told apart from a message that left is in doubt. */
async function send({ mark, ...claimed }: ClaimedMessage, deps: DeliverReplyDependencies, signal: AbortSignal): Promise<SendOutcome> {
  const deadline = AbortSignal.any([signal, deps.signalAfter(replySendDeadlineMs)]);
  // The job was stopped before the call: certainly nothing left.
  if (deadline.aborted) return { kind: "not_sent", reason: "other", retryable: true };
  let abort: (() => void) | undefined;
  const expired = new Promise<SendOutcome>((resolve) => {
    abort = () => resolve({ kind: "in_doubt" });
    deadline.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([deps.sender.send({ ...claimed, startedAt: mark }, deadline), expired]);
  } catch (cause) {
    deps.log.error({ event: "buyer_reply_send_failed", companyId: claimed.companyId, replyId: claimed.replyId, err: cause }, "buyer_reply_send_failed");
    return { kind: "in_doubt" };
  } finally {
    if (abort) deadline.removeEventListener("abort", abort);
  }
}

/**
 * Sends a claimed message. A refusal that may pass gives the claim back and fails the job so it is retried; `lost` when another run took
 * the message meanwhile. Any other outcome is the caller's to settle.
 */
export async function deliverReply(claimed: ClaimedMessage, context: Readonly<{ signal: AbortSignal; lastAttempt: boolean }>,
  deps: DeliverReplyDependencies): Promise<Result<SendOutcome | "lost", Readonly<{ code: string; message: string }>>> {
  const outcome = await send(claimed, deps, context.signal);
  if (outcome.kind !== "not_sent" || !outcome.retryable || context.lastAttempt) return ok(outcome);
  const released = await deps.release();
  if (!released.success) return released;
  return released.data ? err({ code: "REPLY_NOT_SENT_YET", message: "The reply was refused for now and is retried" }) : ok("lost");
}
