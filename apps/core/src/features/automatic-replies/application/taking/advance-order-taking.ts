import { isDeepStrictEqual } from "node:util";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { publishDecidedNotices, type AdvanceChat, type AdvanceChatRepliesDependencies, type AdvanceContext, type AdvanceFailure, type ReplyRecord } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import { deliverReply } from "@core/src/features/automatic-replies/application/deliver-reply";
import { replyRedeliveryMs } from "@core/src/features/automatic-replies/application/policy";
import type { BuyerReplyId, SendOutcome } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ChatLine, ReplyText } from "@core/src/features/automatic-replies/application/write-reply";
import type { ComposeTakingTextInput, TakingTexts } from "@core/src/features/automatic-replies/application/taking/compose-taking-text";
import { takeFacts, wasConfirmedByHand, withoutSaved, type TakeFactsDependencies, type TakingFacts, type TakingQuotes } from "@core/src/features/automatic-replies/application/taking/take-facts";
import type { SavedTakingReply, TakingPatch } from "@core/src/features/automatic-replies/application/taking/taking-store";
import { noticeDuringTaking } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import type { OrderTaking, OrderTakingId, TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { closingNotices, planTaking, type PlannedTaking } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { shownOffers } from "@core/src/features/automatic-replies/domain/taking/option-list";
import { isOwnMessage, ownCopyMinutes, type OwnMessage } from "@core/src/features/automatic-replies/domain/taking/own-message";
import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ListOption, TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import { isInProgress, isStopped, takingStateOf } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

type Done<T = null> = Promise<Result<T, AdvanceFailure>>;

export type TakingReplyInput = Readonly<{
  id: BuyerReplyId; takingId: OrderTakingId; chatId: ChatId; purpose: TakingPurpose; content: TakingContent; options: readonly ListOption[] | null;
  text: string; writtenBy: ReplyText["writtenBy"];
}>;

export type AdvanceOrderTakingDependencies = Pick<AdvanceChatRepliesDependencies,
  "transaction" | "lockContact" | "findSettings" | "settleReply" | "recordReplyLink" | "findOpenTurnRefs" | "readReplyState"
  | "findUndecidedNotices" | "settleNotice" | "moveTurns" | "findUnclaimedNotices" | "publishNotice" | "findLastBuyerLanguage" | "findLastBuyerMessage"
  | "findRecentChat" | "findChatTurns" | "markSendStarted" | "sender" | "newReplyId"
  | "clock" | "signalAfter" | "log">
  & Omit<TakeFactsDependencies, "clock"> & Readonly<{
    takingTexts: TakingTexts;
    /** The saved reply of «Atiende solo» the chat has, never a message of a taking. */
    findSavedAnswerMark: AdvanceChatRepliesDependencies["findSavedReplyMark"];
    /** Every message of the chat Yoyos saved that may come back as a copy: those with an external id and those sent since `since`. */
    findOwnMessages: (chatId: ChatId, since: Date) => Done<readonly OwnMessage[]>;
    findOutgoingMessagesSince: (chatId: ChatId, since: Date) => Done<readonly Readonly<{ externalId: string; text: string | null; at: Date; receivedAt: Date }>[]>;
    findLastIncomingMessageId: (chatId: ChatId) => Done<ChatMessageId | null>;
    findReplyById: (replyId: BuyerReplyId) => Done<ReplyRecord | null>;
    findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
    findSavedTakingReply: (chatId: ChatId) => Done<SavedTakingReply | null>;
    updateTaking: (id: OrderTakingId, patch: TakingPatch) => Done<void>;
    markFirstSent: (id: OrderTakingId, at: Date) => Done;
    /** When its order was first seen fully paid, which the count of orders reads. */
    markPaid: (id: OrderTakingId, at: Date) => Done;
    saveTakingReply: (reply: TakingReplyInput) => Done<boolean>;
    rewriteTakingReply: (reply: TakingReplyInput) => Done<boolean>;
    recordTeamNotice: (notice: TeamNotice) => Done<unknown>;
    composeTakingText: (input: ComposeTakingTextInput, signal: AbortSignal) => Promise<ReplyText>;
  }>;

/** The chat has an order Yoyos is writing about, so nothing else answers it. */
export type AdvancedTaking = Readonly<{ inProgress: boolean }>;

/** A saved message that will not be delivered: cancelled, or in doubt when its send had started. */
async function endSaved(id: BuyerReplyId, sendStartedAt: Date | null, deps: AdvanceOrderTakingDependencies): Done<ReplyStatus | null> {
  const status: ReplyStatus = sendStartedAt ? { kind: "in_doubt" } : { kind: "cancelled", reason: "switched_off" };
  const moved = await deps.settleReply(id, { state: "saved", sendStartedAt }, status, deps.clock());
  return moved.success ? ok(moved.data ? status : null) : moved;
}

/** The turns the taking leaves get the notice of what it does not answer, and close. */
async function closeTurns(chatId: ChatId, deps: AdvanceOrderTakingDependencies): Done {
  const found = await deps.findChatTurns(chatId);
  if (!found.success) return found;
  if (found.data.length === 0) return ok(null);
  const messageIds = found.data.map(({ messageId }) => messageId);
  const orders = await deps.readReplyState(chatId, messageIds);
  if (!orders.success) return orders;
  const undecided = await deps.findUndecidedNotices(messageIds);
  if (!undecided.success) return undecided;
  for (const turn of found.data.filter(({ messageId }) => undecided.data.has(messageId))) {
    const settled = await deps.settleNotice(turn.messageId,
      noticeDuringTaking({ messageId: turn.messageId, outcomes: orders.data.outcomes.get(turn.messageId)!, reading: turn.reading, waitedForPause: false }));
    if (!settled.success) return settled;
  }
  return deps.moveTurns(messageIds, { state: "closed", dueAt: null });
}

/** While the order is taken, a reply «Atiende solo» left is ended and its turns close. */
async function leaveReplies(chatId: ChatId, taking: OrderTaking, deps: AdvanceOrderTakingDependencies): Done {
  return deps.transaction(async (): Done => {
    const locked = await deps.lockContact(taking.contactId);
    if (!locked.success) return locked;
    const saved = await deps.findSavedAnswerMark(chatId);
    if (!saved.success) return saved;
    if (saved.data) {
      const ended = await endSaved(saved.data.id, saved.data.sendStartedAt, deps);
      if (!ended.success) return ended;
      if (ended.data?.kind === "in_doubt" && saved.data.orderId) {
        const linked = await deps.recordReplyLink({ id: saved.data.id, orderId: saved.data.orderId });
        if (!linked.success) return linked;
      }
    }
    return closeTurns(chatId, deps);
  });
}

/** The taking as it is once its chat is locked: null when it changed since `seen`, and then it is due again at once. */
async function unchanged(seen: OrderTaking, deps: AdvanceOrderTakingDependencies): Done<OrderTaking | null> {
  const locked = await deps.lockContact(seen.contactId);
  if (!locked.success) return locked;
  const found = await deps.findUnfinishedTakings(seen.chatId);
  if (!found.success) return found;
  const current = found.data.find(({ id }) => id === seen.id);
  if (!current) return ok(null);
  const facts = ({ orderId, handedOverAt, returnedAt, data, captureWithoutOrderAt }: OrderTaking) => ({ orderId, handedOverAt, returnedAt, data, captureWithoutOrderAt });
  if (isDeepStrictEqual(facts(current), facts(seen))) return ok(current);
  const again = await deps.updateTaking(current.id, { dueAt: deps.clock() });
  return again.success ? ok(null) : again;
}

/** Saves in the order what the buyer gave and confirms it when it can; the facts are read again after a saving. */
async function saveData(companyId: CompanyId, taking: OrderTaking, stopped: boolean, deps: AdvanceOrderTakingDependencies, quotes: TakingQuotes):
  Done<Readonly<{ taking: OrderTaking; facts: TakingFacts | null }>> {
  const { orderId } = taking;
  const access = orderId && { companyId, orderId };
  const complete = async (): Done => {
    if (!access) return ok(null);
    const completed = await deps.capabilities.completeTakenOrder(access);
    // A refusal is logged where the order is completed; the next run asks for what it lacks.
    return !completed.success && completed.error.code === "PERSISTENCE_UNAVAILABLE" ? completed : ok(null);
  };
  // A stopped one saves nothing; its paid order is still read, to tell the seller that the buyer does not know.
  if (stopped) {
    const completed = await complete();
    if (!completed.success) return completed;
    if (!orderId) return ok({ taking, facts: null });
    const read = await takeFacts(companyId, taking, stopped, deps, quotes);
    return read.success ? ok({ taking, facts: read.data }) : read;
  }
  let current = taking;
  let read = await takeFacts(companyId, current, stopped, deps, quotes);
  if (!read.success) return read;
  const { save } = read.data;
  if (access && save) {
    const saved = await deps.capabilities.saveTakenDetails(save, access);
    // A price or a way of delivery that changed meanwhile saves nothing: the data stays and the run asks with the new one.
    if (!saved.success) {
      if (saved.error.code === "PERSISTENCE_UNAVAILABLE") return saved;
      quotes.clear();
    } else {
      const used = current;
      const savedDay = saved.data.savedDay ?? undefined;
      // The buyer may have written while the order was being saved: only what was used is emptied.
      const updated = await deps.transaction(async (): Done<OrderTaking> => {
        const locked = await deps.lockContact(used.contactId);
        if (!locked.success) return locked;
        const found = await deps.findUnfinishedTakings(used.chatId);
        if (!found.success) return found;
        const fresh = found.data.find(({ id }) => id === used.id) ?? used;
        const data = withoutSaved(fresh.data, used.data, save);
        if (saved.data.totalRaisedAfterPayment) {
          const told = await deps.recordTeamNotice({ kind: "delivery_raised_total", data: {}, dedupeKey: `delivery_raised_total:${fresh.id}`, orderId, messageId: null });
          if (!told.success) return told;
        }
        const written = await deps.updateTaking(fresh.id, { data, ...(savedDay ? { savedDay } : {}) });
        if (!written.success) return written;
        return ok({ ...fresh, data, savedDay: savedDay ?? fresh.savedDay });
      });
      if (!updated.success) return updated;
      current = updated.data;
    }
  }
  const completed = await complete();
  if (!completed.success) return completed;
  read = await takeFacts(companyId, current, stopped, deps, quotes);
  return read.success ? ok({ taking: current, facts: read.data }) : read;
}

/** A notice opens the order, or else the buyer's message: never a message of the seller alone. */
async function noticeMessageOf(taking: OrderTaking, newest: ChatMessageId | null, deps: AdvanceOrderTakingDependencies): Done<ChatMessageId> {
  if (newest) return ok(newest);
  if (taking.orderId) return ok(taking.handoverMessageId);
  const last = await deps.findLastIncomingMessageId(taking.chatId);
  return last.success ? ok(last.data ?? taking.handoverMessageId) : last;
}

async function recordNotices(taking: OrderTaking, planned: PlannedTaking, newest: ChatMessageId | null, deps: AdvanceOrderTakingDependencies): Done {
  if (planned.notices.length === 0) return ok(null);
  const messageId = await noticeMessageOf(taking, newest, deps);
  if (!messageId.success) return messageId;
  for (const notice of planned.notices) {
    const told = await deps.recordTeamNotice({ ...notice, orderId: taking.orderId, messageId: messageId.data });
    if (!told.success) return told;
    if (notice.dedupeKey === `data_missing:${taking.id}`) {
      const marked = await deps.updateTaking(taking.id, { missingNotifiedAt: deps.clock() });
      if (!marked.success) return marked;
    }
  }
  return ok(null);
}

const finish = (taking: OrderTaking, deps: AdvanceOrderTakingDependencies) =>
  deps.updateTaking(taking.id, { finishedAt: deps.clock(), data: emptyTakenData, dueAt: null });

type FinishReason = "order_cancelled" | "order_paid" | "no_products";

/** The end of a taking whose closing was sent, or could not be: the seller hears it and nothing of the buyer is kept. */
async function settleClosing(companyId: CompanyId, taking: OrderTaking, replyId: BuyerReplyId, status: ReplyStatus, deps: AdvanceOrderTakingDependencies,
  beforeEnd?: () => Done): Done {
  const messageId = await noticeMessageOf(taking, null, deps);
  if (!messageId.success) return messageId;
  for (const notice of closingNotices(taking.id, replyId, status.kind)) {
    const told = await deps.recordTeamNotice({ ...notice, orderId: taking.orderId, messageId: messageId.data });
    if (!told.success) return told;
  }
  if (beforeEnd) {
    const done = await beforeEnd();
    if (!done.success) return done;
  }
  const ended = await finish(taking, deps);
  if (!ended.success) return ended;
  deps.log.info({ event: "order_taking_finished", companyId, takingId: taking.id, orderId: taking.orderId, closing: status.kind === "sent", reason: "order_paid" },
    "order_taking_finished");
  return ok(null);
}

/**
 * When the taking is looked at again, and whether it ended instead. One without an order ends once no order can come of it: a product's life
 * after its handover and after the last change of its waiting and declined products.
 */
async function rest(taking: OrderTaking, waitUntil: Date | null, deps: AdvanceOrderTakingDependencies): Done<FinishReason | null> {
  if (taking.orderId) {
    const moved = await deps.updateTaking(taking.id, { dueAt: waitUntil });
    return moved.success ? ok(null) : moved;
  }
  const changed = await deps.capabilities.lastPendingChangeAt(taking.chatId);
  if (!changed.success) return changed;
  const now = deps.clock().getTime();
  const end = Math.max(taking.handedOverAt.getTime(), changed.data?.getTime() ?? 0) + deps.capabilities.pendingTtlMs;
  if (end <= now) {
    const finished = await finish(taking, deps);
    return finished.success ? ok("no_products") : finished;
  }
  // A wait is not stored apart: it is earlier than the end, and the run it brings computes the end again.
  const moved = await deps.updateTaking(taking.id, { dueAt: waitUntil && waitUntil.getTime() < end ? waitUntil : new Date(end) });
  return moved.success ? ok(null) : moved;
}

type Composed = TakingReplyInput;

/** The rows a list means, in the order of its offers. */
const optionsOf = ({ list }: TakingContent): readonly ListOption[] | null =>
  list && list.offers.length > 0 ? shownOffers(list.offers).map(({ optionId, agencyId, total }) => ({ optionId, agencyId, total })) : null;

/** What the buyer wrote lately and the last lines of the chat, for the writer. */
async function recentChatOf(chatId: ChatId, newest: ChatMessageId | null, deps: AdvanceOrderTakingDependencies):
  Done<Readonly<{ recentChat: readonly ChatLine[]; buyerText: string }>> {
  if (!newest) return ok({ recentChat: [], buyerText: "" });
  const recent = await deps.findRecentChat(chatId, { messageId: newest, at: deps.clock() });
  if (!recent.success) return recent;
  return ok({ recentChat: recent.data.map(({ from, text }) => ({ from, text })), buyerText: recent.data.findLast((line) => line.from === "buyer")?.text ?? "" });
}

type Planned = Readonly<{ taking: OrderTaking; plan: PlannedTaking | null; finished: FinishReason | null }>;

/** What was decided about a taking, once committed; only kinds, never values. */
function reportPlan(companyId: CompanyId, { taking, plan, finished }: Planned, facts: TakingFacts | null, deps: AdvanceOrderTakingDependencies) {
  const ids = { companyId, takingId: taking.id, orderId: taking.orderId };
  if (plan && facts) {
    const { step } = plan;
    deps.log.info({ event: "order_taking_planned", ...ids, state: takingStateOf(facts.state), step: step.kind, purpose: step.kind === "write" ? step.purpose : undefined,
      missing: facts.state.draft.missing, messagesSent: facts.state.messages.filter((message) => message.state === "sent" || message.state === "in_doubt").length,
      waitUntil: step.kind === "wait" ? step.until : undefined }, "order_taking_planned");
  }
  if (finished) deps.log.info({ event: "order_taking_finished", ...ids, closing: false, reason: finished }, "order_taking_finished");
}

/** Plans a taking with its chat locked; writes, with no transaction open, the message it calls for and saves it. */
async function planAndWrite(companyId: CompanyId, taking: OrderTaking, facts: TakingFacts | null, deps: AdvanceOrderTakingDependencies, signal: AbortSignal):
  Done<Composed | null> {
  const planned = await deps.transaction(async (): Done<Planned | null> => {
    const current = await unchanged(taking, deps);
    if (!current.success) return current;
    if (!current.data) return ok(null);
    const plan = facts && planTaking(facts.state);
    // A notice of an order locks it, so it is written before the taking.
    if (plan) {
      const told = await recordNotices(current.data, plan, facts.newestMessageId, deps);
      if (!told.success) return told;
    }
    if (facts?.state.closing) {
      const marked = await deps.markPaid(current.data.id, deps.clock());
      if (!marked.success) return marked;
    }
    if (plan?.step.kind === "write") return ok({ taking: current.data, plan, finished: null });
    if (plan?.step.kind === "end") {
      const ended = await finish(current.data, deps);
      return ended.success ? ok({ taking: current.data, plan, finished: facts!.state.order?.cancelled ? "order_cancelled" : "order_paid" }) : ended;
    }
    const rested = await rest(current.data, plan?.step.kind === "wait" ? plan.step.until : null, deps);
    return rested.success ? ok({ taking: current.data, plan, finished: rested.data }) : rested;
  });
  if (!planned.success) return planned;
  if (!planned.data) return ok(null);
  reportPlan(companyId, planned.data, facts, deps);
  const step = planned.data.plan?.step;
  if (step?.kind !== "write") return ok(null);
  // The order keeps the day the closing says, unless it changed since it was read: then the next run reads it again.
  const move = step.purpose === "closing" ? facts!.moveDay : null;
  let planSeen = planned.data.taking;
  if (move && planSeen.orderId) {
    const moved = await deps.capabilities.moveDispatchDay({ companyId, orderId: planSeen.orderId }, move.from, move.to);
    if (!moved.success) return moved;
    const kept = await deps.updateTaking(planSeen.id, moved.data ? { savedDay: move.to } : { dueAt: deps.clock() });
    if (!kept.success || !moved.data) return kept.success ? ok(null) : kept;
    planSeen = { ...planSeen, savedDay: move.to };
  }
  const newest = facts!.newestMessageId;
  const chat = await recentChatOf(taking.chatId, newest, deps);
  if (!chat.success) return chat;
  const replyId = deps.newReplyId();
  const written = await deps.composeTakingText({ companyId, replyId, content: step.content, purpose: step.purpose, ...chat.data }, signal);
  const reply: Composed = { id: replyId, takingId: taking.id, chatId: taking.chatId, purpose: step.purpose, content: step.content, options: optionsOf(step.content), ...written };
  return deps.transaction(async (): Done<Composed | null> => {
    const current = await unchanged(planSeen, deps);
    if (!current.success) return current;
    if (!current.data) return ok(null);
    const saved = await deps.saveTakingReply(reply);
    if (!saved.success) return saved;
    if (!saved.data) return ok(null);
    const due = await deps.updateTaking(taking.id, { dueAt: new Date(deps.clock().getTime() + replyRedeliveryMs),
      // The row touched in an older list says a price that is no longer asked for; once paid it is still what the buyer chose.
      ...(step.content.list && !facts!.state.captured && current.data.data.chosen ? { data: { ...current.data.data, chosen: null } } : {}) });
    return due.success ? ok(reply) : due;
  });
}

type Claimed = Readonly<{ id: BuyerReplyId; purpose: TakingPurpose; content: TakingContent; text: string; mark: Date; firstOfHandover: boolean }>;

/** The second look, on current data, right before sending: it claims the send, or ends the message when it does not leave. */
async function lastLook(input: AdvanceChat, taking: OrderTaking, replyId: BuyerReplyId, facts: TakingFacts, deps: AdvanceOrderTakingDependencies): Done<Claimed | null> {
  const locked = await deps.lockContact(taking.contactId);
  if (!locked.success) return locked;
  const found = await deps.findReplyById(replyId);
  if (!found.success) return found;
  const saved = found.data;
  if (!saved || saved.purpose === null || saved.status.kind !== "saved") return ok(null);
  const now = deps.clock();
  const end = async (status: ReplyStatus, sendStartedAt: Date | null): Done<null> => {
    const moved = await deps.settleReply(saved.id, { state: "saved", sendStartedAt }, status, now);
    if (!moved.success) return moved;
    if (moved.data && saved.purpose === "closing" && (status.kind === "in_doubt" || status.kind === "not_sent")) {
      return settleClosing(input.companyId, taking, saved.id, status, deps);
    }
    if (moved.data && (status.kind === "in_doubt" || status.kind === "not_sent")) {
      // A product without stock has its own notice, which the next plan records.
      if (!(status.kind === "not_sent" && status.reason === "out_of_stock")) {
        const told = await tellNotSent(taking, saved.id, deps);
        if (!told.success) return told;
      }
      deps.log.warn({ event: "buyer_reply_settled", companyId: input.companyId, takingId: taking.id, replyId: saved.id, purpose: saved.purpose, state: status.kind,
        reason: status.kind === "not_sent" ? status.reason : undefined }, "buyer_reply_settled");
    }
    const due = await deps.updateTaking(taking.id, { dueAt: now });
    return due.success ? ok(null) : due;
  };
  // A send that started and has no result is never repeated.
  if (saved.sendStartedAt) return end({ kind: "in_doubt" }, saved.sendStartedAt);
  const current = await deps.findUnfinishedTakings(input.chatId);
  if (!current.success) return current;
  const settings = await deps.findSettings(input.companyId);
  if (!settings.success) return settings;
  const own = await deps.findOwnMessages(input.chatId, new Date(taking.handedOverAt.getTime() - ownCopyMinutes * 60_000));
  if (!own.success) return own;
  const outgoing = await deps.findOutgoingMessagesSince(input.chatId, taking.handedOverAt);
  if (!outgoing.success) return outgoing;
  const live = current.data.find(({ id }) => id === taking.id);
  // A copy of Yoyos's own message, also one still in doubt, is not the seller writing.
  const sellerWrote = (since: Date) => outgoing.data.some((message) => message.at > since && !isOwnMessage(message, own.data));
  if (!live || live.returnedAt || sellerWrote(live.handedOverAt)) return end({ kind: "cancelled", reason: "seller_wrote" }, null);
  if (isStopped(live, settings.data)) return end({ kind: "cancelled", reason: "switched_off" }, null);
  if (!facts.state.windowOpen) return end({ kind: "not_sent", reason: "window_closed" }, null);
  // A closing goes out for a paid order, whose stock the plan checks; a day that has to move is moved before it is written again.
  if (saved.purpose !== "closing" && facts.state.withoutStock.length > 0) return end({ kind: "not_sent", reason: "out_of_stock" }, null);
  const { step } = planTaking(facts.state);
  if (step.kind !== "write" || step.purpose !== saved.purpose || (saved.purpose === "closing" && facts.moveDay)) {
    return end({ kind: "cancelled", reason: "superseded" }, null);
  }
  let { content, text } = saved;
  // Every quote has new rate ids: the same amounts keep the saved message, with the rates that were behind them.
  const said = (content: TakingContent) => ({ ...content, quoted: undefined });
  if (!isDeepStrictEqual(said(step.content), said(content))) {
    content = step.content;
    text = deps.takingTexts.text(content, saved.purpose);
    const rewritten = await deps.rewriteTakingReply({ id: saved.id, takingId: taking.id, chatId: saved.chatId, purpose: saved.purpose, content,
      options: optionsOf(content), text, writtenBy: "fixed" });
    if (!rewritten.success) return rewritten;
    if (!rewritten.data) return ok(null);
  }
  const started = await deps.markSendStarted(saved.id, null, now);
  if (!started.success) return started;
  const firstOfHandover = !facts.state.messages.some((message) => message.sendStartedAt !== null && message.sendStartedAt >= taking.handedOverAt);
  return ok(started.data ? { id: saved.id, purpose: saved.purpose, content, text, mark: now, firstOfHandover } : null);
}

async function tellNotSent(taking: OrderTaking, replyId: BuyerReplyId, deps: AdvanceOrderTakingDependencies): Done<unknown> {
  const messageId = await noticeMessageOf(taking, null, deps);
  if (!messageId.success) return messageId;
  return deps.recordTeamNotice({ kind: "message_not_sent", data: {}, dedupeKey: `not_sent:${replyId}`, orderId: taking.orderId, messageId: messageId.data });
}

/** The last transaction: the result, what the seller hears of it and the next look. */
async function settle(input: AdvanceChat, taking: OrderTaking, claimed: Claimed, outcome: SendOutcome, deps: AdvanceOrderTakingDependencies): Done {
  return deps.transaction(async (): Done => {
    const locked = await deps.lockContact(taking.contactId);
    if (!locked.success) return locked;
    const now = deps.clock();
    const status: ReplyStatus = outcome.kind === "sent" ? { kind: "sent", at: now, externalMessageId: outcome.externalMessageId }
      : outcome.kind === "in_doubt" ? { kind: "in_doubt" } : { kind: "not_sent", reason: outcome.reason };
    const moved = await deps.settleReply(claimed.id, { state: "saved", sendStartedAt: claimed.mark }, status, now);
    if (!moved.success) return moved;
    // Another run left it in doubt while this send was out: only what is now known changes.
    if (!moved.data && status.kind === "sent") {
      const confirmed = await deps.settleReply(claimed.id, { state: "in_doubt", sendStartedAt: claimed.mark }, status, now);
      if (!confirmed.success) return confirmed;
    }
    // After the notices, which lock the order.
    const markFirst = async (): Done => status.kind === "sent" || status.kind === "in_doubt" ? deps.markFirstSent(taking.id, now) : ok(null);
    if (claimed.purpose === "closing") {
      deps.log[status.kind === "sent" ? "info" : "warn"]({ event: "buyer_reply_settled", companyId: input.companyId, takingId: taking.id, replyId: claimed.id,
        purpose: claimed.purpose, state: status.kind, reason: status.kind === "not_sent" ? status.reason : undefined }, "buyer_reply_settled");
      // Another run settled it: what it ends in was already done there.
      return moved.data ? settleClosing(input.companyId, taking, claimed.id, status, deps, markFirst) : markFirst();
    }
    if (moved.data && status.kind !== "sent") {
      // The handover tried a number the provider stopped: the seller hears why nothing started.
      const told = status.kind === "not_sent" && status.reason === "monthly_limit" && claimed.firstOfHandover
        ? await deps.recordTeamNotice({ kind: "handover_refused", data: { reason: "monthly_limit", productId: null }, dedupeKey: `handover_refused:${taking.handoverMessageId}`,
          orderId: taking.orderId, messageId: taking.handoverMessageId })
        : await tellNotSent(taking, claimed.id, deps);
      if (!told.success) return told;
    }
    deps.log[status.kind === "sent" ? "info" : "warn"]({ event: "buyer_reply_settled", companyId: input.companyId, takingId: taking.id, replyId: claimed.id, purpose: claimed.purpose, state: status.kind,
      reason: status.kind === "not_sent" ? status.reason : undefined }, "buyer_reply_settled");
    const first = await markFirst();
    if (!first.success) return first;
    const due = await deps.updateTaking(taking.id, { dueAt: now });
    return due.success ? ok(null) : due;
  });
}

/** Takes a saved message of a taking to its end. */
async function deliver(input: AdvanceChat, taking: OrderTaking, replyId: BuyerReplyId, deps: AdvanceOrderTakingDependencies, context: AdvanceContext,
  quotes: TakingQuotes): Done {
  const facts = await takeFacts(input.companyId, taking, false, deps, quotes);
  if (!facts.success) return facts;
  const looked = await deps.transaction(() => lastLook(input, taking, replyId, facts.data, deps));
  if (!looked.success) return looked;
  const claimed = looked.data;
  if (!claimed) return ok(null);
  const release = () => deps.transaction(async () => {
    const locked = await deps.lockContact(taking.contactId);
    return locked.success ? deps.markSendStarted(claimed.id, claimed.mark, null) : locked;
  });
  const delivered = await deliverReply({ companyId: input.companyId, replyId: claimed.id, chatId: input.chatId, mark: claimed.mark,
    message: deps.takingTexts.message(claimed.id, claimed.content, claimed.text), afterLimit: claimed.firstOfHandover ? "try" : "stop" }, context, { ...deps, release });
  if (!delivered.success) return delivered;
  return delivered.data === "lost" ? ok(null) : settle(input, taking, claimed, delivered.data, deps);
}

/** A saved message is delivered while its taking is in progress, and ended otherwise. Answers whether one was delivered. */
async function resume(input: AdvanceChat, takings: readonly OrderTaking[], inProgress: readonly OrderTaking[], deps: AdvanceOrderTakingDependencies, context: AdvanceContext,
  quotes: TakingQuotes):
  Done<boolean> {
  const saved = await deps.findSavedTakingReply(input.chatId);
  if (!saved.success) return saved;
  if (!saved.data) return ok(false);
  const { id, takingId, sendStartedAt } = saved.data;
  const taking = inProgress.find((candidate) => candidate.id === takingId);
  if (taking) {
    const delivered = await deliver(input, taking, id as BuyerReplyId, deps, context, quotes);
    return delivered.success ? ok(true) : delivered;
  }
  const ended = await deps.transaction(async () => {
    const locked = takings[0] ? await deps.lockContact(takings[0].contactId) : ok(null);
    return locked.success ? endSaved(id as BuyerReplyId, sendStartedAt, deps) : locked;
  });
  return ended.success ? ok(false) : ended;
}

async function advance(input: AdvanceChat, deps: AdvanceOrderTakingDependencies, context: AdvanceContext): Done<AdvancedTaking> {
  const found = await deps.findUnfinishedTakings(input.chatId);
  if (!found.success) return found;
  const settings = found.data.length > 0 ? await deps.findSettings(input.companyId) : ok(null);
  if (!settings.success) return settings;
  const inProgress = found.data.filter((taking) => isInProgress(taking, settings.data));
  const advanced = ok({ inProgress: inProgress.length > 0 });
  if (inProgress.length > 0) {
    const left = await leaveReplies(input.chatId, inProgress[0]!, deps);
    if (!left.success) return left;
  }
  const quotes: TakingQuotes = new Map();
  const resumed = await resume(input, found.data, inProgress, deps, context, quotes);
  if (!resumed.success) return resumed;
  if (resumed.data) return advanced;
  for (const [position, taking] of found.data.entries()) {
    const stopped = isStopped(taking, settings.data);
    const saved = await saveData(input.companyId, taking, stopped, deps, quotes);
    if (!saved.success) return saved;
    const written = await planAndWrite(input.companyId, saved.data.taking, saved.data.facts, deps, context.signal);
    if (!written.success) return written;
    if (!written.data) continue;
    const delivered = await deliver(input, saved.data.taking, written.data.id, deps, context, quotes);
    if (!delivered.success) return delivered;
    // One message per run: the other takings of the chat are due again at once.
    for (const other of found.data.slice(position + 1)) {
      const due = await deps.updateTaking(other.id, { dueAt: deps.clock() });
      if (!due.success) return due;
    }
    break;
  }
  return advanced;
}

/** Takes the order takings of the chat as far as they can go, writing at most one message. Safe to run again at any point. */
export async function advanceOrderTaking(input: AdvanceChat, deps: AdvanceOrderTakingDependencies, context: AdvanceContext): Done<AdvancedTaking> {
  const advanced = await advance(input, deps, context);
  // Also after a failure: what was already decided must reach the seller.
  const published = await publishDecidedNotices(input, deps);
  if (!advanced.success) return advanced;
  return published.success ? advanced : published;
}

/** A returned or stopped taking of a paid order owes its closing, unless the seller took the chat back and confirmed the payment by hand. */
async function tellClosingOwed(companyId: CompanyId, taking: OrderTaking, deps: AdvanceOrderTakingDependencies): Done<unknown> {
  if (!taking.orderId) return ok(null);
  const read = await deps.capabilities.readTakenOrder(taking.orderId, { companyId });
  if (!read.success) return read;
  if (read.data?.payment.status !== "paid" || read.data.order.cancelled || (taking.returnedAt !== null && wasConfirmedByHand(read.data.order))) return ok(null);
  const messageId = await noticeMessageOf(taking, null, deps);
  if (!messageId.success) return messageId;
  return deps.recordTeamNotice({ kind: "closing_not_sent", data: {}, dedupeKey: `closing_not_sent:${taking.id}`, orderId: taking.orderId, messageId: messageId.data });
}

/**
 * The job ran out of retries and the seller is told: of a saved message that did not leave, or may have, and of each taking in progress that was due
 * and had none saved, once per handover; and of a closing a returned or stopped taking owes.
 */
export async function giveUpOnTaking(input: AdvanceChat, deps: AdvanceOrderTakingDependencies): Done {
  return deps.transaction(async (): Done => {
    const found = await deps.findUnfinishedTakings(input.chatId);
    if (!found.success) return found;
    if (found.data[0]) {
      const locked = await deps.lockContact(found.data[0].contactId);
      if (!locked.success) return locked;
    }
    const settings = found.data.length > 0 ? await deps.findSettings(input.companyId) : ok(null);
    if (!settings.success) return settings;
    const saved = await deps.findSavedTakingReply(input.chatId);
    if (!saved.success) return saved;
    const taking = found.data.find(({ id }) => id === saved.data?.takingId);
    // The minute job moves a due taking this much ahead.
    const dueBy = deps.clock().getTime() + replyRedeliveryMs;
    for (const unsaid of found.data.filter((other) => other !== taking && isInProgress(other, settings.data) && other.dueAt !== null && other.dueAt.getTime() <= dueBy)) {
      const messageId = await noticeMessageOf(unsaid, null, deps);
      if (!messageId.success) return messageId;
      const told = await deps.recordTeamNotice({ kind: "message_not_sent", data: {}, dedupeKey: `not_sent:${unsaid.id}:${unsaid.handedOverAt.getTime()}`,
        orderId: unsaid.orderId, messageId: messageId.data });
      if (!told.success) return told;
    }
    if (saved.data && taking) {
      const told = await tellNotSent(taking, saved.data.id as BuyerReplyId, deps);
      if (!told.success) return told;
    }
    for (const owed of found.data.filter((other) => other !== taking && !isInProgress(other, settings.data) && other.dueAt !== null && other.dueAt.getTime() <= dueBy)) {
      const told = await tellClosingOwed(input.companyId, owed, deps);
      if (!told.success) return told;
    }
    // Nothing of the chat stays due at once: the next message or handover brings it back. One without an order still has to end.
    for (const { id, orderId } of found.data) {
      const rested = await deps.updateTaking(id, { dueAt: orderId ? null : new Date(deps.clock().getTime() + deps.capabilities.pendingTtlMs) });
      if (!rested.success) return rested;
    }
    return ok(null);
  });
}
