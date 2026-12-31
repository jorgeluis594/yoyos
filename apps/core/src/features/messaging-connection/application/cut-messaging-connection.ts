import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { MessagingConnectionId } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

/** The provider ended the access to an account's numbers at `cutAt`. */
export type ConnectionCut = Readonly<{ externalAccountId: string; cutAt: Date }>;
/** A connected row of an account, as found across companies: ids only. */
export type ConnectionHolder = Readonly<{ companyId: CompanyId; connectionId: MessagingConnectionId }>;

export type CutMessagingConnectionDependencies = Readonly<{
  findHolders: (externalAccountId: string) => Promise<Result<readonly ConnectionHolder[], PersistenceError>>;
  isFeatureOn: (companyId: CompanyId) => Promise<Result<boolean, PersistenceError>>;
  /** Changes nothing, and answers `false`, when the connection is no longer connected or is not older than the cut. */
  markCut: (holder: ConnectionHolder, cutAt: Date) => Promise<Result<boolean, PersistenceError>>;
  log: ConnectionLog;
}>;

/**
 * No person and no session: the trusted input is a proven notice. Each company connected with the account is cut on its own;
 * a persistence failure is returned so that the notice is sent again, which is safe to repeat.
 */
export async function cutMessagingConnection(
  cut: ConnectionCut,
  deps: CutMessagingConnectionDependencies,
): Promise<Result<Readonly<{ cut: number }>, PersistenceError>> {
  const failed = (stage: "find_holders" | "feature" | "mark_cut", error: PersistenceError, holder?: ConnectionHolder) => {
    deps.log("error", "messaging_connection_cut_failed", { ...holder, stage, errorCode: error.code });
    return { success: false as const, error };
  };

  const holders = await deps.findHolders(cut.externalAccountId);
  if (!holders.success) return failed("find_holders", holders.error);
  if (holders.data.length === 0) deps.log("info", "messaging_connection_cut_skipped", { reason: "no_connection" });

  let count = 0;
  for (const holder of holders.data) {
    const featureOn = await deps.isFeatureOn(holder.companyId);
    if (!featureOn.success) return failed("feature", featureOn.error, holder);
    if (!featureOn.data) {
      deps.log("info", "messaging_connection_cut_skipped", { ...holder, reason: "feature_off" });
      continue;
    }
    const marked = await deps.markCut(holder, cut.cutAt);
    if (!marked.success) return failed("mark_cut", marked.error, holder);
    if (marked.data) {
      count += 1;
      deps.log("info", "messaging_connection_cut", { ...holder });
    } else deps.log("info", "messaging_connection_cut_skipped", { ...holder, reason: "not_applied" });
  }
  return ok({ cut: count });
}
