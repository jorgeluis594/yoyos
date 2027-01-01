import { isDeepStrictEqual } from "node:util";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { publishDecidedNotices, type AdvanceChat, type AdvanceChatRepliesDependencies, type AdvanceContext, type AdvanceFailure, type ReplyRecord } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import { deliverReply } from "@core/src/features/automatic-replies/application/deliver-reply";
import { replyRedeliveryMs } from "@core/src/features/automatic-replies/application/policy";
import type { BuyerReplyId, SendOutcome } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ChatLine, ReplyText } from "@core/src/features/automatic-replies/application/write-reply";
import type { ComposeTakingTextInput } from "@core/src/features/automatic-replies/application/taking/compose-taking-text";
import { takeFacts, withoutSaved, type TakeFactsDependencies, type TakingFacts } from "@core/src/features/automatic-replies/application/taking/take-facts";
import type { SavedTakingReply, TakingPatch } from "@core/src/features/automatic-replies/application/taking/taking-store";
import { noticeDuringTaking } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import type { OrderTaking, OrderTakingId, TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { planTaking, type PlannedTaking } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ListOption, TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import { isInProgress, isStopped } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import { takingMessage, takingText } from "@core/src/features/automatic-replies/presentation/taking-texts";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

type Done<T = null> = Promise<Result<T, AdvanceFailure>>;

export type TakingReplyInput = Readonly<{
  id: BuyerReplyId; takingId: OrderTakingId; chatId: ChatId; purpose: TakingPurpose; content: TakingContent; options: readonly ListOption[] | null;
  text: string; writtenBy: ReplyText["writtenBy"];
}>;

export type AdvanceOrderTakingDependencies = Pick<AdvanceChatRepliesDependencies,
  "transaction" | "lockContact" | "findSettings" | "findSavedReplyMark" | "settleReply" | "recordReplyLink" | "findOpenTurnRefs" | "readReplyState"
  | "findUndecidedNotices" | "settleNotice" | "moveTurns" | "findUnclaimedNotices" | "publishNotice" | "findLastBuyerLanguage" | "findLastBuyerMessage"
  | "findOwnExternalIds" | "findLastSellerMessageTime" | "findRecentChat" | "findChatTurns" | "markSendStarted" | "sender" | "newReplyId"
  | "clock" | "signalAfter" | "log">
  & Omit<TakeFactsDependencies, "clock"> & Readonly<{
    findReplyById: (replyId: BuyerReplyId) => Done<ReplyRecord | null>;
    findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
    findSavedTakingReply: (chatId: ChatId) => Done<SavedTakingReply | null>;
    updateTaking: (id: OrderTakingId, patch: TakingPatch) => Done<void>;
    markFirstSent: (id: OrderTakingId, at: Date) => Done;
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
    const saved = await deps.findSavedReplyMark(chatId);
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
async function saveData(companyId: CompanyId, taking: OrderTaking, stopped: boolean, deps: AdvanceOrderTakingDependencies):
  Done<Readonly<{ taking: OrderTaking; facts: TakingFacts | null }>> {
  const { orderId } = taking;
  const access = orderId && { companyId, orderId };
  const complete = async (): Done => {
    if (!access) return ok(null);
    const completed = await deps.capabilities.completeTakenOrder(access);
    if (completed.success) return ok(null);
    if (completed.error.code === "PERSISTENCE_UNAVAILABLE") return completed;
    deps.log.warn({ event: "order_taking_not_completed", companyId, takingId: taking.id, errorCode: completed.error.code }, "order_taking_not_completed");
    return ok(null);
  };
  if (stopped) {
    const completed = await complete();
    return completed.success ? ok({ taking, facts: null }) : completed;
  }
  let current = taking;
  let read = await takeFacts(companyId, current, stopped, deps);
  if (!read.success) return read;
  const { save } = read.data;
  if (access && save) {
    const saved = await deps.capabilities.saveTakenDetails(save, access);
    // A price or a way of delivery that changed meanwhile saves nothing: the data stays and the next run asks with the new one.
    if (!saved.success) {
      if (saved.error.code === "PERSISTENCE_UNAVAILABLE") return saved;
      deps.log.warn({ event: "order_taking_not_saved", companyId, takingId: taking.id, errorCode: saved.error.code }, "order_taking_not_saved");
    } else {
      const data = withoutSaved(current.data, save);
      const savedDay = saved.data.savedDay ?? undefined;
      const updated = await deps.updateTaking(current.id, { data, ...(savedDay ? { savedDay } : {}) });
      if (!updated.success) return updated;
      current = { ...current, data, savedDay: savedDay ?? current.savedDay };
      if (saved.data.totalRaisedAfterPayment) {
        const told = await deps.recordTeamNotice({ kind: "delivery_raised_total", data: {}, dedupeKey: `delivery_raised_total:${current.id}`, orderId, messageId: null });
        if (!told.success) return told;
      }
    }
  }
  const completed = await complete();
  if (!completed.success) return completed;
  read = await takeFacts(companyId, current, stopped, deps);
  return read.success ? ok({ taking: current, facts: read.data }) : read;
}

async function recordNotices(taking: OrderTaking, planned: PlannedTaking, newest: ChatMessageId | null, deps: AdvanceOrderTakingDependencies): Done {
  for (const notice of planned.notices) {
    const told = await deps.recordTeamNotice({ ...notice, orderId: taking.orderId, messageId: newest ?? taking.handoverMessageId });
    if (!told.success) return told;
    if (notice.kind === "data_missing") {
      const marked = await deps.updateTaking(taking.id, { missingNotifiedAt: deps.clock() });
      if (!marked.success) return marked;
    }
  }
  return ok(null);
}

const finish = (taking: OrderTaking, deps: AdvanceOrderTakingDependencies) =>
  deps.updateTaking(taking.id, { finishedAt: deps.clock(), data: emptyTakenData, dueAt: null });

/**
 * When the taking is looked at again. One without an order ends once no order can come of it: its waiting and declined products are over,
 * and it had a product's life since its handover.
 */
async function rest(taking: OrderTaking, waitUntil: Date | null, deps: AdvanceOrderTakingDependencies): Done {
  if (taking.orderId) {
    const moved = await deps.updateTaking(taking.id, { dueAt: waitUntil });
    return moved.success ? ok(null) : moved;
  }
  const changed = await deps.capabilities.lastPendingChangeAt(taking.chatId);
  if (!changed.success) return changed;
  const now = deps.clock().getTime();
  const ttl = deps.capabilities.pendingTtlMs;
  const end = Math.max(taking.handedOverAt.getTime() + ttl, changed.data ? changed.data.getTime() + ttl : 0, taking.dueAt?.getTime() ?? 0);
  if (end <= now) {
    const finished = await finish(taking, deps);
    return finished.success ? ok(null) : finished;
  }
  // A wait is not stored apart: it is earlier than the end, and the run it brings computes the end again.
  const moved = await deps.updateTaking(taking.id, { dueAt: waitUntil && waitUntil.getTime() < end ? waitUntil : new Date(end) });
  return moved.success ? ok(null) : moved;
}

type Composed = TakingReplyInput;

/** The rows a list means, in the order of its offers. */
const optionsOf = ({ list }: TakingContent): readonly ListOption[] | null =>
  list && list.offers.length > 0 ? list.offers.map(({ optionId, agencyId, total }) => ({ optionId, agencyId, total })) : null;

/** What the buyer wrote lately and the last lines of the chat, for the writer. */
async function recentChatOf(chatId: ChatId, newest: ChatMessageId | null, deps: AdvanceOrderTakingDependencies):
  Done<Readonly<{ recentChat: readonly ChatLine[]; buyerText: string }>> {
  if (!newest) return ok({ recentChat: [], buyerText: "" });
  const recent = await deps.findRecentChat(chatId, { messageId: newest, at: deps.clock() });
  if (!recent.success) return recent;
  return ok({ recentChat: recent.data.map(({ from, text }) => ({ from, text })), buyerText: recent.data.findLast((line) => line.from === "buyer")?.text ?? "" });
}

/** Plans a taking with its chat locked; writes, with no transaction open, the message it calls for and saves it. */
async function planAndWrite(companyId: CompanyId, taking: OrderTaking, facts: TakingFacts | null, deps: AdvanceOrderTakingDependencies, signal: AbortSignal):
  Done<Composed | null> {
  const planned = await deps.transaction(async (): Done<Readonly<{ taking: OrderTaking; plan: PlannedTaking | null }> | null> => {
    const current = await unchanged(taking, deps);
    if (!current.success) return current;
    if (!current.data) return ok(null);
    const plan = facts && planTaking(facts.state);
    if (plan) {
      const told = await recordNotices(current.data, plan, facts.newestMessageId, deps);
      if (!told.success) return told;
    }
    if (plan?.step.kind === "write") return ok({ taking: current.data, plan });
    const done = plan?.step.kind === "end" ? await finish(current.data, deps)
      : await rest(current.data, plan?.step.kind === "wait" ? plan.step.until : null, deps);
    return done.success ? ok(null) : done;
  });
  if (!planned.success) return planned;
  const step = planned.data?.plan?.step;
  if (!planned.data || step?.kind !== "write") return ok(null);
  const newest = facts!.newestMessageId;
  const chat = await recentChatOf(taking.chatId, newest, deps);
  if (!chat.success) return chat;
  const replyId = deps.newReplyId();
  const written = await deps.composeTakingText({ companyId, replyId, content: step.content, purpose: step.purpose, ...chat.data }, signal);
  const reply: Composed = { id: replyId, takingId: taking.id, chatId: taking.chatId, purpose: step.purpose, content: step.content, options: optionsOf(step.content), ...written };
  return deps.transaction(async (): Done<Composed | null> => {
    const current = await unchanged(planned.data!.taking, deps);
    if (!current.success) return current;
    if (!current.data) return ok(null);
    const saved = await deps.saveTakingReply(reply);
    if (!saved.success) return saved;
    if (!saved.data) return ok(null);
    const due = await deps.updateTaking(taking.id, { dueAt: new Date(deps.clock().getTime() + replyRedeliveryMs),
      // The row touched in an older list says a price that is no longer asked for.
      ...(step.content.list && current.data.data.chosen ? { data: { ...current.data.data, chosen: null } } : {}) });
    return due.success ? ok(reply) : due;
  });
}

type Claimed = Readonly<{ id: BuyerReplyId; content: TakingContent; text: string; mark: Date; firstOfHandover: boolean }>;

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
    if (moved.data && (status.kind === "in_doubt" || status.kind === "not_sent")) {
      const told = await tellNotSent(taking, saved.id, deps);
      if (!told.success) return told;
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
  const own = await deps.findOwnExternalIds(input.chatId);
  if (!own.success) return own;
  const sellerLast = await deps.findLastSellerMessageTime(input.chatId, own.data);
  if (!sellerLast.success) return sellerLast;
  const live = current.data.find(({ id }) => id === taking.id);
  if (!live || live.returnedAt || (sellerLast.data && sellerLast.data > live.handedOverAt)) return end({ kind: "cancelled", reason: "seller_wrote" }, null);
  if (isStopped(live, settings.data)) return end({ kind: "cancelled", reason: "switched_off" }, null);
  if (!facts.state.windowOpen) return end({ kind: "not_sent", reason: "window_closed" }, null);
  if (facts.state.withoutStock.length > 0) return end({ kind: "not_sent", reason: "out_of_stock" }, null);
  const { step } = planTaking(facts.state);
  if (step.kind !== "write" || step.purpose !== saved.purpose) return end({ kind: "cancelled", reason: "superseded" }, null);
  let { content, text } = saved;
  if (!isDeepStrictEqual(step.content, content)) {
    content = step.content;
    text = takingText(content, saved.purpose);
    const rewritten = await deps.rewriteTakingReply({ id: saved.id, takingId: taking.id, chatId: saved.chatId, purpose: saved.purpose, content,
      options: optionsOf(content), text, writtenBy: "fixed" });
    if (!rewritten.success) return rewritten;
    if (!rewritten.data) return ok(null);
  }
  const started = await deps.markSendStarted(saved.id, null, now);
  if (!started.success) return started;
  const firstOfHandover = !facts.state.messages.some((message) => message.sendStartedAt !== null && message.sendStartedAt >= taking.handedOverAt);
  return ok(started.data ? { id: saved.id, content, text, mark: now, firstOfHandover } : null);
}

const tellNotSent = (taking: OrderTaking, replyId: BuyerReplyId, deps: AdvanceOrderTakingDependencies) =>
  deps.recordTeamNotice({ kind: "message_not_sent", data: {}, dedupeKey: `not_sent:${replyId}`, orderId: taking.orderId, messageId: taking.handoverMessageId });

/** The last transaction: the result, what the seller hears of it and the next look. */
async function settle(taking: OrderTaking, claimed: Claimed, outcome: SendOutcome, deps: AdvanceOrderTakingDependencies): Done {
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
    if (status.kind === "sent" || status.kind === "in_doubt") {
      const first = await deps.markFirstSent(taking.id, now);
      if (!first.success) return first;
    }
    if (moved.data && status.kind !== "sent") {
      // The handover tried a number the provider stopped: the seller hears why nothing started.
      const told = status.kind === "not_sent" && status.reason === "monthly_limit" && claimed.firstOfHandover
        ? await deps.recordTeamNotice({ kind: "handover_refused", data: { reason: "monthly_limit", productId: null }, dedupeKey: `handover_refused:${taking.handoverMessageId}`,
          orderId: taking.orderId, messageId: taking.handoverMessageId })
        : await tellNotSent(taking, claimed.id, deps);
      if (!told.success) return told;
    }
    deps.log[status.kind === "sent" ? "info" : "warn"]({ event: "buyer_reply_settled", takingId: taking.id, replyId: claimed.id, state: status.kind,
      reason: status.kind === "not_sent" ? status.reason : undefined }, "buyer_reply_settled");
    const due = await deps.updateTaking(taking.id, { dueAt: now });
    return due.success ? ok(null) : due;
  });
}

/** Takes a saved message of a taking to its end. */
async function deliver(input: AdvanceChat, taking: OrderTaking, replyId: BuyerReplyId, deps: AdvanceOrderTakingDependencies, context: AdvanceContext): Done {
  const facts = await takeFacts(input.companyId, taking, false, deps);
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
    message: takingMessage(claimed.id, claimed.content, claimed.text), afterLimit: claimed.firstOfHandover ? "try" : "stop" }, context, { ...deps, release });
  if (!delivered.success) return delivered;
  return delivered.data === "lost" ? ok(null) : settle(taking, claimed, delivered.data, deps);
}

/** A saved message is delivered while its taking is in progress, and ended otherwise. Answers whether one was delivered. */
async function resume(input: AdvanceChat, takings: readonly OrderTaking[], inProgress: readonly OrderTaking[], deps: AdvanceOrderTakingDependencies, context: AdvanceContext):
  Done<boolean> {
  const saved = await deps.findSavedTakingReply(input.chatId);
  if (!saved.success) return saved;
  if (!saved.data) return ok(false);
  const { id, takingId, sendStartedAt } = saved.data;
  const taking = inProgress.find((candidate) => candidate.id === takingId);
  if (taking) {
    const delivered = await deliver(input, taking, id as BuyerReplyId, deps, context);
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
  const resumed = await resume(input, found.data, inProgress, deps, context);
  if (!resumed.success) return resumed;
  if (resumed.data) return advanced;
  for (const [position, taking] of found.data.entries()) {
    const stopped = isStopped(taking, settings.data);
    const saved = await saveData(input.companyId, taking, stopped, deps);
    if (!saved.success) return saved;
    const written = await planAndWrite(input.companyId, saved.data.taking, saved.data.facts, deps, context.signal);
    if (!written.success) return written;
    if (!written.data) continue;
    const delivered = await deliver(input, saved.data.taking, written.data.id, deps, context);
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

/** The job ran out of retries: a saved message of a taking did not leave, or may have, and the seller is told. */
export async function giveUpOnTaking(input: AdvanceChat, deps: AdvanceOrderTakingDependencies): Done {
  return deps.transaction(async (): Done => {
    const found = await deps.findUnfinishedTakings(input.chatId);
    if (!found.success) return found;
    if (found.data[0]) {
      const locked = await deps.lockContact(found.data[0].contactId);
      if (!locked.success) return locked;
    }
    const saved = await deps.findSavedTakingReply(input.chatId);
    if (!saved.success) return saved;
    const taking = found.data.find(({ id }) => id === saved.data?.takingId);
    if (saved.data && taking) {
      const told = await tellNotSent(taking, saved.data.id as BuyerReplyId, deps);
      if (!told.success) return told;
    }
    // Nothing of the chat stays due: the next message or handover brings it back.
    for (const { id, orderId } of found.data) {
      if (!orderId) continue;
      const rested = await deps.updateTaking(id, { dueAt: null });
      if (!rested.success) return rested;
    }
    return ok(null);
  });
}
