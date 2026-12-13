import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { SocialChannel } from "@shared/social-publications";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import type { ConnectionAccess } from "@core/src/features/social-publications/application/connection-access";
import type { ConnectionLog } from "@core/src/features/social-publications/application/complete-social-account-connection";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";

export type DisconnectSocialAccountDependencies = Readonly<{
  transaction: <T, E extends { code?: string; message: string }>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceError>>;
  deleteConnection: (channel: SocialChannel) => Promise<Result<SocialAccountConnectionId | null, PersistenceError>>;
  log: ConnectionLog;
}>;

/** Deletes the store's connection. The network is not called: the sealed access is discarded with the row. «Already disconnected» is success. */
export async function disconnectSocialAccount(
  input: Readonly<{ channel: SocialChannel }>,
  access: ConnectionAccess,
  deps: DisconnectSocialAccountDependencies,
): Promise<Result<Readonly<{ disconnected: boolean }>, PersistenceError>> {
  const deleted = await deps.transaction(access.companyId, () => deps.deleteConnection(input.channel));
  if (!deleted.success) {
    deps.log("error", "social_account_disconnect_failed", { companyId: access.companyId, userId: access.userId, channel: input.channel, errorCode: deleted.error.code });
    return deleted;
  }
  if (deleted.data !== null) deps.log("info", "social_account_disconnected", { companyId: access.companyId, userId: access.userId, connectionId: deleted.data, channel: input.channel });
  return ok({ disconnected: deleted.data !== null });
}
