import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { publishDecidedNotices, todaysNotice, type AdvanceChat, type AdvanceChatRepliesDependencies, type AdvanceFailure } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import type { OrderTaking, OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { isInProgress } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import type { SavedTakingReply, TakingPatch } from "@core/src/features/automatic-replies/infrastructure/taking-repository";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

type Done<T = null> = Promise<Result<T, AdvanceFailure>>;

export type AdvanceOrderTakingDependencies = Pick<AdvanceChatRepliesDependencies,
  "transaction" | "lockContact" | "findSettings" | "findSavedReplyMark" | "settleReply" | "recordReplyLink" | "findOpenTurnRefs" | "readReplyState"
  | "findUndecidedNotices" | "settleNotice" | "moveTurns" | "findUnclaimedNotices" | "publishNotice" | "clock" | "log"> & Readonly<{
    findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
    findSavedTakingReply: (chatId: ChatId) => Done<SavedTakingReply | null>;
    updateTaking: (id: OrderTakingId, patch: TakingPatch) => Done<void>;
  }>;

/** The chat has an order Yoyos is writing about, so nothing else answers it. */
export type AdvancedTaking = Readonly<{ inProgress: boolean }>;

/** A saved message that will not be delivered: cancelled, or in doubt when its send had started. */
async function endSaved(id: BuyerReplyId, sendStartedAt: Date | null, deps: AdvanceOrderTakingDependencies): Done<ReplyStatus | null> {
  const status: ReplyStatus = sendStartedAt ? { kind: "in_doubt" } : { kind: "cancelled", reason: "switched_off" };
  const moved = await deps.settleReply(id, { state: "saved", sendStartedAt }, status, deps.clock());
  return moved.success ? ok(moved.data ? status : null) : moved;
}

/** The turns the taking leaves get the notice their message would have given today, and close. */
async function closeTurns(chatId: ChatId, deps: AdvanceOrderTakingDependencies): Done {
  const turns = await deps.findOpenTurnRefs(chatId);
  if (!turns.success) return turns;
  if (turns.data.length === 0) return ok(null);
  const messageIds = turns.data.map(({ messageId }) => messageId);
  const orders = await deps.readReplyState(chatId, messageIds);
  if (!orders.success) return orders;
  const undecided = await deps.findUndecidedNotices(messageIds);
  if (!undecided.success) return undecided;
  for (const messageId of messageIds.filter((id) => undecided.data.has(id))) {
    const settled = await deps.settleNotice(messageId, todaysNotice(orders.data.outcomes.get(messageId)!));
    if (!settled.success) return settled;
  }
  return deps.moveTurns(messageIds, { state: "closed", dueAt: null });
}

/**
 * Until the conversation exists, a taking writes nothing to the buyer: its saved messages end, the turns of one in progress are closed with
 * today's notice and nothing stays due. A stopped taking never keeps the chat from «Atiende solo».
 */
export async function advanceOrderTaking({ companyId, chatId }: AdvanceChat, deps: AdvanceOrderTakingDependencies): Done<AdvancedTaking> {
  const found = await deps.findUnfinishedTakings(chatId);
  if (!found.success) return found;
  if (found.data.length === 0) return ok({ inProgress: false });
  const advanced = await deps.transaction(async (): Done<AdvancedTaking> => {
    const locked = await deps.lockContact(found.data[0]!.contactId);
    if (!locked.success) return locked;
    const takings = await deps.findUnfinishedTakings(chatId);
    if (!takings.success) return takings;
    const settings = await deps.findSettings(companyId);
    if (!settings.success) return settings;
    const inProgress = takings.data.some((taking) => isInProgress(taking, settings.data));
    const leftover = await deps.findSavedTakingReply(chatId);
    if (!leftover.success) return leftover;
    // While the order is taken, a reply «Atiende solo» left is ended too.
    const saved = inProgress ? await deps.findSavedReplyMark(chatId) : ok(null);
    if (!saved.success) return saved;
    const ending = saved.data ?? (leftover.data && { id: leftover.data.id as BuyerReplyId, orderId: null, sendStartedAt: leftover.data.sendStartedAt });
    if (ending) {
      const ended = await endSaved(ending.id, ending.sendStartedAt, deps);
      if (!ended.success) return ended;
      if (ended.data?.kind === "in_doubt" && ending.orderId) {
        const linked = await deps.recordReplyLink({ id: ending.id, orderId: ending.orderId });
        if (!linked.success) return linked;
      }
    }
    if (inProgress) {
      const closed = await closeTurns(chatId, deps);
      if (!closed.success) return closed;
    }
    for (const taking of takings.data) {
      const rested = await deps.updateTaking(taking.id, { dueAt: null });
      if (!rested.success) return rested;
    }
    return ok({ inProgress });
  });
  if (!advanced.success) return advanced;
  deps.log.info({ event: "order_taking_advanced", companyId, chatId, inProgress: advanced.data.inProgress }, "order_taking_advanced");
  const published = await publishDecidedNotices({ companyId, chatId }, deps);
  return published.success ? advanced : published;
}
