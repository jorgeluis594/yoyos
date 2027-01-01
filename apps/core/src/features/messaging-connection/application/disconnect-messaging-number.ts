import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessagingConnectionId } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { CompanyTransaction, ConnectionAccess, ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

export type DisconnectMessagingNumberDependencies = Readonly<{
  transaction: CompanyTransaction;
  clock: () => Date;
  /** Deletes the company's row only while it is connected, and marks when the business stopped holding the number. */
  deleteConnected: (endedAt: Date) => Promise<Result<MessagingConnectionId | null, PersistenceError>>;
  log: ConnectionLog;
}>;

/** The provider is not called: the sealed access is discarded with the row. With nothing connected it succeeds and a cut keeps its number and date. */
export async function disconnectMessagingNumber(
  access: ConnectionAccess,
  deps: DisconnectMessagingNumberDependencies,
): Promise<Result<Readonly<{ disconnected: boolean }>, PersistenceError>> {
  const deleted = await deps.transaction(access.companyId, () => deps.deleteConnected(deps.clock()));
  if (!deleted.success) {
    deps.log("error", "messaging_connection_disconnect_failed", { companyId: access.companyId, userId: access.userId, errorCode: deleted.error.code });
    return deleted;
  }
  if (deleted.data !== null) deps.log("info", "messaging_connection_disconnected", { companyId: access.companyId, userId: access.userId, connectionId: deleted.data });
  return ok({ disconnected: deleted.data !== null });
}
