import { ok } from "@shared/functional";
import { salesTimeZone } from "@shared/orders-date";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { messageMonth, type MessageCount } from "@core/src/features/messaging-connection/domain/message-count";
import type { ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

export type ReadMessageCountDependencies = Readonly<{
  /** The connected number, or null without one. `timeZone` is null until the provider told it. */
  findCountedNumber: () => Promise<Result<Readonly<{ externalNumberId: string; timeZone: string | null }> | null, PersistenceError>>;
  /** Null for a month in which nothing was sent. */
  findMessageCount: (externalNumberId: string, month: string) => Promise<Result<MessageCount | null, PersistenceError>>;
  clock: () => Date;
  log: ConnectionLog;
}>;

/** This month's count of the connected number; null without one. */
export async function readMessageCount(companyId: CompanyId, deps: ReadMessageCountDependencies): Promise<Result<MessageCount | null, PersistenceError>> {
  const failed = <E extends PersistenceError>(result: Readonly<{ success: false; error: E }>) => {
    deps.log("error", "message_count_read_failed", { companyId, errorCode: result.error.code });
    return result;
  };
  const number = await deps.findCountedNumber();
  if (!number.success) return failed(number);
  if (number.data === null) return ok(null);
  const count = await deps.findMessageCount(number.data.externalNumberId, messageMonth(deps.clock(), number.data.timeZone ?? salesTimeZone));
  if (!count.success) return failed(count);
  return ok(count.data ?? { sent: 0, stopped: false });
}
