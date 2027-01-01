import { isDeepStrictEqual } from "node:util";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { replyRedeliveryMs, replySendDeadlineMs } from "@core/src/features/automatic-replies/application/policy";
import type { BuyerReplyId, ReplySender, SendOutcome } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ChatLine, ReplyText } from "@core/src/features/automatic-replies/application/write-reply";
import type { SentReply } from "@core/src/features/automatic-replies/application/open-reply-reading";
import { coveredTurns, noticeWithoutReply, planReply, type PlannedTurn, type ReplyPlan, type ReplyState } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { OrderTakingId, TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import { defaultPauseMinutes, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";
import { canMoveReply, type ReplyStatus, type ReplyWriter, type TurnState } from "@core/src/features/automatic-replies/domain/reply-status";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatMessageOutcome, ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import { noticeOfPositions } from "@core/src/features/orders/notice-composition";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ReplyReading } from "@core/src/features/orders/domain/reply-facts";
import type { ReplyOrdersState } from "@core/src/features/orders/domain/reply-state";
import type { Logger } from "@core/src/features/automatic-replies/application/reply-log";

export type AdvanceFailure = Readonly<{ code: string; message: string }>;
type Done<T = null> = Promise<Result<T, AdvanceFailure>>;

export type UnfinishedTurnState = Exclude<TurnState, "closed">;
export type ChatTurn = Readonly<{
  messageId: ChatMessageId; state: UnfinishedTurnState; reading: ReplyReading; replyMessageId: ChatMessageId | null;
  /** When its message counts from. */
  at: Date; receivedAt: Date; text: string | null; contactId: ContactId;
}>;
type StoredMessage = Readonly<{
  id: BuyerReplyId; chatId: ChatId; text: string; writtenBy: ReplyWriter; status: ReplyStatus;
  /** Kept after the reply is settled: it tells whose send left it so. */
  sendStartedAt: Date | null; contactId: ContactId;
}>;
/** A reply to the buyer, keyed by the newest message it covers. */
export type AnswerReply = StoredMessage & Readonly<{ purpose: null; messageId: ChatMessageId; content: ReplyContent }>;
/** A message of an order taking; it may answer no buyer message. */
export type TakingReply = StoredMessage & Readonly<{ purpose: TakingPurpose; takingId: OrderTakingId; messageId: ChatMessageId | null; content: TakingContent }>;
export type ReplyRecord = AnswerReply | TakingReply;
export type ReplyWrite = Pick<AnswerReply, "id" | "messageId" | "chatId" | "content" | "text" | "writtenBy">;
export type SavedReplyMark = Readonly<{ id: BuyerReplyId; orderId: OrderId | null; sendStartedAt: Date | null; contactId: ContactId }>;
export type TurnRef = Readonly<{ messageId: ChatMessageId; contactId: ContactId }>;
export type BuyerLanguageFact = Readonly<{ language: BuyerLanguage; otherLanguage: boolean }>;

/** Every call runs in the context of the company. */
export type AdvanceChatRepliesDependencies = Readonly<{
  transaction: <T>(work: () => Done<T>) => Done<T>;
  /** The lock the reading takes, so a message of the chat is read before or after this transaction, never during it. */
  lockContact: (contactId: ContactId) => Done<null>;
  findChatTurns: (chatId: ChatId) => Done<readonly ChatTurn[]>;
  /** The saved reply of the chat, never a message of a taking; `findSavedReplyMark` answers either, so giving a chat up releases it. */
  findSavedReply: (chatId: ChatId) => Done<AnswerReply | null>;
  findReplyOfMessage: (messageId: ChatMessageId) => Done<ReplyRecord | null>;
  /** Each write of a reply answers false, and changes nothing, when the row is not in the state the call expects. */
  saveReply: (reply: ReplyWrite) => Done<boolean>;
  rewriteReply: (reply: ReplyWrite) => Done<boolean>;
  markSendStarted: (replyId: BuyerReplyId, from: Date | null, to: Date | null) => Done<boolean>;
  settleReply: (replyId: BuyerReplyId, from: Readonly<{ state: "saved" | "in_doubt"; sendStartedAt: Date | null }>, status: ReplyStatus, at: Date) => Done<boolean>;
  findSavedReplyMark: (chatId: ChatId) => Done<SavedReplyMark | null>;
  findOpenTurnRefs: (chatId: ChatId) => Done<readonly TurnRef[]>;
  findLastBuyerLanguage: (chatId: ChatId) => Done<BuyerLanguageFact | null>;
  moveTurns: (messageIds: readonly ChatMessageId[], move: Readonly<{ state: TurnState; dueAt: Date | null; replyMessageId?: ChatMessageId | null }>) => Done<null>;
  findUnclaimedNotices: (chatId: ChatId, now: Date) => Done<readonly ChatMessageId[]>;
  findSettings: (companyId: CompanyId) => Done<ReplySettings | null>;
  findFeatureSwitchedOnAt: (companyId: CompanyId) => Done<Date | null>;
  /** The latest messages of Yoyos in the chat that were sent up to `until`, newest first. */
  findSentReplies: (chatId: ChatId, until: Date) => Done<readonly SentReply[]>;
  /** Of every message of Yoyos in the chat, whatever its state. */
  findOwnExternalIds: (chatId: ChatId) => Done<readonly string[]>;
  findLastSellerMessageTime: (chatId: ChatId, excludedExternalIds: readonly string[]) => Done<Date | null>;
  findLastBuyerMessage: (chatId: ChatId) => Done<Readonly<{ at: Date; sentAt: Date | null }> | null>;
  /** The chat just before a message, oldest first. */
  findRecentChat: (chatId: ChatId, before: Readonly<{ messageId: ChatMessageId; at: Date }>) => Done<readonly Readonly<ChatLine & { at: Date }>[]>;
  readReplyState: (chatId: ChatId, messageIds: readonly ChatMessageId[]) => Done<ReplyOrdersState>;
  settleNotice: (messageId: ChatMessageId, decision: NoticeDecision) => Done<null>;
  findUndecidedNotices: (messageIds: readonly ChatMessageId[]) => Done<ReadonlySet<ChatMessageId>>;
  recordReplyLink: (link: Readonly<{ id: BuyerReplyId; orderId: OrderId }>) => Done<null>;
  composeText: (input: Readonly<{ companyId: CompanyId; replyId: BuyerReplyId; content: ReplyContent; recentChat: readonly ChatLine[]; buyerText: string }>, signal: AbortSignal) => Promise<ReplyText>;
  fixedText: (content: ReplyContent) => string;
  sender: Pick<ReplySender, "send">;
  publishNotice: (payload: Readonly<{ companyId: CompanyId; messageId: ChatMessageId }>) => Done<unknown>;
  newReplyId: () => BuyerReplyId;
  clock: () => Date;
  signalAfter: (ms: number) => AbortSignal;
  log: Logger;
}>;

export type AdvanceChat = Readonly<{ companyId: CompanyId; chatId: ChatId }>;
/** `lastAttempt`: the job will not be retried, so a retryable refusal is final. */
export type AdvanceContext = Readonly<{ signal: AbortSignal; lastAttempt: boolean; attempt: number }>;

const recentChatLines = 10;
const replyWindowMs = 24 * 3_600_000;

const stockNoticeKinds = new Set(["short_stock", "without_stock"]);
const isStockNotice = (decision: NoticeDecision) => decision.kind === "reply" && stockNoticeKinds.has(decision.notice.kind);
/** What the message would have told the seller without a reply; `none` when that is nothing, so no notice is left to publish. */
export function todaysNotice(outcomes: ChatMessageOutcomes): NoticeDecision {
  const positions = outcomes.map((_, position) => position);
  return noticeOfPositions(outcomes, positions) ? { kind: "outcomes", positions, others: [] } : { kind: "none" };
}

/** Outcomes that change the order or what it waits for. */
const orderChanges: ReadonlySet<ChatMessageOutcome["kind"]> = new Set(["added", "removed", "quantity_lowered", "quantity_changed", "variant_changed",
  "pending_created", "pending_updated", "pending_completed", "pending_split", "pending_ended"]);

const withoutLink = (content: ReplyContent) => ({ ...content, complete: content.complete && { ...content.complete, link: "" } });

/** A reply that did not leave, or may not have: its newest message tells the seller, the others keep what the plan gave them. */
function failedNotices(turns: readonly ChatTurn[], planned: ReadonlyMap<ChatMessageId, NoticeDecision>): ReadonlyMap<ChatMessageId, NoticeDecision> {
  const notices = new Map(planned);
  const newest = turns.at(-1);
  if (newest) notices.set(newest.messageId, { kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: (planned.get(newest.messageId)?.kind ?? "none") !== "none" });
  return notices;
}

/** A turn is saved in the transaction that records the outcomes of its message. */
const outcomesOf = (state: ReplyOrdersState, messageId: ChatMessageId): ChatMessageOutcomes => state.outcomes.get(messageId)!;

const plannedTurn = (turn: ChatTurn, state: ReplyOrdersState, waitedForPause: boolean): PlannedTurn =>
  ({ messageId: turn.messageId, outcomes: outcomesOf(state, turn.messageId), reading: turn.reading, waitedForPause });

/** What the business, the seller and the replies already sent say about the chat right now. */
type Situation = Readonly<{
  now: Date;
  /** Null while the feature or «Atiende solo» is off; a message that reached core before is never answered. */
  allowedSince: Date | null;
  sellerLast: Date | null;
  /** Null while no pause can be in force. */
  pauseEnd: Date | null;
  sent: readonly SentReply[];
  buyerLanguage: BuyerLanguageFact | null;
}>;

async function readSituation({ companyId, chatId }: AdvanceChat, deps: AdvanceChatRepliesDependencies): Done<Situation> {
  const now = deps.clock();
  const settings = await deps.findSettings(companyId);
  if (!settings.success) return settings;
  const feature = await deps.findFeatureSwitchedOnAt(companyId);
  if (!feature.success) return feature;
  const sent = await deps.findSentReplies(chatId, now);
  if (!sent.success) return sent;
  const own = await deps.findOwnExternalIds(chatId);
  if (!own.success) return own;
  const sellerLast = await deps.findLastSellerMessageTime(chatId, own.data);
  if (!sellerLast.success) return sellerLast;
  const language = await deps.findLastBuyerLanguage(chatId);
  if (!language.success) return language;
  // Only «Atiende solo» answers: with «Solo toma el pedido» a waiting turn is closed like with «Apagado».
  const switchedOnAt = settings.data?.mode === "attends" ? settings.data.switchedOnAt : null;
  const allowedSince = switchedOnAt && feature.data ? new Date(Math.max(switchedOnAt.getTime(), feature.data.getTime())) : null;
  const pauseMs = (settings.data?.pauseMinutes ?? defaultPauseMinutes) * 60_000;
  return ok({ now, allowedSince, sellerLast: sellerLast.data, pauseEnd: sellerLast.data && new Date(sellerLast.data.getTime() + pauseMs), sent: sent.data,
    buyerLanguage: language.data });
}

const isAllowed = (turn: ChatTurn, { allowedSince }: Situation) => allowedSince !== null && turn.receivedAt >= allowedSince;
const paused = ({ now, pauseEnd }: Situation) => pauseEnd !== null && now < pauseEnd;

/** The state of the chat as the plan reads it, with what sent replies already asked and denied. */
function replyState(orders: ReplyOrdersState, turns: readonly PlannedTurn[], situation: Situation): ReplyState {
  const sent = [...situation.sent].reverse().filter((reply) => reply.purpose === null);
  const { order, pendings, unrecognized, products, variants, link, countryLanguage } = orders;
  const said = situation.buyerLanguage;
  return { order, pendings, unrecognized, products, variants, link, countryLanguage, turns,
    asked: sent.flatMap(({ content }) => content.question ?? []),
    denied: sent.flatMap(({ content }) => content.unavailable),
    lastLanguage: said ? (said.otherLanguage ? countryLanguage : said.language) : null };
}

/** Decides the notices of these turns that nobody decided yet; a stock failure is a notice of its own, so it is decided again. */
async function decideNotices(messageIds: readonly ChatMessageId[], notices: ReadonlyMap<ChatMessageId, NoticeDecision>, deps: AdvanceChatRepliesDependencies): Done {
  const undecided = await deps.findUndecidedNotices(messageIds);
  if (!undecided.success) return undecided;
  return settleNotices(messageIds.filter((id) => undecided.data.has(id) || isStockNotice(notices.get(id) ?? { kind: "none" })), notices, deps);
}

async function settleNotices(messageIds: readonly ChatMessageId[], notices: ReadonlyMap<ChatMessageId, NoticeDecision>, deps: AdvanceChatRepliesDependencies): Done {
  for (const messageId of messageIds) {
    const decision = notices.get(messageId);
    if (!decision) continue;
    const settled = await deps.settleNotice(messageId, decision);
    if (!settled.success) return settled;
  }
  return ok(null);
}

const close = (turns: readonly ChatTurn[], deps: AdvanceChatRepliesDependencies) => deps.moveTurns(turns.map((turn) => turn.messageId), { state: "closed", dueAt: null });

/** The turns of the chat that no saved reply covers, once its contact is locked: null without any. */
async function lockedTurns(chatId: ChatId, deps: AdvanceChatRepliesDependencies): Done<readonly ChatTurn[]> {
  const found = await deps.findChatTurns(chatId);
  if (!found.success || found.data.length === 0) return found;
  const locked = await deps.lockContact(found.data[0]!.contactId);
  if (!locked.success) return locked;
  return deps.findChatTurns(chatId);
}

type Planned = Readonly<{ replyId: BuyerReplyId; content: ReplyContent; covered: readonly ChatTurn[] }>;

/** The first transaction: closes what gets no reply, holds what a pause holds and plans the rest. */
async function plan(input: AdvanceChat, deps: AdvanceChatRepliesDependencies): Done<Planned | null> {
  const locked = await lockedTurns(input.chatId, deps);
  if (!locked.success) return locked;
  const turns = locked.data.filter((turn) => turn.state !== "replied");
  if (turns.length === 0) return ok(null);
  const read = await readSituation(input, deps);
  if (!read.success) return read;
  const situation = read.data;
  const orders = await deps.readReplyState(input.chatId, turns.map((turn) => turn.messageId));
  if (!orders.success) return orders;
  const { sellerLast, pauseEnd } = situation;
  // Arrived during the pause the seller's last message opened, however late the job runs.
  const waited = (turn: ChatTurn) => turn.state === "waiting" || (sellerLast !== null && pauseEnd !== null && turn.at > sellerLast && turn.at < pauseEnd);

  const notAllowed = turns.filter((turn) => !isAllowed(turn, situation));
  const answered = turns.filter((turn) => isAllowed(turn, situation) && sellerLast !== null && turn.at <= sellerLast);
  const rest = turns.filter((turn) => !notAllowed.includes(turn) && !answered.includes(turn));
  const state = replyState(orders.data, rest.map((turn) => plannedTurn(turn, orders.data, waited(turn))), situation);
  const withoutReply = (list: readonly ChatTurn[]) => new Map(list.map((turn) => [turn.messageId, noticeWithoutReply(plannedTurn(turn, orders.data, true), state)]));

  const off = await settleNotices(notAllowed.map((turn) => turn.messageId),
    new Map(notAllowed.map((turn) => [turn.messageId, todaysNotice(outcomesOf(orders.data, turn.messageId))])), deps);
  if (!off.success) return off;
  const already = await decideNotices(answered.map((turn) => turn.messageId), withoutReply(answered), deps);
  if (!already.success) return already;
  const gone = await close([...notAllowed, ...answered], deps);
  if (!gone.success) return gone;
  if (rest.length === 0) return ok(null);

  const logPlan = (result: "reply" | "none" | "waiting", content: ReplyContent | null) => deps.log.info({ event: "buyer_reply_planned", companyId: input.companyId,
    chatId: input.chatId, messageId: rest.at(-1)!.messageId, turns: rest.length, result, hasQuestion: Boolean(content?.question), hasLink: Boolean(content?.complete),
    waitUntil: result === "waiting" ? pauseEnd?.toISOString() : undefined }, "buyer_reply_planned");

  if (paused(situation)) {
    const held = await deps.moveTurns(rest.map((turn) => turn.messageId), { state: "waiting", dueAt: pauseEnd });
    if (!held.success) return held;
    const decided = await decideNotices(rest.map((turn) => turn.messageId), withoutReply(rest), deps);
    if (!decided.success) return decided;
    logPlan("waiting", null);
    return ok(null);
  }

  const planned = planReply(state);
  const covered = planned.kind === "reply" ? coveredTurns(state.turns).map((turn) => turn.messageId) : [];
  const uncovered = rest.filter((turn) => !covered.includes(turn.messageId));
  const decided = await decideNotices(uncovered.map((turn) => turn.messageId), planned.notices, deps);
  if (!decided.success) return decided;
  const closed = await close(uncovered, deps);
  if (!closed.success) return closed;
  logPlan(planned.kind, planned.kind === "reply" ? planned.content : null);
  if (planned.kind === "none") return ok(null);
  const answering = rest.filter((turn) => covered.includes(turn.messageId));
  const previous = await deps.findReplyOfMessage(answering.at(-1)!.messageId);
  if (!previous.success) return previous;
  // One buyer message never has two replies: a row that cannot go back to saved ends the turns.
  if (previous.data && (previous.data.purpose !== null || !canMoveReply(previous.data.status, "saved"))) {
    const settled = await settleNotices(covered, planned.notices, deps);
    if (!settled.success) return settled;
    const ended = await close(answering, deps);
    return ended.success ? ok(null) : ended;
  }
  return ok({ replyId: previous.data?.id ?? deps.newReplyId(), content: planned.content, covered: answering });
}

/** Writes the text with no transaction open and keeps the reply as saved, its turns linked to it: null when another run got there first. */
async function writeAndSave(input: AdvanceChat, planned: Planned, deps: AdvanceChatRepliesDependencies, signal: AbortSignal): Done<AnswerReply | null> {
  const { covered, content, replyId } = planned;
  const first = covered[0]!;
  const messageId = covered.at(-1)!.messageId;
  const recent = await deps.findRecentChat(input.chatId, { messageId: first.messageId, at: first.at });
  if (!recent.success) return recent;
  const sent = await deps.findSentReplies(input.chatId, first.at);
  if (!sent.success) return sent;
  const recentChat = [...recent.data, ...sent.data.map((reply) => ({ from: "store" as const, text: reply.text, at: reply.at }))]
    .sort((one, other) => one.at.getTime() - other.at.getTime()).slice(-recentChatLines).map(({ from, text }) => ({ from, text }));
  const written = await deps.composeText({ companyId: input.companyId, replyId, content, recentChat, buyerText: covered.flatMap((turn) => turn.text ?? []).join("\n") }, signal);
  return deps.transaction(async (): Done<AnswerReply | null> => {
    const locked = await deps.lockContact(first.contactId);
    if (!locked.success) return locked;
    const turns = await deps.findChatTurns(input.chatId);
    if (!turns.success) return turns;
    const free = new Set(turns.data.filter((turn) => turn.state !== "replied").map((turn) => turn.messageId));
    if (!covered.every((turn) => free.has(turn.messageId))) return ok(null);
    const previous = await deps.findReplyOfMessage(messageId);
    if (!previous.success) return previous;
    if (previous.data && (previous.data.purpose !== null || !canMoveReply(previous.data.status, "saved"))) return ok(null);
    // A reused row keeps the id it was created with.
    const reply = { id: previous.data?.id ?? replyId, messageId, chatId: input.chatId, content, ...written };
    const saved = await deps.saveReply(reply);
    if (!saved.success) return saved;
    if (!saved.data) return ok(null);
    const linked = await deps.moveTurns(covered.map((turn) => turn.messageId),
      { state: "replied", replyMessageId: messageId, dueAt: new Date(deps.clock().getTime() + replyRedeliveryMs) });
    return linked.success ? ok({ ...reply, purpose: null, status: { kind: "saved" as const, sendStartedAt: null }, sendStartedAt: null, contactId: first.contactId }) : linked;
  });
}

/** The plan rebuilt over the turns a saved reply covers, and the newer turns that may replace it. */
async function replan(input: AdvanceChat, reply: AnswerReply, situation: Situation, turns: readonly ChatTurn[], deps: AdvanceChatRepliesDependencies):
  Done<Readonly<{ plan: ReplyPlan; orders: ReplyOrdersState; newerChanged: boolean }>> {
  const covered = turns.filter((turn) => turn.replyMessageId === reply.messageId && turn.state === "replied");
  const newer = turns.filter((turn) => turn.state !== "replied");
  const orders = await deps.readReplyState(input.chatId, [...covered, ...newer].map((turn) => turn.messageId));
  if (!orders.success) return orders;
  const newerChanged = newer.some((turn) => {
    const planned = plannedTurn(turn, orders.data, false);
    return coveredTurns([planned]).length > 0 && planned.outcomes.some((outcome) => orderChanges.has(outcome.kind));
  });
  return ok({ plan: planReply(replyState(orders.data, covered.map((turn) => plannedTurn(turn, orders.data, false)), situation)), orders: orders.data, newerChanged });
}

function logSettled(input: AdvanceChat, reply: AnswerReply, status: ReplyStatus, turns: readonly ChatTurn[], attempt: number, deps: AdvanceChatRepliesDependencies) {
  const level = status.kind === "not_sent" || status.kind === "in_doubt" ? "warn" : "info";
  const first = turns[0];
  deps.log[level]({ event: "buyer_reply_settled", companyId: input.companyId, replyId: reply.id, state: status.kind,
    reason: status.kind === "not_sent" || status.kind === "cancelled" ? status.reason : undefined, attempt,
    messageToSettledMs: first ? Math.max(0, deps.clock().getTime() - first.receivedAt.getTime()) : undefined }, "buyer_reply_settled");
}

/** `ended`: this run closed the reply without sending. `lost`: another run changed it, so this one stops. */
type Look = Readonly<{ reply: AnswerReply; mark: Date; notices: ReadonlyMap<ChatMessageId, NoticeDecision> }> | "ended" | "lost";

/** Ends a saved reply with its result, its link action, notices and turns: false, and nothing written, when the reply is no longer as expected. */
async function conclude(input: AdvanceChat, reply: AnswerReply, mark: Date | null, status: ReplyStatus, turns: readonly ChatTurn[],
  planned: ReadonlyMap<ChatMessageId, NoticeDecision>, deps: AdvanceChatRepliesDependencies, attempt: number): Done<boolean> {
  const moved = await deps.settleReply(reply.id, { state: "saved", sendStartedAt: mark }, status, deps.clock());
  if (!moved.success || !moved.data) return moved;
  if (status.kind !== "not_sent" && reply.content.complete) {
    const linked = await deps.recordReplyLink({ id: reply.id, orderId: reply.content.complete.orderId });
    if (!linked.success) return linked;
  }
  const settled = await settleNotices(turns.map((turn) => turn.messageId), status.kind === "sent" ? planned : failedNotices(turns, planned), deps);
  if (!settled.success) return settled;
  const closed = await close(turns, deps);
  if (!closed.success) return closed;
  logSettled(input, reply, status, turns, attempt, deps);
  return ok(true);
}

/** The reply as it is once its contact is locked. */
async function lockedReply(reply: AnswerReply, deps: AdvanceChatRepliesDependencies): Done<ReplyRecord | null> {
  const locked = await deps.lockContact(reply.contactId);
  return locked.success ? deps.findReplyOfMessage(reply.messageId) : locked;
}

/** The second look, on current data, right before sending: it claims the send, or ends the reply when it does not leave. */
async function lastLook(input: AdvanceChat, seen: AnswerReply, deps: AdvanceChatRepliesDependencies, attempt: number): Done<Look> {
  const current = await lockedReply(seen, deps);
  if (!current.success) return current;
  if (!current.data || current.data.purpose !== null || current.data.status.kind !== "saved") return ok("lost");
  const saved = current.data;
  const found = await deps.findChatTurns(input.chatId);
  if (!found.success) return found;
  const turns = found.data.filter((turn) => turn.replyMessageId === saved.messageId && turn.state === "replied");
  const messageIds = turns.map((turn) => turn.messageId);
  const read = await readSituation(input, deps);
  if (!read.success) return read;
  const situation = read.data;
  const rebuilt = await replan(input, saved, situation, found.data, deps);
  if (!rebuilt.success) return rebuilt;
  const { plan: rebuiltPlan, orders, newerChanged } = rebuilt.data;

  // A send that started and has no result is never repeated.
  if (saved.sendStartedAt) {
    const doubted = await conclude(input, saved, saved.sendStartedAt, { kind: "in_doubt" }, turns, rebuiltPlan.notices, deps, attempt);
    return doubted.success ? ok(doubted.data ? "ended" : "lost") : doubted;
  }

  const stop = async (status: ReplyStatus, then: () => Done): Done<Look> => {
    const moved = await deps.settleReply(saved.id, { state: "saved", sendStartedAt: null }, status, situation.now);
    if (!moved.success) return moved;
    if (!moved.data) return ok("lost");
    const done = await then();
    if (!done.success) return done;
    logSettled(input, saved, status, turns, attempt, deps);
    return ok("ended");
  };
  /** Closes the turns with these notices. */
  const end = async (notices: ReadonlyMap<ChatMessageId, NoticeDecision>): Done => {
    const settled = await settleNotices(messageIds, notices, deps);
    return settled.success ? close(turns, deps) : settled;
  };
  const without = () => new Map(turns.map((turn) => [turn.messageId,
    noticeWithoutReply(plannedTurn(turn, orders, true), replyState(orders, [], situation))]));

  const lastCovered = turns.length === 0 ? null : Math.max(...turns.map((turn) => turn.at.getTime()));
  if (lastCovered === null) return stop({ kind: "cancelled", reason: "superseded" }, async () => ok(null));
  if (situation.sellerLast && situation.sellerLast.getTime() > lastCovered) {
    return stop({ kind: "cancelled", reason: "seller_wrote" }, async () => {
      const decided = await decideNotices(messageIds, new Map(messageIds.map((id) => [id, { kind: "none" }])), deps);
      return decided.success ? close(turns, deps) : decided;
    });
  }
  if (paused(situation)) {
    return stop({ kind: "cancelled", reason: "seller_wrote" }, async () => {
      const held = await deps.moveTurns(messageIds, { state: "waiting", dueAt: situation.pauseEnd, replyMessageId: null });
      return held.success ? decideNotices(messageIds, without(), deps) : held;
    });
  }
  if (turns.some((turn) => !isAllowed(turn, situation))) {
    return stop({ kind: "cancelled", reason: "switched_off" }, () => end(new Map(turns.map((turn) => [turn.messageId, todaysNotice(outcomesOf(orders, turn.messageId))]))));
  }

  const buyer = await deps.findLastBuyerMessage(input.chatId);
  if (!buyer.success) return buyer;
  const unsendable = !buyer.data || buyer.data.sentAt === null ? "unknown_time" as const
    : situation.now.getTime() - buyer.data.at.getTime() >= replyWindowMs ? "window_closed" as const : null;
  if (unsendable) return stop({ kind: "not_sent", reason: unsendable }, () => end(failedNotices(turns, rebuiltPlan.notices)));

  const differs = rebuiltPlan.kind === "none" || !isDeepStrictEqual(withoutLink(rebuiltPlan.content), withoutLink(saved.content));
  if (differs && newerChanged) {
    return stop({ kind: "cancelled", reason: "superseded" }, () => deps.moveTurns(messageIds, { state: "open", dueAt: situation.now, replyMessageId: null }));
  }
  if (rebuiltPlan.kind === "none") {
    const short = [...rebuiltPlan.notices.values()].some(isStockNotice);
    return stop(short ? { kind: "not_sent", reason: "out_of_stock" } : { kind: "cancelled", reason: "superseded" }, () => end(rebuiltPlan.notices));
  }

  const { content } = rebuiltPlan;
  const oldLink = saved.content.complete?.link;
  const newLink = content.complete?.link;
  const reply: AnswerReply = differs ? { ...saved, content, text: deps.fixedText(content), writtenBy: "fixed" }
    : oldLink && newLink && oldLink !== newLink ? { ...saved, content, text: saved.text.replaceAll(oldLink, newLink) } : saved;
  if (reply !== saved) {
    const rewritten = await deps.rewriteReply(reply);
    if (!rewritten.success) return rewritten;
    if (!rewritten.data) return ok("lost");
  }
  const started = await deps.markSendStarted(reply.id, null, situation.now);
  if (!started.success) return started;
  return ok(started.data ? { reply, mark: situation.now, notices: rebuiltPlan.notices } : "lost");
}

/** The exit towards the buyer, with no transaction open. Whatever cannot be told apart from a message that left is in doubt. */
async function send(input: AdvanceChat, { reply, mark }: Exclude<Look, string>, deps: AdvanceChatRepliesDependencies, signal: AbortSignal): Promise<SendOutcome> {
  const deadline = AbortSignal.any([signal, deps.signalAfter(replySendDeadlineMs)]);
  // The job was stopped before the call: certainly nothing left.
  if (deadline.aborted) return { kind: "not_sent", reason: "other", retryable: true };
  let abort: (() => void) | undefined;
  const expired = new Promise<SendOutcome>((resolve) => {
    abort = () => resolve({ kind: "in_doubt" });
    deadline.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([deps.sender.send({ companyId: input.companyId, replyId: reply.id, chatId: reply.chatId, message: { kind: "text", text: reply.text }, startedAt: mark }, deadline), expired]);
  } catch (cause) {
    deps.log.error({ event: "buyer_reply_send_failed", companyId: input.companyId, replyId: reply.id, err: cause }, "buyer_reply_send_failed");
    return { kind: "in_doubt" };
  } finally {
    if (abort) deadline.removeEventListener("abort", abort);
  }
}

/** The last transaction: the result, the link action, the notices and the turns, together. */
async function settle(input: AdvanceChat, { reply, mark, notices }: Exclude<Look, string>, outcome: SendOutcome, deps: AdvanceChatRepliesDependencies, attempt: number): Done<Finished> {
  return deps.transaction(async (): Done<Finished> => {
    const locked = await deps.lockContact(reply.contactId);
    if (!locked.success) return locked;
    const found = await deps.findChatTurns(input.chatId);
    if (!found.success) return found;
    const turns = found.data.filter((turn) => turn.replyMessageId === reply.messageId && turn.state === "replied");
    const now = deps.clock();
    const status: ReplyStatus = outcome.kind === "sent" ? { kind: "sent", at: now, externalMessageId: outcome.externalMessageId }
      : outcome.kind === "in_doubt" ? { kind: "in_doubt" } : { kind: "not_sent", reason: outcome.reason };
    const concluded = await conclude(input, reply, mark, status, turns, notices, deps, attempt);
    if (!concluded.success) return concluded;
    if (concluded.data) return ok("ended");
    // Another run left it in doubt while this send was out: only what is now known changes, the rest is already written.
    if (status.kind === "sent") {
      const confirmed = await deps.settleReply(reply.id, { state: "in_doubt", sendStartedAt: mark }, status, now);
      if (!confirmed.success) return confirmed;
      if (confirmed.data) logSettled(input, reply, status, turns, attempt, deps);
    }
    return ok("lost");
  });
}

/** Gives a refused send back to be retried: false when the reply is no longer this run's. */
const release = ({ reply, mark }: Exclude<Look, string>, deps: AdvanceChatRepliesDependencies): Done<boolean> => deps.transaction(async () => {
  const locked = await deps.lockContact(reply.contactId);
  return locked.success ? deps.markSendStarted(reply.id, mark, null) : locked;
});

type Finished = "ended" | "lost";

/** Takes a saved reply to its end. */
async function finish(input: AdvanceChat, saved: AnswerReply, deps: AdvanceChatRepliesDependencies, context: AdvanceContext): Done<Finished> {
  const looked = await deps.transaction(() => lastLook(input, saved, deps, context.attempt));
  if (!looked.success) return looked;
  if (typeof looked.data === "string") return ok(looked.data);
  const outcome = await send(input, looked.data, deps, context.signal);
  if (outcome.kind === "not_sent" && outcome.retryable && !context.lastAttempt) {
    const released = await release(looked.data, deps);
    if (!released.success) return released;
    return released.data ? err({ code: "REPLY_NOT_SENT_YET", message: "The reply was refused for now and is retried" }) : ok("lost");
  }
  return settle(input, looked.data, outcome, deps, context.attempt);
}

async function advance(input: AdvanceChat, deps: AdvanceChatRepliesDependencies, context: AdvanceContext): Done {
  const saved = await deps.findSavedReply(input.chatId);
  if (!saved.success) return saved;
  if (saved.data) {
    const finished = await finish(input, saved.data, deps, context);
    if (!finished.success) return finished;
    if (finished.data === "lost") return ok(null);
  }
  const planned = await deps.transaction(() => plan(input, deps));
  if (!planned.success) return planned;
  if (!planned.data) return ok(null);
  const written = await writeAndSave(input, planned.data, deps, context.signal);
  if (!written.success) return written;
  if (!written.data) return ok(null);
  const finished = await finish(input, written.data, deps, context);
  return finished.success ? ok(null) : finished;
}

/** Publishes every decided notice of the chat nobody took yet, so a publication lost or failed goes out on the retry. */
export async function publishDecidedNotices({ companyId, chatId }: AdvanceChat, deps: Pick<AdvanceChatRepliesDependencies, "findUnclaimedNotices" | "publishNotice" | "clock">): Done {
  const unclaimed = await deps.findUnclaimedNotices(chatId, deps.clock());
  if (!unclaimed.success) return unclaimed;
  for (const messageId of unclaimed.data) {
    const published = await deps.publishNotice({ companyId, messageId });
    if (!published.success) return published;
  }
  return ok(null);
}

/** Takes the chat's open turns as far as they can go: a saved reply, a plan, a written one, the last look and the send. Safe to run again at any point. */
export async function advanceChatReplies(input: AdvanceChat, deps: AdvanceChatRepliesDependencies, context: AdvanceContext): Done {
  const advanced = await advance(input, deps, context);
  // Also after a failure: what was already decided must reach the seller.
  const published = await publishDecidedNotices(input, deps);
  return advanced.success ? published : advanced;
}

/** What a chat that is given up has, read without parsing anything stored, once its contact is locked. */
async function lockedRemains(chatId: ChatId, deps: AdvanceChatRepliesDependencies): Done<Readonly<{ saved: SavedReplyMark | null; turns: readonly TurnRef[] }>> {
  const read = async (): Done<Readonly<{ saved: SavedReplyMark | null; turns: readonly TurnRef[] }>> => {
    const saved = await deps.findSavedReplyMark(chatId);
    if (!saved.success) return saved;
    const turns = await deps.findOpenTurnRefs(chatId);
    return turns.success ? ok({ saved: saved.data, turns: turns.data }) : turns;
  };
  const found = await read();
  if (!found.success) return found;
  const contactId = found.data.saved?.contactId ?? found.data.turns[0]?.contactId;
  if (!contactId) return found;
  const locked = await deps.lockContact(contactId);
  return locked.success ? read() : locked;
}

/** The job ran out of retries: what was saved did not leave, or may have, and the seller is told. Releases the chat. */
export async function giveUpOnChat(input: AdvanceChat, deps: AdvanceChatRepliesDependencies, errorCode: string): Done {
  const given = await deps.transaction(async (): Done => {
    const found = await lockedRemains(input.chatId, deps);
    if (!found.success) return found;
    const { saved, turns } = found.data;
    if (saved) {
      const status: ReplyStatus = saved.sendStartedAt ? { kind: "in_doubt" } : { kind: "not_sent", reason: "other" };
      const moved = await deps.settleReply(saved.id, { state: "saved", sendStartedAt: saved.sendStartedAt }, status, deps.clock());
      if (!moved.success) return moved;
      if (!moved.data) return ok(null);
      if (status.kind === "in_doubt" && saved.orderId) {
        const linked = await deps.recordReplyLink({ id: saved.id, orderId: saved.orderId });
        if (!linked.success) return linked;
      }
    }
    if (turns.length === 0) return ok(null);
    const messageIds = turns.map((turn) => turn.messageId);
    const orders = await deps.readReplyState(input.chatId, messageIds);
    const newest = messageIds.at(-1)!;
    // The others keep today's notice when their outcomes can still be read.
    if (orders.success) {
      const others = messageIds.slice(0, -1);
      const decided = await decideNotices(others, new Map(others.map((id) => [id, todaysNotice(outcomesOf(orders.data, id))])), deps);
      if (!decided.success) return decided;
    }
    const told = await deps.settleNotice(newest, { kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false });
    return told.success ? deps.moveTurns(messageIds, { state: "closed", dueAt: null }) : told;
  });
  if (!given.success) return given;
  deps.log.error({ event: "buyer_reply_given_up", companyId: input.companyId, chatId: input.chatId, errorCode }, "buyer_reply_given_up");
  return publishDecidedNotices(input, deps);
}
