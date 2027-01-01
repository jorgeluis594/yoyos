import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { ReplyReadingContext } from "@core/src/features/orders/application/reply-capabilities";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

type ReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** A sent reply, or a sent message of a taking (`purpose` not null). */
export type SentReply = Readonly<{ at: Date; text: string; externalMessageId: string | null }> & (
  | Readonly<{ purpose: null; content: ReplyContent }>
  | Readonly<{ purpose: TakingPurpose; content: TakingContent }>);

export type OpenReplyReadingDependencies = Readonly<{
  findSettings: (companyId: CompanyId) => Promise<Result<ReplySettings | null, ReadError>>;
  /** Null while the business does not have the feature. */
  findFeatureSwitchedOnAt: (companyId: CompanyId) => Promise<Result<Date | null, ReadError>>;
  /** The latest replies of the chat that were sent up to `until`, newest first. */
  findSentReplies: (chatId: ChatId, until: Date) => Promise<Result<readonly SentReply[], ReadError>>;
  hasMessageBetween: (chatId: ChatId, after: Date, before: Date, exceptExternalId: string | null) => Promise<Result<boolean, ReadError>>;
}>;

/** The numbered list of the last reply, while nobody wrote after it. */
async function lastListOf(last: SentReply | undefined, chatId: ChatId, receivedAt: Date, deps: OpenReplyReadingDependencies): Promise<Result<ReplyReadingContext["lastList"], ReadError>> {
  const question = last?.content.question;
  if (!last || question?.kind !== "which_product") return ok(null);
  const written = await deps.hasMessageBetween(chatId, last.at, receivedAt, last.externalMessageId);
  if (!written.success) return written;
  return ok(written.data ? null : { pendingId: question.pendingId, products: question.products });
}

/** Null unless the feature and «Atiende solo» are on and the message reached core after both were switched on. A business with the setting off pays one read. */
export async function openReplyReading(message: Readonly<{ companyId: CompanyId; chatId: ChatId; receivedAt: Date }>, deps: OpenReplyReadingDependencies):
  Promise<Result<ReplyReadingContext | null, ReadError>> {
  const settings = await deps.findSettings(message.companyId);
  if (!settings.success) return settings;
  const switchedOnAt = settings.data?.switchedOnAt;
  if (settings.data?.mode !== "attends" || !switchedOnAt || message.receivedAt < switchedOnAt) return ok(null);
  const feature = await deps.findFeatureSwitchedOnAt(message.companyId);
  if (!feature.success) return feature;
  if (!feature.data || message.receivedAt < feature.data) return ok(null);
  const replies = await deps.findSentReplies(message.chatId, message.receivedAt);
  if (!replies.success) return replies;
  const lastList = await lastListOf(replies.data[0], message.chatId, message.receivedAt, deps);
  if (!lastList.success) return lastList;
  return ok({ lastList: lastList.data, sentReplies: replies.data.map(({ at, text }) => ({ at, text })) });
}
