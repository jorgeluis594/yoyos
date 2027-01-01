import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderTaking, OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { emptyTakenData, mergeTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { TakingPatch } from "@core/src/features/automatic-replies/infrastructure/taking-repository";
import type { AttachedOrder } from "@core/src/features/orders/application/reply-capabilities";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
type Done<T = null> = Promise<Result<T, Failure>>;

export type AttachOrderDependencies = Readonly<{
  findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
  findTakingOfOrder: (orderId: OrderId) => Done<OrderTaking | null>;
  updateTaking: (id: OrderTakingId, patch: TakingPatch) => Done<void>;
  clock: () => Date;
}>;

const nothing: AttachedOrder = { attached: false, captureWithoutOrder: false };

/**
 * Gives the order to the unfinished taking of the chat that has none, also when returned or stopped. An order that already has its own
 * taking keeps it: that one takes the data it lacks and the one without order ends.
 */
export async function attachOrder(chatId: ChatId, orderId: OrderId, deps: AttachOrderDependencies): Done<AttachedOrder> {
  const takings = await deps.findUnfinishedTakings(chatId);
  if (!takings.success) return takings;
  const orderless = takings.data.find((taking) => taking.orderId === null);
  if (!orderless) return ok(nothing);
  const own = await deps.findTakingOfOrder(orderId);
  if (!own.success) return own;
  const now = deps.clock();
  if (own.data) {
    if (own.data.finishedAt !== null) return ok(nothing);
    const merged = await deps.updateTaking(own.data.id, { data: mergeTakenData(orderless.data, own.data.data), dueAt: now });
    if (!merged.success) return merged;
    const ended = await deps.updateTaking(orderless.id, { data: emptyTakenData, finishedAt: now, dueAt: null });
    return ended.success ? ok({ attached: true, captureWithoutOrder: orderless.captureWithoutOrderAt !== null }) : ended;
  }
  const attached = await deps.updateTaking(orderless.id, { orderId, dueAt: now });
  return attached.success ? ok({ attached: true, captureWithoutOrder: orderless.captureWithoutOrderAt !== null }) : attached;
}
