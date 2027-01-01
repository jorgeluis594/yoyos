export type ReplyNotSentReason = "window_closed" | "unknown_time" | "out_of_stock" | "refused" | "disconnected" | "other" | "monthly_limit";
export type ReplyCancelledReason = "seller_wrote" | "switched_off" | "superseded";
export type ReplyWriter = "ai" | "fixed";

export type ReplyStatus =
  | Readonly<{ kind: "saved"; sendStartedAt: Date | null }>
  | Readonly<{ kind: "sent"; at: Date; externalMessageId: string }>
  | Readonly<{ kind: "not_sent"; reason: ReplyNotSentReason }>
  | Readonly<{ kind: "in_doubt" }>
  | Readonly<{ kind: "cancelled"; reason: ReplyCancelledReason }>;

export type TurnState = "open" | "waiting" | "replied" | "closed";

const turnMoves: Readonly<Record<TurnState, readonly TurnState[]>> = {
  open: ["waiting", "replied", "closed"],
  waiting: ["replied", "closed"],
  // Open again when its reply is superseded; waiting when a late seller message puts it in a pause.
  replied: ["closed", "open", "waiting"],
  closed: [],
};

export const canMoveTurn = (from: TurnState, to: TurnState): boolean => turnMoves[from].includes(to);

export function canMoveReply(from: ReplyStatus, to: ReplyStatus["kind"]): boolean {
  switch (from.kind) {
    case "saved": return to === "sent" || to === "not_sent" || to === "in_doubt" || to === "cancelled";
    case "in_doubt": return to === "sent" || to === "not_sent";
    // The row is reused if its message is the newest covered one again, so one buyer message never has two replies.
    case "cancelled": return to === "saved" && from.reason !== "switched_off";
    // Accepted by the provider and then reported as never delivered.
    case "sent": return to === "not_sent";
    case "not_sent": return false;
  }
}
