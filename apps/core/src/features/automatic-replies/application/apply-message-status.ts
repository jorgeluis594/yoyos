import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AdvanceChatRepliesDependencies, AdvanceFailure, ReplyRecord } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import { canMoveReply } from "@core/src/features/automatic-replies/domain/reply-status";
import type { ApplyMessageStatus, FailedReason } from "@core/src/features/messaging-connection/application/record-message-status";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

export type ApplyMessageStatusDependencies = Pick<AdvanceChatRepliesDependencies, "lockContact" | "settleReply" | "clock"> & Readonly<{
  /** By the reference sent with the message, or else by the provider's identifier. `delivered`: it reached the buyer's phone. */
  findReplyOfStatus: (reference: string | null, externalMessageId: string) =>
    Promise<Result<Readonly<{ reply: ReplyRecord; delivered: boolean }> | null, AdvanceFailure>>;
  /** Sets the date only if it had none, on a sent message. */
  markReceipt: (replyId: BuyerReplyId, receipt: "delivered" | "read", at: Date) => Promise<Result<null, AdvanceFailure>>;
  /** Moves a sent or doubtful message to not sent; answers where its notice opens, or `null` when it had already moved. */
  failReply: (replyId: BuyerReplyId, from: "sent" | "in_doubt", reason: FailedReason, at: Date) =>
    Promise<Result<Readonly<{ orderId: TeamNotice["orderId"]; messageId: TeamNotice["messageId"]; closing: boolean }> | null, AdvanceFailure>>;
  recordTeamNotice: (notice: TeamNotice) => Promise<Result<unknown, AdvanceFailure>>;
}>;

async function locked(status: MessageStatus, deps: ApplyMessageStatusDependencies): ReturnType<ApplyMessageStatusDependencies["findReplyOfStatus"]> {
  const seen = await deps.findReplyOfStatus(status.reference, status.externalMessageId);
  if (!seen.success || !seen.data) return seen;
  const lock = await deps.lockContact(seen.data.reply.contactId);
  return lock.success ? deps.findReplyOfStatus(status.reference, status.externalMessageId) : lock;
}

/**
 * What the provider told later about a message of Yoyos. Statuses repeat and arrive in any order, so each only moves the message forward:
 * a doubtful one that left becomes sent, and one that never arrived becomes not sent, once.
 */
export async function applyMessageStatus(status: MessageStatus, failed: Parameters<ApplyMessageStatus>[1], deps: ApplyMessageStatusDependencies):
  ReturnType<ApplyMessageStatus> {
  const found = await locked(status, deps);
  if (!found.success) return found;
  if (!found.data) return ok("ignored");
  const { reply, delivered } = found.data;
  const state = reply.status.kind;
  // The send that is out settles it in milliseconds.
  if (state === "saved") return ok(reply.sendStartedAt ? "not_ready" : "ignored");
  if (state !== "sent" && state !== "in_doubt") return ok("ignored");
  const now = deps.clock();

  if (status.kind !== "failed") {
    if (state === "in_doubt" && canMoveReply(reply.status, "sent")) {
      const moved = await deps.settleReply(reply.id, { state: "in_doubt", sendStartedAt: reply.sendStartedAt },
        { kind: "sent", at: now, externalMessageId: status.externalMessageId }, now);
      if (!moved.success) return moved;
    }
    if (status.kind !== "sent") {
      const marked = await deps.markReceipt(reply.id, status.kind, status.at);
      if (!marked.success) return marked;
    }
    return ok("applied");
  }

  // Without a committed start it never left; once it reached the phone, a failure says nothing new.
  if (delivered || !reply.sendStartedAt || !canMoveReply(reply.status, "not_sent")) return ok("ignored");
  const reason = await failed(reply.sendStartedAt);
  if (!reason.success) return err(reason.error);
  const moved = await deps.failReply(reply.id, state, reason.data, now);
  if (!moved.success) return moved;
  // The chat is locked, so the row cannot have moved; an error undoes what was given back.
  if (!moved.data) return err({ code: "INVALID_REPLY_STATE", message: "The message changed while its failure was applied" });
  const { orderId, messageId, closing } = moved.data;
  const told = await deps.recordTeamNotice({ kind: closing ? "closing_not_sent" : "message_not_sent", data: {}, orderId, messageId, dedupeKey: `not_sent:${reply.id}` });
  return told.success ? ok("applied") : told;
}
