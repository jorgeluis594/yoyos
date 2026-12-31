import { ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { ordersThatMayHold, type ChatPending, type PendingLifeFacts } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** Of these orders, the ones not cancelled, not completed, pending of delivery and with a document lock. */
export type FindDocumentClosedOrderIds<E extends AppError> = (orderIds: readonly OrderId[]) => Promise<Result<ReadonlySet<OrderId>, E>>;

/** The facts `pendingLife` judges these pendings with; the document-closed orders are read only when a pending could be held. */
export async function readPendingLifeFacts<E extends AppError>(pendings: readonly ChatPending[], target: ChatOrderTarget, openedSince: readonly OrderAggregate[], closing: OrderClosing,
  find: FindDocumentClosedOrderIds<E>): Promise<Result<PendingLifeFacts, E>> {
  const ids = ordersThatMayHold(pendings, target, openedSince, closing);
  const found = ids.length > 0 ? await find(ids) : ok<ReadonlySet<OrderId>>(new Set());
  return found.success ? ok({ target, openedSince, closing, documentClosedOrderIds: found.data }) : found;
}
