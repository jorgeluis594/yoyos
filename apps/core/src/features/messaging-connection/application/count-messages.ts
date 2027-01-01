import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { freeMessagesPerMonth, type MessageCount } from "@core/src/features/messaging-connection/domain/message-count";
import type { ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

export type CountedMonth = Readonly<{ externalNumberId: string; month: string }>;
export type RecordCountNotice = (notice: TeamNotice) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;

export type GiveBackDependencies = Readonly<{
  returnMessage: (counted: CountedMonth) => Promise<Result<MessageCount, PersistenceError>>;
  /** True only when this call stopped the number. */
  stopNumber: (counted: CountedMonth, at: Date) => Promise<Result<boolean, PersistenceError>>;
  recordTeamNotice: RecordCountNotice;
  clock: () => Date;
  log: ConnectionLog;
}>;

export const countNotice = (kind: "free_messages_ending" | "free_messages_used" | "sending_stopped", dedupeKey: string): TeamNotice =>
  ({ kind, data: {}, dedupeKey, orderId: null, messageId: null });

/**
 * Gives a message that certainly did not leave back to its month. A refusal for lack of a payment method with the free messages used up
 * stops the number and tells the team; with fewer counted it is an ordinary refusal. Run inside a transaction.
 */
export async function giveBackMessage(input: Readonly<{ companyId: CompanyId; counted: CountedMonth; unpaid: boolean }>, deps: GiveBackDependencies):
Promise<Result<Readonly<{ stopped: boolean }>, Readonly<{ code: string; message: string }>>> {
  const left = await deps.returnMessage(input.counted);
  if (!left.success) return left;
  const { sent, stopped } = left.data;
  if (!input.unpaid) return ok({ stopped });
  // Counted without the refused one: a stop with free messages left would contradict the count on screen.
  if (stopped || sent < freeMessagesPerMonth) return ok({ stopped });
  const at = deps.clock();
  const stop = await deps.stopNumber(input.counted, at);
  if (!stop.success) return stop;
  if (stop.data) {
    const { externalNumberId, month } = input.counted;
    const told = await deps.recordTeamNotice(countNotice("sending_stopped", `sending_stopped:${externalNumberId}:${month}:${at.getTime()}`));
    if (!told.success) return told;
    deps.log("warn", "provider_sending_stopped", { companyId: input.companyId, sent });
  }
  return ok({ stopped: true });
}
