import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type TouchTakingsDependencies = Readonly<{
  /** Marks due now the unfinished takings of these orders and answers their chats. */
  markTakingsDue: (orderIds: readonly OrderId[], at: Date) => Promise<Result<readonly ChatId[], Failure>>;
  clock: () => Date;
}>;

/**
 * Something that happened to an order may change what its taking has to do: a payment, its delivery or day, an edit, a cancellation or its
 * stock. Runs inside the transaction that did it, so the mark and the change are saved together; the caller publishes after the commit and
 * the minute job recovers a lost event. An order without a taking writes nothing.
 */
export async function touchTakings(orderIds: readonly OrderId[], deps: TouchTakingsDependencies): Promise<Result<readonly ChatId[], Failure>> {
  return orderIds.length === 0 ? ok([]) : deps.markTakingsDue(orderIds, deps.clock());
}
