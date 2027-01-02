import { ok } from "@shared/functional";
import { defaultKeywords } from "@shared/reply-keyword";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { Logger } from "@core/src/features/automatic-replies/application/reply-log";
import type { ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";
import { decideHandover } from "@core/src/features/automatic-replies/domain/taking/decide-handover";
import { hasKeyword } from "@core/src/features/automatic-replies/domain/taking/keyword";
import { isOwnMessage, ownCopyMinutes, type OwnMessage } from "@core/src/features/automatic-replies/domain/taking/own-message";
import type { OrderTaking, OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { emptyTakenData, mergeHandover } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import { takingOf } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import type { NewTaking, TakingPatch } from "@core/src/features/automatic-replies/application/taking/taking-store";
import type { RecentChatMessage } from "@core/src/features/chats/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { HandoverAnswer, SellerMessage, SellerMessageResult, SellerOrderPorts } from "@core/src/features/orders/application/reply-capabilities";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { HandoverInput } from "@core/src/features/orders/domain/reader/readings";
import type { TakingPurchase } from "@core/src/features/orders/domain/taking-purchase";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

type Failure = Readonly<{ code: "AI_PROVIDER_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
type Done<T = null> = Promise<Result<T, Failure>>;

const contextHours = 48;
const maxBuyerLines = 40;
const maxStoreLines = 10;
/** Enough rows to hold those lines, with the photos among them that say nothing. */
const contextRows = 200;
const windowMs = 24 * 3_600_000;

export type ReadSellerMessageDependencies = SellerOrderPorts & Readonly<{
  /** The settings in force. */
  findSettings: (companyId: CompanyId) => Done<ReplySettings>;
  /** Whether there is a number to take an order from. */
  connectionState: (companyId: CompanyId) => Done<"connected" | "not_connected">;
  findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
  findTakingOfOrder: (orderId: OrderId) => Done<OrderTaking | null>;
  /** Ended ones too: the data of an earlier purchase ends where its taking did. */
  findTakingsOfChat: (chatId: ChatId) => Done<readonly OrderTaking[]>;
  findOwnMessages: (chatId: ChatId, since: Date) => Done<readonly OwnMessage[]>;
  /** Newest first. */
  findRecentChat: (query: Readonly<{ chatId: ChatId; anchor: Date; messageId: ChatMessageId; limit: number; windowHours: number }>) => Done<readonly RecentChatMessage[]>;
  findLastBuyerMessage: (chatId: ChatId) => Done<Readonly<{ at: Date }> | null>;
  insertTaking: (taking: NewTaking) => Done<OrderTakingId>;
  updateTaking: (id: OrderTakingId, patch: TakingPatch) => Done<void>;
  /** Cancels the saved message of a taking of the chat whose send did not start. */
  cancelUnstartedMessages: (chatId: ChatId, at: Date) => Done;
  hasSentSince: (takingId: OrderTakingId, since: Date) => Done<boolean>;
  recordTeamNotice: (notice: TeamNotice) => Done<unknown>;
  transaction: <T>(work: () => Done<T>) => Done<T>;
  lockContact: (contactId: ContactId) => Done;
  clock: () => Date;
  log: Logger;
}>;

const ignored = ok({ kind: "ignored" as const });

type ReturnedTaking = Readonly<{ takingId: OrderTakingId; beforeFirstMessage: boolean }>;
/** The taking a handover started or went on with; null and false when it was refused for a chat without one. */
type Handed = Readonly<{ result: SellerMessageResult; takingId: OrderTakingId | null; continued: boolean }>;

async function isOwn(message: SellerMessage, deps: ReadSellerMessageDependencies): Done<boolean> {
  const own = await deps.findOwnMessages(message.chatId, new Date(message.receivedAt.getTime() - ownCopyMinutes * 60_000));
  return own.success ? ok(isOwnMessage(message, own.data)) : own;
}

/** The buyer's last messages and some of the store's among them, from where the data of this purchase can be. */
async function handoverContext(message: SellerMessage, purchase: TakingPurchase, deps: ReadSellerMessageDependencies):
  Done<Readonly<{ lines: HandoverInput["context"]; ids: readonly ChatMessageId[] }>> {
  const recent = await deps.findRecentChat({ chatId: message.chatId, anchor: message.sentAt, messageId: message.messageId, limit: contextRows, windowHours: contextHours });
  if (!recent.success) return recent;
  const takings = await deps.findTakingsOfChat(message.chatId);
  if (!takings.success) return takings;
  const ended = takings.data.flatMap((taking) => taking.finishedAt ?? []);
  const from = Math.max(purchase.since?.getTime() ?? 0, ...ended.map((at) => at.getTime()));
  let buyer = 0;
  let store = 0;
  const kept = recent.data.flatMap(({ id, direction, text, caption, sentAt }) => {
    const said = text ?? caption;
    if (!said || sentAt.getTime() < from) return [];
    const incoming = direction === "incoming";
    if (incoming ? ++buyer > maxBuyerLines : ++store > maxStoreLines) return [];
    return [{ id, from: incoming ? "buyer" as const : "store" as const, text: said }];
  }).reverse();
  return ok({ lines: kept.map(({ from: who, text }) => ({ from: who, text })), ids: kept.map(({ id }) => id) });
}

const record = (message: SellerMessage, outcomes: Parameters<ReadSellerMessageDependencies["recordOutcome"]>[1], deps: ReadSellerMessageDependencies) =>
  message.outcomeRecordedByCaller ? Promise.resolve(ok(null)) : deps.recordOutcome(message.messageId, outcomes);

/** The seller writing after the handover takes the chat back: Yoyos writes nothing more until it is handed over again. */
async function takeBack(message: SellerMessage, unclear: TeamNotice | null, deps: ReadSellerMessageDependencies): Done<SellerMessageResult> {
  let returnedTakings: ReturnedTaking[] = [];
  const taken = await deps.transaction(async (): Done<SellerMessageResult> => {
    returnedTakings = [];
    const locked = await deps.lockContact(message.contactId);
    if (!locked.success) return locked;
    const done = await deps.hasOutcome(message.messageId);
    if (!done.success) return done;
    if (done.data) return ignored;
    const takings = await deps.findUnfinishedTakings(message.chatId);
    if (!takings.success) return takings;
    if (unclear) {
      const noticed = await deps.recordTeamNotice(unclear);
      if (!noticed.success) return noticed;
    }
    const taken = takings.data.filter((taking) => taking.returnedAt === null && taking.handedOverAt < message.receivedAt);
    if (taken.length === 0) return ignored;
    const now = deps.clock();
    const cancelled = await deps.cancelUnstartedMessages(message.chatId, now);
    if (!cancelled.success) return cancelled;
    // Every notice before any taking: a notice of an order locks it.
    for (const taking of taken) {
      const sent = await deps.hasSentSince(taking.id, taking.handedOverAt);
      if (!sent.success) return sent;
      returnedTakings.push({ takingId: taking.id, beforeFirstMessage: !sent.data });
      if (sent.data) continue;
      const noticed = await deps.recordTeamNotice({ kind: "seller_wrote_first", data: {}, dedupeKey: `seller_wrote_first:${taking.id}:${taking.handedOverAt.getTime()}`,
        orderId: taking.orderId, messageId: message.messageId });
      if (!noticed.success) return noticed;
    }
    for (const taking of taken) {
      const returned = await deps.updateTaking(taking.id, { returnedAt: now, dueAt: now });
      if (!returned.success) return returned;
    }
    const recorded = await record(message, [{ kind: "seller_returned" }], deps);
    return recorded.success ? ok({ kind: "returned" }) : recorded;
  });
  if (taken.success) for (const returned of returnedTakings) deps.log.info({ event: "order_taking_returned", companyId: message.companyId, chatId: message.chatId,
    ...returned }, "order_taking_returned");
  return taken;
}

/** Starts the taking of the purchase, or goes on with its unfinished one; or tells the seller why not. */
async function handOver(message: SellerMessage, { data, language }: Pick<HandoverAnswer, "data" | "language">, purchase: TakingPurchase, deps: ReadSellerMessageDependencies): Done<Handed> {
  const conditions = await deps.startConditions(message.companyId);
  if (!conditions.success) return conditions;
  const buyer = await deps.findLastBuyerMessage(message.chatId);
  if (!buyer.success) return buyer;
  return deps.transaction(async (): Done<Handed> => {
    const locked = await deps.lockContact(message.contactId);
    if (!locked.success) return locked;
    const done = await deps.hasOutcome(message.messageId);
    if (!done.success) return done;
    if (done.data) return ok({ result: { kind: "ignored" }, takingId: null, continued: false });
    const unfinished = await deps.findUnfinishedTakings(message.chatId);
    if (!unfinished.success) return unfinished;
    const ofOrder = purchase.orderId ? await deps.findTakingOfOrder(purchase.orderId) : ok(null);
    if (!ofOrder.success) return ofOrder;
    // A purchase without an order is a new one: it goes on only with a taking that has none, never with the one of an earlier order.
    const taking = purchase.orderId ? takingOf(unfinished.data, purchase.orderId) : unfinished.data.find((one) => one.orderId === null) ?? null;
    const decision = decideHandover({
      alreadyTaking: taking !== null, takingEnded: ofOrder.data !== null && ofOrder.data.finishedAt !== null, hasClearProduct: purchase.hasClearProduct,
      hasPayment: purchase.hasPayment, orderClosed: purchase.closed, withoutStock: purchase.withoutStock, ...conditions.data,
      windowOpen: buyer.data !== null && message.receivedAt.getTime() - buyer.data.at.getTime() < windowMs,
    });
    const now = deps.clock();
    const about = { orderId: purchase.orderId, messageId: message.messageId };
    if (decision.kind === "refuse") {
      const noticed = await deps.recordTeamNotice({ kind: "handover_refused", data: { reason: decision.reason, productId: decision.productId },
        dedupeKey: `handover_refused:${message.messageId}`, ...about });
      if (!noticed.success) return noticed;
      const recorded = await record(message, [{ kind: "not_handed_over", reason: decision.reason }], deps);
      return recorded.success ? ok({ result: { kind: "not_handed_over", reason: decision.reason }, takingId: taking?.id ?? null, continued: false }) : recorded;
    }
    const known = mergeHandover(taking?.data ?? emptyTakenData, { ...data, language });
    const handed = { handoverMessageId: message.messageId, handedOverAt: message.receivedAt, dueAt: now, data: known };
    // Before the taking: a notice of an order locks it.
    if (purchase.leftOut) {
      const noticed = await deps.recordTeamNotice({ kind: "started_without_product", data: {}, dedupeKey: `started_without_product:${message.messageId}`, ...about });
      if (!noticed.success) return noticed;
    }
    let takingId = taking?.id ?? null;
    if (taking) {
      const updated = await deps.updateTaking(taking.id, { ...handed, returnedAt: null, ...(taking.orderId === null && purchase.orderId ? { orderId: purchase.orderId } : {}) });
      if (!updated.success) return updated;
    } else {
      const inserted = await deps.insertTaking({ ...handed, chatId: message.chatId, contactId: message.contactId, orderId: purchase.orderId });
      if (!inserted.success) return inserted;
      takingId = inserted.data;
    }
    const recorded = await record(message, [{ kind: "handed_over" }], deps);
    return recorded.success ? ok({ result: { kind: "handed_over" }, takingId, continued: taking !== null }) : recorded;
  });
}

/** What a seller message with the keyword ended in; never what it says. */
function reportHandover(message: SellerMessage, startedAt: Date, answered: Readonly<{ result: string; reason?: string; takingId?: OrderTakingId | null; continued?: boolean }>,
  deps: ReadSellerMessageDependencies) {
  deps.log.info({ event: "order_taking_handover", companyId: message.companyId, chatId: message.chatId, messageId: message.messageId, result: answered.result,
    reason: answered.reason, takingId: answered.takingId ?? null, continued: answered.continued ?? false, durationMs: deps.clock().getTime() - startedAt.getTime() }, "order_taking_handover");
}

/** What a message the seller wrote means for the order Yoyos takes in the chat. Safe to run again: the outcome is recorded with what it writes. */
export async function readSellerMessage(message: SellerMessage, deps: ReadSellerMessageDependencies, signal: AbortSignal): Done<SellerMessageResult> {
  const startedAt = deps.clock();
  const settings = await deps.findSettings(message.companyId);
  if (!settings.success) return settings;
  const { mode, switchedOnAt, keyword } = settings.data;
  if (mode !== "takes_order" || message.fromHistory || (switchedOnAt && message.receivedAt < switchedOnAt)) return ignored;
  const words = keyword ? [keyword] : Object.values(defaultKeywords);
  const hasWord = words.some((word) => message.text !== null && hasKeyword(message.text, word));
  // Every business takes orders: without a number the keyword hands nothing over, and the message counts as any other.
  let handsOver = false;
  if (hasWord) {
    const connection = await deps.connectionState(message.companyId);
    if (!connection.success) return connection;
    handsOver = connection.data === "connected";
  }
  if (!handsOver) {
    const takings = await deps.findUnfinishedTakings(message.chatId);
    if (!takings.success) return takings;
    if (takings.data.length === 0) return ignored;
  }
  const own = await isOwn(message, deps);
  if (!own.success) return own;
  if (own.data) return ignored;
  if (!handsOver) return takeBack(message, null, deps);

  const purchase = await deps.readPurchase(message.chatId, new Date(message.sentAt.getTime() - contextHours * 3_600_000));
  if (!purchase.success) return purchase;
  const context = await handoverContext(message, purchase.data, deps);
  if (!context.success) return context;
  const answer = await deps.readHandover(message, { sellerText: message.text!, purchase: purchase.data, context: context.data.lines }, context.data.ids, signal);
  if (!answer.success) return answer;
  if (answer.data.handsOver === "yes") {
    const handed = await handOver(message, answer.data, purchase.data, deps);
    if (!handed.success) return handed;
    const { result, takingId, continued } = handed.data;
    if (result.kind !== "ignored") reportHandover(message, startedAt, { result: result.kind, reason: result.kind === "not_handed_over" ? result.reason : undefined, takingId, continued }, deps);
    return ok(result);
  }
  const unclear: TeamNotice | null = answer.data.handsOver === "unsure"
    ? { kind: "handover_unclear", data: {}, dedupeKey: `handover_unclear:${message.messageId}`, orderId: purchase.data.orderId, messageId: message.messageId } : null;
  const taken = await takeBack(message, unclear, deps);
  if (taken.success) reportHandover(message, startedAt, { result: answer.data.handsOver }, deps);
  return taken;
}

