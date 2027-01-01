import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { parseStoredContent } from "@core/src/features/automatic-replies/infrastructure/taking-content-row";
import type { SentReply } from "@core/src/features/automatic-replies/application/open-reply-reading";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

/** More than the reader's context keeps; the reading cuts to its own window. */
const maxSentReplies = 20;

export async function findSentReplies(chatId: ChatId, until: Date): Promise<Result<readonly SentReply[], Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.buyerReply.findMany({ where: { companyId, chatId, state: "sent", sentAt: { lte: until } }, orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
      take: maxSentReplies, select: { sentAt: true, text: true, purpose: true, content: true, externalMessageId: true } });
    const replies: SentReply[] = [];
    for (const { sentAt, text, purpose, content, externalMessageId } of rows) {
      const parsed = parseStoredContent(purpose, content);
      if (!parsed || !sentAt) {
        log.error({ event: "invalid_stored_buyer_reply", companyId, chatId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_buyer_reply");
        return err({ code: "INVALID_STORED_DATA", message: "Invalid stored reply" });
      }
      replies.push({ at: sentAt, text, externalMessageId, ...parsed });
    }
    return ok(replies);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_sent_replies", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_sent_replies");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the sent replies" });
  }
}

/** Enough to cover the echoes that can still move a pause. */
const maxOwnIds = 200;

/** The external ids of Yoyos's messages of the chat, whatever their state: one that failed after Meta accepted it still echoes as its own. */
export async function findOwnExternalIds(chatId: ChatId): Promise<Result<readonly string[], Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.buyerReply.findMany({ where: { companyId, chatId, externalMessageId: { not: null } }, orderBy: { createdAt: "desc" },
      take: maxOwnIds, select: { externalMessageId: true } });
    return ok(rows.flatMap((row) => row.externalMessageId ?? []));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_own_reply_ids", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_own_reply_ids");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the sent replies" });
  }
}
