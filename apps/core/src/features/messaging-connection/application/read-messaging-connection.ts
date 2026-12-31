import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { connectionState, type MessagingConnectionState, type MessagingConnectionView } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { ConnectionAccess, ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { InvalidStoredConnection, PersistenceError } from "@core/src/features/messaging-connection/application/errors";

export type ReadMessagingConnectionDependencies = Readonly<{
  /** Never selects the sealed access. */
  findConnectionView: () => Promise<Result<MessagingConnectionView | null, PersistenceError | InvalidStoredConnection>>;
  log: ConnectionLog;
}>;

export async function readMessagingConnection(
  access: ConnectionAccess,
  deps: ReadMessagingConnectionDependencies,
): Promise<Result<MessagingConnectionState, PersistenceError | InvalidStoredConnection>> {
  const found = await deps.findConnectionView();
  if (!found.success) {
    deps.log("error", "messaging_connection_read_failed", { companyId: access.companyId, userId: access.userId, errorCode: found.error.code });
    return found;
  }
  return ok(connectionState(found.data));
}
