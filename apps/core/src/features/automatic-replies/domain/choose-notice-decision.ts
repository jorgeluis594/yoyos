import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision, ReplyNotice } from "@core/src/features/orders/domain/notice-decision";
import { noticeOfPositions } from "@core/src/features/orders/notice-composition";

export type NoticeFacts = Readonly<{
  outcomes: ChatMessageOutcomes;
  /** The outcomes no reply answers. */
  positions: readonly number[];
  stock: Extract<ReplyNotice, { kind: "short_stock" | "without_stock" }> | null;
  lowerPrice: boolean;
  paymentReported: boolean;
  needsAnswer: boolean;
  /** Something the message asked was left without an answer: the seller hears of it even if nothing else applies. */
  unanswered: boolean;
}>;

/** The one notice of a message with a turn, by precedence: stock, today's notice, a lower price, a reported payment, anything to answer. */
export function chooseNoticeDecision(facts: NoticeFacts): NoticeDecision {
  const candidates: (ReplyNotice | "outcomes")[] = [];
  if (facts.stock) candidates.push(facts.stock);
  if (noticeOfPositions(facts.outcomes, facts.positions)) candidates.push("outcomes");
  if (facts.lowerPrice) candidates.push({ kind: "lower_price" });
  if (facts.paymentReported) candidates.push({ kind: "payment_reported" });
  if (facts.needsAnswer || (candidates.length === 0 && facts.unanswered)) candidates.push({ kind: "needs_answer" });
  const [first, ...rest] = candidates;
  if (!first) return { kind: "none" };
  // Today's notice appears once, so what follows it is all of the reply's kind.
  return first === "outcomes" ? { kind: "outcomes", positions: facts.positions, others: rest.filter((other) => other !== "outcomes") }
    : { kind: "reply", notice: first, alsoWrote: rest.length > 0 };
}
