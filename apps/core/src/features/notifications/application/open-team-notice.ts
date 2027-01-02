import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

type Failure = Readonly<{ code: string; message: string }>;

export type OpenTeamNoticeDependencies = Readonly<{
  /** Null when the company has no such notice. */
  findNotice: (noticeId: string) => Promise<Result<Readonly<{ orderId: string | null; messageId: string | null }> | null, Failure>>;
  /** The buyer's message to show for a stored one, which may be the seller's; null without one. */
  findBuyerMessage: (messageId: string) => Promise<Result<string | null, Failure>>;
}>;

export type TeamNoticeTarget =
  | Readonly<{ kind: "order"; orderId: string }>
  | Readonly<{ kind: "customer_message"; messageId: string }>
  | Readonly<{ kind: "automatic_replies" }>;

/** Where a tapped team notice opens: its order, else the message of the buyer, else the settings of the automatic replies. */
export async function openTeamNotice(noticeId: string, deps: OpenTeamNoticeDependencies): Promise<Result<TeamNoticeTarget, Failure>> {
  const found = await deps.findNotice(noticeId);
  if (!found.success) return found;
  if (!found.data) return err({ code: "NOTICE_NOT_FOUND", message: "Notice not found" });
  const { orderId, messageId } = found.data;
  if (orderId) return ok({ kind: "order", orderId });
  if (!messageId) return ok({ kind: "automatic_replies" });
  const buyers = await deps.findBuyerMessage(messageId);
  if (!buyers.success) return buyers;
  return ok(buyers.data ? { kind: "customer_message", messageId: buyers.data } : { kind: "automatic_replies" });
}
