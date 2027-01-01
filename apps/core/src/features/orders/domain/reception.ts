import type { OrderId } from "@core/src/features/orders/domain/order";

/** What the buyer's message says about having the order. */
export const receptionReadings = ["received", "received_with_problem", "unsure", "none"] as const;
export type Reception = (typeof receptionReadings)[number];

/** What a reading of a message said and, when it said «received», whether the second reading agreed (null: it was not asked). */
export type ReceptionReading = Readonly<{ said: Reception; confirmed: boolean | null }>;

/** Two readings that disagree mark nothing: a second reading that does not agree leaves the message doubtful. */
export const receptionOf = ({ said, confirmed }: ReceptionReading): Reception => said === "received" && confirmed !== true ? "unsure" : said;

export type ReceptionOrder = Readonly<{ id: OrderId; createdAt: Date; sent: boolean; pickup: boolean }>;
export type ReceptionOrders = Readonly<{
  /** The chat's orders that are paid in part or whole and neither delivered nor cancelled. */
  waiting: readonly ReceptionOrder[];
  /** Another order of the chat or the same customer was delivered in the recent days; counter sales aside. */
  recentlyDelivered: boolean;
}>;

/** Why nothing was marked. */
export type ReceptionDoubtCause = "not_clear" | "problem" | "not_sent" | "several" | "short_stock";
/** What the seller is told; each is told at most once per order. */
export const receptionDoubtReasons = ["delivery_unclear", "delivery_short_stock"] as const;
export type ReceptionDoubtReason = (typeof receptionDoubtReasons)[number];
export const receptionDoubtReasonOf = (cause: ReceptionDoubtCause): ReceptionDoubtReason => cause === "short_stock" ? "delivery_short_stock" : "delivery_unclear";

export type ReceptionDecision =
  | Readonly<{ kind: "nothing" }>
  | Readonly<{ kind: "deliver"; orderId: OrderId }>
  | Readonly<{ kind: "doubt"; orderId: OrderId; cause: ReceptionDoubtCause }>;

const nothing: ReceptionDecision = { kind: "nothing" };

/** The first rule that applies; a doubt names the latest order that waits. */
export function decideReception(reading: Reception, { waiting, recentlyDelivered }: ReceptionOrders): ReceptionDecision {
  const [latest] = [...waiting].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
  if (reading === "none" || !latest) return nothing;
  const doubt = (cause: ReceptionDoubtCause): ReceptionDecision => ({ kind: "doubt", orderId: latest.id, cause });
  if (reading === "received_with_problem") return doubt("problem");
  if (reading === "unsure") return doubt("not_clear");
  if (waiting.length > 1) return doubt("several");
  const ready = latest.sent || latest.pickup;
  // An order still in the shop cannot be the one the buyer has: they speak of the one delivered before.
  if (recentlyDelivered) return ready ? doubt("several") : nothing;
  return ready ? { kind: "deliver", orderId: latest.id } : doubt("not_sent");
}
