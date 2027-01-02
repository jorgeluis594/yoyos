import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import { isStopped, takingOf } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import type { OrderTaking, TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ListOption, TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { ReplyReadingContext, TakingContext } from "@core/src/features/orders/application/reply-capabilities";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";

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
  findUnfinishedTakings: (chatId: ChatId) => Promise<Result<readonly OrderTaking[], ReadError>>;
  /** What the rows of a list of this chat meant; null when the message is not one of its lists. */
  findListOptions: (chatId: ChatId, replyId: string) => Promise<Result<readonly ListOption[] | null, ReadError>>;
}>;

/** A row id `<replyId>:<position>`, the position counted from zero in the options of the list. */
const rowId = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,2})$/i;

async function chosenOf(chatId: ChatId, chosenOption: string | null, deps: OpenReplyReadingDependencies): Promise<Result<TakingContext["chosen"], ReadError>> {
  const row = chosenOption === null ? null : rowId.exec(chosenOption);
  if (!row) return ok(null);
  const options = await deps.findListOptions(chatId, row[1]!);
  if (!options.success) return options;
  const picked = options.data?.[Number(row[2])];
  return ok(picked ? { optionId: picked.optionId, agencyId: picked.agencyId, replyId: row[1]! } : null);
}

/** The numbered list of the last reply, while nobody wrote after it. */
async function lastListOf(last: SentReply | undefined, chatId: ChatId, receivedAt: Date, deps: OpenReplyReadingDependencies): Promise<Result<ReplyReadingContext["lastList"], ReadError>> {
  const question = last?.content.question;
  if (!last || question?.kind !== "which_product") return ok(null);
  const written = await deps.hasMessageBetween(chatId, last.at, receivedAt, last.externalMessageId);
  if (!written.success) return written;
  return ok(written.data ? null : { pendingId: question.pendingId, products: question.products });
}

/**
 * Null unless the feature and the option are on and the message reached core after both were switched on, and, with «Solo toma el pedido»,
 * unless an order is being taken in the chat. A business with the setting off pays one read.
 */
export async function openReplyReading(message: Readonly<{ companyId: CompanyId; chatId: ChatId; receivedAt: Date; chosenOption: string | null; openOrderId?: OrderId | null }>, deps: OpenReplyReadingDependencies):
  Promise<Result<ReplyReadingContext | null, ReadError>> {
  const settings = await deps.findSettings(message.companyId);
  if (!settings.success) return settings;
  const switchedOnAt = settings.data?.switchedOnAt;
  const mode = settings.data?.mode ?? "off";
  if (mode === "off" || !switchedOnAt || message.receivedAt < switchedOnAt) return ok(null);
  const feature = await deps.findFeatureSwitchedOnAt(message.companyId);
  if (!feature.success) return feature;
  if (!feature.data || message.receivedAt < feature.data) return ok(null);
  let taking: OrderTaking | null = null;
  if (mode === "takes_order") {
    const takings = await deps.findUnfinishedTakings(message.chatId);
    if (!takings.success) return takings;
    const live = takings.data.filter((one) => !isStopped(one, settings.data));
    // The one of the open order first; without one for it, as a message with no order.
    taking = takingOf(live, message.openOrderId ?? null) ?? takingOf(live, null);
    if (!taking) return ok(null);
  }
  const replies = await deps.findSentReplies(message.chatId, message.receivedAt);
  if (!replies.success) return replies;
  const lastList = await lastListOf(replies.data[0], message.chatId, message.receivedAt, deps);
  if (!lastList.success) return lastList;
  const context = { lastList: lastList.data, sentReplies: replies.data.map(({ at, text }) => ({ at, text })) };
  if (!taking) return ok({ ...context, taking: null });
  const chosen = await chosenOf(message.chatId, message.chosenOption, deps);
  if (!chosen.success) return chosen;
  const last = replies.data.find((reply) => reply.purpose !== null);
  return ok({ ...context, taking: { id: taking.id, orderId: taking.orderId, startedAt: taking.startedAt, asked: last?.purpose ? last.content.missing : [], chosen: chosen.data } });
}
