import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { AdvanceChatRepliesDependencies, AdvanceFailure, ReplyRecord } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import { canMoveReply } from "@core/src/features/automatic-replies/domain/reply-status";

export type ConfirmReplySentInput = Readonly<{ companyId: CompanyId; replyId: BuyerReplyId; externalMessageId: string; at: Date }>;
export type ConfirmReplySentDependencies = Pick<AdvanceChatRepliesDependencies, "transaction" | "settleReply"> & Readonly<{
  findReplyById: (replyId: BuyerReplyId) => Promise<Result<ReplyRecord | null, AdvanceFailure>>;
}>;

/**
 * A reply in doubt turns out to have left: only the official connection, which sends `replyId` as its own reference and gets it back, calls
 * this. A second confirmation of the same message changes nothing.
 */
export async function confirmReplySent(input: ConfirmReplySentInput, deps: ConfirmReplySentDependencies): Promise<Result<null, AdvanceFailure>> {
  return deps.transaction(async (): Promise<Result<null, AdvanceFailure>> => {
    const reply = await deps.findReplyById(input.replyId);
    if (!reply.success) return reply;
    if (!reply.data) return err({ code: "REPLY_NOT_FOUND", message: "The reply does not exist" });
    const { status, messageId } = reply.data;
    if (status.kind === "sent" && status.externalMessageId === input.externalMessageId) return ok(null);
    if (!canMoveReply(status, "sent") || status.kind !== "in_doubt") return err({ code: "INVALID_REPLY_STATE", message: "Only a reply in doubt can be confirmed" });
    const moved = await deps.settleReply(messageId, "in_doubt", { kind: "sent", at: input.at, externalMessageId: input.externalMessageId }, input.at);
    return moved.success ? ok(null) : moved;
  });
}
