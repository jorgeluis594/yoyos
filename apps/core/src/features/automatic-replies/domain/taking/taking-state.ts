import type { ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { OrderId } from "@core/src/features/orders/domain/order";

/** The option changed after the handover: Yoyos no longer writes for this taking until the chat is handed over again. */
export const isStopped = (taking: Pick<OrderTaking, "handedOverAt">, settings: Pick<ReplySettings, "mode" | "switchedOnAt"> | null): boolean =>
  settings?.mode !== "takes_order" || (settings.switchedOnAt !== null && settings.switchedOnAt > taking.handedOverAt);

/** In progress: Yoyos is writing to the buyer. Returned and stopped ones only keep their data. */
export const isInProgress = (taking: OrderTaking, settings: ReplySettings | null): boolean =>
  taking.finishedAt === null && taking.returnedAt === null && !isStopped(taking, settings);

/**
 * Which unfinished taking a message or a handover belongs to: the one of the order of the purchase, else the one without an order, else (with
 * no order in the purchase) the last handed over.
 */
export function takingOf(takings: readonly OrderTaking[], orderId: OrderId | null): OrderTaking | null {
  const unfinished = takings.filter((taking) => taking.finishedAt === null);
  const own = orderId === null ? null : unfinished.find((taking) => taking.orderId === orderId);
  const orderless = unfinished.find((taking) => taking.orderId === null);
  if (own || orderless) return own ?? orderless!;
  if (orderId !== null) return null;
  return [...unfinished].sort((a, b) => b.handedOverAt.getTime() - a.handedOverAt.getTime())[0] ?? null;
}

export type TakingStateName = "taking" | "under_review" | "partly_paid" | "returned" | "stopped" | "finished";

/** Where a taking is, for logs. */
export function takingStateOf(facts: Readonly<{ finished: boolean; stopped: boolean; returned: boolean; captured: boolean;
  order: Readonly<{ paid: "none" | "partly" | "full" }> | null }>): TakingStateName {
  if (facts.finished) return "finished";
  if (facts.stopped) return "stopped";
  if (facts.returned) return "returned";
  if (facts.order?.paid === "partly") return "partly_paid";
  return facts.captured ? "under_review" : "taking";
}
