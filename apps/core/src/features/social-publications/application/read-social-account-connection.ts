import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SocialChannel } from "@shared/social-publications";
import { connectionState, type SocialAccountConnectionView, type SocialConnectionState } from "@core/src/features/social-publications/domain/social-account-connection";
import type { ConnectionAccess } from "@core/src/features/social-publications/application/connection-access";
import type { ConnectionLog } from "@core/src/features/social-publications/application/complete-social-account-connection";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";

export type InvalidStoredConnection = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type ReadSocialAccountConnectionError = PersistenceError | InvalidStoredConnection;

export type ReadSocialAccountConnectionDependencies = Readonly<{
  /** Never selects the sealed access. */
  findConnectionView: (channel: SocialChannel) => Promise<Result<SocialAccountConnectionView | null, ReadSocialAccountConnectionError>>;
  log: ConnectionLog;
}>;

export async function readSocialAccountConnection(
  input: Readonly<{ channel: SocialChannel }>,
  access: ConnectionAccess,
  deps: ReadSocialAccountConnectionDependencies,
): Promise<Result<SocialConnectionState, ReadSocialAccountConnectionError>> {
  const found = await deps.findConnectionView(input.channel);
  if (!found.success) {
    deps.log("error", "social_account_connection_read_failed", { companyId: access.companyId, userId: access.userId, errorCode: found.error.code });
    return found;
  }
  return ok(connectionState(found.data));
}
