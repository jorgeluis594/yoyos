import { randomUUID } from "node:crypto";
import type { CompanyId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import {
  changeReplySettings, getReplySettings, type ChangeReplySettingsInput, type ReplySettingsAccess, type ReplySettingsDependencies,
} from "@core/src/features/automatic-replies/application/reply-settings";
import type { ReplySender } from "@core/src/features/automatic-replies/application/reply-sender";
import { providerReplySender } from "@core/src/features/automatic-replies/infrastructure/provider-reply-sender";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/published-team-notice";
import { applyMessageStatus } from "@core/src/features/automatic-replies/application/apply-message-status";
import type { ApplyMessageStatus } from "@core/src/features/messaging-connection/application/record-message-status";
import { settingsInForce } from "@core/src/features/automatic-replies/domain/reply-settings";
import { findReplySettings, saveReplyKeyword, saveReplyMode, saveReplyPause, wakeReplyTurns } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
import { catalogStorefront } from "@core/src/features/catalog";
import type { CompanyId as CatalogCompanyId } from "@core/src/features/catalog/application/catalog-settings";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { lockContact } from "@core/src/features/contacts";
import { automaticRepliesFeature, findFeatureSwitchedOnAt } from "@core/src/features/business-features/composition";
import { messagingHadNumber } from "@core/src/features/messaging-connection/sending-composition";
import { findLastBuyerMessage, findLastIncomingMessageId, findLastSellerMessageTime, findOutgoingMessagesSince, findRecentChatMessages, hasMessageBetween, recordChatActivity } from "@core/src/features/chats/composition";
import { readChatAttendance as readAttendance } from "@core/src/features/automatic-replies/application/read-chat-attendance";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { findChatReplies } from "@core/src/features/automatic-replies/application/find-chat-replies";
import { openReplyReading } from "@core/src/features/automatic-replies/application/open-reply-reading";
import "@core/src/features/automatic-replies/application/events";
import { findReplies } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
import { advanceChatReplies, giveUpOnChat, type AdvanceChat, type AdvanceChatRepliesDependencies, type AdvanceContext } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import { confirmReplySent, type ConfirmReplySentInput } from "@core/src/features/automatic-replies/application/confirm-reply-sent";
import { republishDueReplies, type RepublishDueRepliesDependencies } from "@core/src/features/automatic-replies/application/republish-due-replies";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import { composeReplyText, type WriteReply } from "@core/src/features/automatic-replies/application/write-reply";
import { findCatalogTerms } from "@core/src/features/automatic-replies/infrastructure/catalog-terms";
import { findChatTurns, findLastBuyerLanguage, findLastTurn, findListOptions, findOpenTurnRefs, findReplyById, findReplyOfMessage, findReplyOfStatus, findSavedAnswerMark, findSavedReply, findSavedReplyMark, findUnclaimedNotices,
  failReply as failStoredReply, findReplyChatId, listCompaniesWithDueTurns, markReceipt, markSendStarted, moveTurns, rewriteReply, saveReply, settleReply as settleStoredReply, takeDueChats } from "@core/src/features/automatic-replies/infrastructure/reply-repository";
import { replyWriterFromEnv } from "@core/src/features/automatic-replies/infrastructure/writer/create-writer";
import { fixedReplyText } from "@core/src/features/automatic-replies/presentation/reply-texts";
import { formatAmount } from "@core/src/shared/presentation/format-amount";
import { findOwnExternalIds, findSentReplies } from "@core/src/features/automatic-replies/infrastructure/sent-reply-repository";
import { findUnsentTeamNotices } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import { recordTurn } from "@core/src/features/automatic-replies/infrastructure/turn-repository";
import { advanceOrderTaking, giveUpOnTaking, type AdvanceOrderTakingDependencies } from "@core/src/features/automatic-replies/application/taking/advance-order-taking";
import { takingHead, takingMessage, takingTail, takingText } from "@core/src/features/automatic-replies/presentation/taking-texts";
import { composeTakingText, type TakingTexts } from "@core/src/features/automatic-replies/application/taking/compose-taking-text";
import type { TakingCapabilities } from "@core/src/features/automatic-replies/application/taking/taking-capabilities";
import { attachOrder } from "@core/src/features/automatic-replies/application/taking/attach-order";
import { readSellerMessage } from "@core/src/features/automatic-replies/application/taking/read-seller-message";
import { recordTaking } from "@core/src/features/automatic-replies/application/taking/record-taking";
import type { OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { cancelUnstartedMessages, findOwnMessages, findSavedTakingReply, findTakingOfOrder, findTakingsOfChat, findUnfinishedTakings, hasSentSince,
  findTakingMessages, insertTaking, markFirstSent, rewriteTakingReply, saveTakingReply, takeDueTakings, updateTaking } from "@core/src/features/automatic-replies/infrastructure/taking-repository";
import type { AttachOrder, ReplyCapabilities, SellerOrderPorts } from "@core/src/features/orders/application/reply-capabilities";
import type { CompanyId as OrderCompanyId } from "@core/src/features/orders/domain/order";

/** What every reader of the settings gets: what is saved and, for «Atiende solo», whether the business has it. Needs the company context. */
async function findSettingsInForce(companyId: CompanyId) {
  const saved = await findReplySettings(companyId);
  if (!saved.success) return saved;
  const since = saved.data?.mode === "attends" ? await findAttendsSince(companyId) : ok(null);
  return since.success ? ok(settingsInForce(saved.data, since.data)) : since;
}

const findAttendsSince = (companyId: CompanyId) => findFeatureSwitchedOnAt(companyId, automaticRepliesFeature);

/** Raises the chat of a reply in the inbox to the time its message is shown at. It never touches the read mark. */
async function raiseChatOfReply(replyId: BuyerReplyId, at: Date) {
  const chat = await findReplyChatId(replyId);
  if (!chat.success) return chat;
  return chat.data ? recordChatActivity(chat.data, { at, unread: 0, readAt: null }) : ok(null);
}

/** Settles a reply and, when it left or may have left or failed to, raises its chat in the inbox, in one transaction. */
const settleReply: typeof settleStoredReply = (replyId, from, status, at) => withinTransaction(async () => {
  const moved = await settleStoredReply(replyId, from, status, at);
  if (!moved.success || !moved.data || status.kind === "saved" || status.kind === "cancelled") return moved;
  const raised = await raiseChatOfReply(replyId, status.kind === "sent" ? status.at : at);
  return raised.success ? moved : raised;
});

/** A message reported as never delivered moves to the time of the report, so its chat goes up too. */
const failReply: typeof failStoredReply = (replyId, from, reason, at) => withinTransaction(async () => {
  const moved = await failStoredReply(replyId, from, reason, at);
  if (!moved.success || !moved.data) return moved;
  const raised = await raiseChatOfReply(replyId, at);
  return raised.success ? moved : raised;
});

/** Whether Yoyos can still write in the chat by itself. Needs the company context. */
export const readChatAttendance = (chatId: string) => readAttendance(chatId as ChatId, {
  findSettings: () => findSettingsInForce(getCompanyId() as CompanyId),
  findUnfinishedTakings, findOwnExternalIds, findLastSellerMessageTime,
  clock: () => new Date(),
});

/** Each task of the feature adds its own exports here. */
export { providerReplySender } from "@core/src/features/automatic-replies/infrastructure/provider-reply-sender";
export { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
export { planReply, noticeWithoutReply } from "@core/src/features/automatic-replies/domain/plan-reply";
export { fixedReplyText };
export { publishTeamNoticeDue, publishTeamNoticesThrough } from "@core/src/features/automatic-replies/infrastructure/published-team-notice";
export { composeReplyText };
export { replyWriterFromEnv };

const takingClock = () => new Date();
const takingTexts: TakingTexts = { head: takingHead, tail: takingTail, text: takingText, message: takingMessage };

/** Gives a new order to the taking of the chat that has none; inside the caller's transaction, with the chat's contact locked. */
export const attachTakingOrder: AttachOrder = (chatId, orderId) => attachOrder(chatId, orderId, { findUnfinishedTakings, findTakingOfOrder, updateTaking, clock: takingClock });

/** What `orders` is given to read a message with automatic replies, and what it gives back for the handover. */
export function createReplyReadingCapabilities(orderPorts: SellerOrderPorts): ReplyCapabilities {
  return {
    openReplyReading: (message) => openReplyReading({ ...message, companyId: getCompanyId() as OrderCompanyId }, {
      findSettings: findSettingsInForce,
      findSentReplies,
      hasMessageBetween,
      findUnfinishedTakings,
      findListOptions,
    }),
    recordTurn,
    onSellerMessage: (message, signal) => readSellerMessage(message, {
      ...orderPorts,
      findSettings: findSettingsInForce,
      connectionState: providerReplySender.connectionState,
      findUnfinishedTakings, findTakingOfOrder, findTakingsOfChat, findOwnMessages,
      findRecentChat: findRecentChatMessages,
      findLastBuyerMessage, insertTaking, updateTaking, cancelUnstartedMessages, hasSentSince,
      recordTeamNotice,
      transaction: (work) => withinTransaction(work),
      lockContact: async (contactId) => {
        const locked = await lockContact(contactId);
        return locked.success ? locked : err({ code: "PERSISTENCE_UNAVAILABLE", message: locked.error.message });
      },
      clock: takingClock,
      log,
    }, signal),
    recordTaking: (input) => recordTaking(input, { findUnfinishedTakings, updateTaking, recordTurn, clock: takingClock }),
    attachOrder: attachTakingOrder,
    markCaptureWithoutOrder: async (takingId, at) => {
      const marked = await updateTaking(takingId as OrderTakingId, { captureWithoutOrderAt: at });
      return marked.success ? ok(null) : marked;
    },
  };
}

async function findStoreSubdomain(companyId: CompanyId) {
  const storefront = await catalogStorefront.describe(companyId as string as CatalogCompanyId);
  if (!storefront.success) return err(storefront.error);
  return ok(storefront.data.catalog.kind === "hidden_without_link" ? null : storefront.data.catalog.subdomain);
}

const dependencies = (companyId: CompanyId, connectionState: ReplySender["connectionState"]): ReplySettingsDependencies => ({
  findSettings: () => findReplySettings(companyId),
  saveMode: (mode, switchedOnAt, keyword) => saveReplyMode(companyId, mode, switchedOnAt, keyword),
  saveKeyword: (keyword) => saveReplyKeyword(companyId, keyword),
  savePause: (minutes) => saveReplyPause(companyId, minutes),
  connectionState,
  hadNumber: async (id) => {
    const had = await messagingHadNumber(id);
    return had.success ? had : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: had.error.message });
  },
  findAttendsSince: () => findAttendsSince(companyId),
  findStoreSubdomain: () => findStoreSubdomain(companyId),
  wakeTurns: (at) => wakeReplyTurns(companyId, at),
  clock: () => new Date(),
});

/** Both calls need the company context (withTenantIsolation). */
export function createReplySettings(sender: Pick<ReplySender, "connectionState">) {
  return {
    get: (access: ReplySettingsAccess) => getReplySettings(access, dependencies(access.companyId, sender.connectionState)),
    change: async (input: ChangeReplySettingsInput, access: ReplySettingsAccess) => {
      const result = await withinTransaction(() => changeReplySettings(input, access, dependencies(access.companyId, sender.connectionState)));
      if (result.success) log.info({ event: "automatic_replies_setting_changed", companyId: access.companyId, userId: access.userId,
        change: input.kind, mode: result.data.mode, pauseMinutes: result.data.pauseMinutes }, "automatic_replies_setting_changed");
      else log.debug({ event: "automatic_replies_setting_refused", companyId: access.companyId, userId: access.userId,
        errorCode: result.error.code }, "automatic_replies_setting_refused");
      return result;
    },
  };
}

export type ReplySettingsOperations = ReturnType<typeof createReplySettings>;

export const replySettings: ReplySettingsOperations = createReplySettings(providerReplySender);

export { findAskedByYoyos } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
export const automaticReplies = {
  findChatReplies: (messageIds: readonly ChatMessageId[]) => findChatReplies(messageIds, { findReplies }),
};

/** Built when the process starts, so a wrong configuration of the writer stops the start. */
const configuredWriter = replyWriterFromEnv(process.env);

/** What the replies need of `orders` and of the event bus, both given by the composition root so that neither imports the other. */
export type ChatRepliesCapabilities = Pick<AdvanceChatRepliesDependencies, "readReplyState" | "settleNotice" | "findUndecidedNotices" | "recordReplyLink" | "publishNotice">
  & Readonly<{ taking: TakingCapabilities }>;

export type ChatRepliesPorts = Readonly<{ sender: ReplySender; writeReply?: WriteReply; clock?: () => Date; signalAfter?: (ms: number) => AbortSignal }>;

/** Every operation runs in the context of the company it names. */
export function createChatReplies(capabilities: ChatRepliesCapabilities, ports: ChatRepliesPorts) {
  const { sender, writeReply = configuredWriter, clock = () => new Date(), signalAfter = (ms: number) => AbortSignal.timeout(ms) } = ports;
  const { taking, ...replyCapabilities } = capabilities;
  const dependencies: AdvanceChatRepliesDependencies = {
    ...replyCapabilities,
    transaction: (work) => withinTransaction(work),
    lockContact,
    findChatTurns, findSavedReply, findReplyOfMessage, saveReply, rewriteReply, markSendStarted, settleReply, moveTurns, findUnclaimedNotices,
    findSavedReplyMark, findOpenTurnRefs, findLastBuyerLanguage,
    findSettings: findSettingsInForce,
    findSentReplies,
    findOwnExternalIds,
    findLastSellerMessageTime,
    findLastBuyerMessage,
    findRecentChat: async (chatId, before) => {
      const recent = await findRecentChatMessages({ chatId, anchor: before.at, messageId: before.messageId, limit: 10, windowHours: 24 });
      if (!recent.success) return recent;
      return ok([...recent.data].reverse().flatMap(({ direction, text, caption, sentAt }) => {
        const said = text ?? caption;
        return said ? [{ from: direction === "incoming" ? "buyer" as const : "store" as const, text: said, at: sentAt }] : [];
      }));
    },
    composeText: (input, signal) => composeReplyText(input, { writeReply,
      findCatalogTerms: (companyId, text) => findCatalogTerms(companyId, text, signal), fallbackText: fixedReplyText, formatAmount }, signal),
    fixedText: fixedReplyText,
    sender,
    newReplyId: () => randomUUID() as BuyerReplyId,
    clock,
    signalAfter,
    log,
  };
  const takingDependencies: AdvanceOrderTakingDependencies = { ...dependencies, capabilities: taking, findUnfinishedTakings, findSavedTakingReply, updateTaking,
    takingTexts, findOwnMessages, findOutgoingMessagesSince, findLastIncomingMessageId,
    findSavedAnswerMark, findLastTurn, findTakingMessages, findReplyById, markFirstSent, saveTakingReply, rewriteTakingReply, recordTeamNotice,
    composeTakingText: (input, signal) => composeTakingText(input, { writeReply,
      findCatalogTerms: (companyId, text) => findCatalogTerms(companyId, text, signal), formatAmount, texts: takingTexts }, signal) };
  return {
    advanceTaking: (input: AdvanceChat, context: AdvanceContext) => withTenantIsolation(input.companyId, () => advanceOrderTaking(input, takingDependencies, context)),
    advance: (input: AdvanceChat, context: AdvanceContext) => withTenantIsolation(input.companyId, () => advanceChatReplies(input, dependencies, context)),
    giveUp: (input: AdvanceChat, errorCode: string) => withTenantIsolation(input.companyId, async () => {
      const taken = await giveUpOnTaking(input, takingDependencies);
      return taken.success ? giveUpOnChat(input, dependencies, errorCode) : taken;
    }),
    /** For the official connection: a reply in doubt did leave. */
    confirmSent: (input: ConfirmReplySentInput) => withTenantIsolation(input.companyId, () =>
      confirmReplySent(input, { transaction: dependencies.transaction, lockContact, settleReply, findReplyById })),
  };
}

export type ChatReplies = ReturnType<typeof createChatReplies>;

/** The publishers are given by the caller: importing the event bus here would close a cycle. */
export function republishConfiguredDueReplies(signal: AbortSignal, publishReplyDue: RepublishDueRepliesDependencies["publishReplyDue"],
  publishTeamNoticeDue: RepublishDueRepliesDependencies["publishTeamNoticeDue"], clock: () => Date = () => new Date()) {
  return republishDueReplies(signal, { listCompaniesWithDueTurns, withTenant: (companyId, work) => withTenantIsolation(companyId, work),
    takeDueChats, takeDueTakings, publishReplyDue, findUnsentTeamNotices, publishTeamNoticeDue, clock, log });
}

/** What the provider told later about a message of Yoyos, applied to it. Runs inside the caller's transaction and company context. */
export const applyConfiguredMessageStatus: ApplyMessageStatus = (status, failed) => applyMessageStatus(status, failed,
  { lockContact, settleReply, clock: () => new Date(), findReplyOfStatus, markReceipt, failReply, recordTeamNotice });
export { recordTeamNotice };
