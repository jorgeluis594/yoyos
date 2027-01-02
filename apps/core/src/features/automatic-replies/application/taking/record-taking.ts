import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderTaking, OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { mergeTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { TakingPatch } from "@core/src/features/automatic-replies/application/taking/taking-store";
import type { RecordTakingInput } from "@core/src/features/orders/application/reply-capabilities";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
type Done<T = null> = Promise<Result<T, Failure>>;

export type RecordTakingDependencies = Readonly<{
  findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
  updateTaking: (id: OrderTakingId, patch: TakingPatch) => Done<void>;
  recordTurn: (turn: Readonly<{ messageId: RecordTakingInput["messageId"]; chatId: ChatId; reading: NonNullable<RecordTakingInput["reading"]> }>) => Done;
  clock: () => Date;
}>;

/** Keeps what a buyer message gave for the order, the newest value winning, and its turn. Inside the transaction of the message's outcome. */
export async function recordTaking(input: RecordTakingInput, deps: RecordTakingDependencies): Done {
  const takings = await deps.findUnfinishedTakings(input.chatId);
  if (!takings.success) return takings;
  const taking = takings.data.find(({ id }) => id === input.takingId);
  if (taking) {
    const data = mergeTakenData(taking.data, { ...input.data, chosen: input.chosen });
    const updated = await deps.updateTaking(taking.id, { data,
      ...(input.due === "now" ? { dueAt: deps.clock() } : input.keepUntil ? { dueAt: input.keepUntil } : {}) });
    if (!updated.success) return updated;
  }
  if (!input.reading) return ok(null);
  return deps.recordTurn({ messageId: input.messageId, chatId: input.chatId, reading: input.reading });
}
