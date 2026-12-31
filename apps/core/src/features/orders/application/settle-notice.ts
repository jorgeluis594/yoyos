import { ok } from "@shared/functional";
import { isDeepStrictEqual } from "node:util";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { closesLinkCycle, noticeOfDecision, noticeOfPositions } from "@core/src/features/orders/domain/seller-notice";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type SettleNoticeDependencies = Readonly<{
  findNoticeState: (messageId: ChatMessageId) => Promise<Result<Readonly<{ outcomes: ChatMessageOutcomes; decision: NoticeDecision | null; noticeSentAt: Date | null }> | null, Failure>>;
  findLinkNoticeArming: (orderId: OrderId) => Promise<Result<boolean, Failure>>;
  saveNoticeDecision: (messageId: ChatMessageId, decision: NoticeDecision, resend: boolean) => Promise<Result<null, Failure>>;
  markLinkChangeNotice: (orderId: OrderId, messageId: ChatMessageId) => Promise<Result<null, Failure>>;
}>;

const isFailedReply = (decision: NoticeDecision) => decision.kind === "reply"
  && (decision.notice.kind === "reply_not_sent" || decision.notice.kind === "short_stock" || decision.notice.kind === "without_stock");

/** The decision without the change another message already told: what else applied takes its place when nothing of today's is left. */
function withoutChange(outcomes: ChatMessageOutcomes, decision: Extract<NoticeDecision, { kind: "outcomes" }>): NoticeDecision {
  const positions = decision.positions.filter((position) => outcomes[position]?.kind !== "changed_after_link");
  if (noticeOfPositions(outcomes, positions)) return { ...decision, positions };
  const [first, ...rest] = decision.others;
  return first ? { kind: "reply", notice: first, alsoWrote: rest.length > 0 } : { kind: "none" };
}

/**
 * Writes which notice a message with a turn deserves, and closes the «Pedido #N cambió» cycle when that notice tells the change. It runs
 * inside the caller's transaction, with the chat's contact locked, so two messages of one order cannot both tell it.
 */
export async function settleNotice(messageId: ChatMessageId, decision: NoticeDecision, deps: SettleNoticeDependencies): Promise<Result<null, Failure>> {
  const state = await deps.findNoticeState(messageId);
  if (!state.success) return state;
  if (!state.data) return ok(null);
  const { outcomes, decision: previous, noticeSentAt } = state.data;
  // Settled twice: the second time would read the arming its own mark already closed.
  if (isDeepStrictEqual(decision, previous)) return ok(null);
  const changed = outcomes.find((outcome) => outcome.kind === "changed_after_link");
  let decided = decision;
  let closes = false;
  if (changed && decision.kind === "outcomes") {
    const armed = await deps.findLinkNoticeArming(changed.orderId);
    if (!armed.success) return armed;
    // Another message already told this change.
    if (!armed.data) decided = withoutChange(outcomes, decision);
    closes = closesLinkCycle(noticeOfDecision(outcomes, decided));
  }
  if (isDeepStrictEqual(decided, previous)) return ok(null);
  // A notice already sent, as during a pause, keeps the decision it was sent with: only the failure of the reply is a notice of its own.
  if (noticeSentAt !== null && !isFailedReply(decided)) return ok(null);
  const resend = isFailedReply(decided) && previous !== null && previous.kind !== "undecided";
  const saved = await deps.saveNoticeDecision(messageId, decided, resend);
  if (!saved.success) return saved;
  return changed && closes ? deps.markLinkChangeNotice(changed.orderId, messageId) : ok(null);
}
