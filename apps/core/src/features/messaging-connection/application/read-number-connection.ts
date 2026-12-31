import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessagingConnectionView } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { NumberConnection } from "@core/src/features/messaging-connection/domain/number-connection";
import type { ConnectionAccess, ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { InvalidStoredConnection, PersistenceError } from "@core/src/features/messaging-connection/application/errors";

export type ReadNumberConnectionDependencies = Readonly<{
  findConnectionView: () => Promise<Result<MessagingConnectionView | null, PersistenceError | InvalidStoredConnection>>;
  log: ConnectionLog;
}>;

/** The number that receives through the official connection, for the app. `none` with the feature off. */
export async function readNumberConnection(
  access: ConnectionAccess & Readonly<{ featureOn: boolean }>, deps: ReadNumberConnectionDependencies,
): Promise<Result<NumberConnection, PersistenceError | InvalidStoredConnection>> {
  if (!access.featureOn) return ok({ status: "none" });
  const found = await deps.findConnectionView();
  if (!found.success) {
    deps.log("error", "messaging_connection_read_failed", { companyId: access.companyId, userId: access.userId, errorCode: found.error.code });
    return found;
  }
  if (found.data === null) return ok({ status: "none" });
  return ok({ status: found.data.status === "connected" ? "connected" : "cut", phoneNumber: found.data.phoneNumber });
}
