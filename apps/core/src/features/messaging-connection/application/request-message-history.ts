import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { GrantedAccess, MessagingConnectionId, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { ConnectionHolder } from "@core/src/features/messaging-connection/application/cut-messaging-connection";
import type { ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { InvalidStoredConnection, PersistenceError, TokenSealUnavailable } from "@core/src/features/messaging-connection/application/errors";
import type { MarkSyncAnswered } from "@core/src/features/messaging-connection/application/mark-sync-answered";
import type { MessagingSync } from "@core/src/features/messaging-connection/application/messaging-provider";

/** What a worker owns after claiming a due connection. */
export type ClaimedHistoryRequest = Readonly<{
  externalNumberId: string; access: SealedAccess; connectedAt: Date; contactsRequestedAt: Date | null; historyRequestedAt: Date | null;
}>;
export type RequestMessageHistoryError = PersistenceError | InvalidStoredConnection;

export type RequestMessageHistoryDependencies = Readonly<MessagingSync & {
  clock: () => Date;
  /** Across companies: ids only. */
  listDue: (now: Date) => Promise<Result<readonly ConnectionHolder[], PersistenceError>>;
  inCompany: <T>(companyId: CompanyId, work: () => Promise<T>) => Promise<T>;
  isFeatureOn: (companyId: CompanyId) => Promise<Result<boolean, PersistenceError>>;
  claim: (connectionId: MessagingConnectionId, now: Date) => Promise<Result<ClaimedHistoryRequest | null, RequestMessageHistoryError>>;
  openAccess: (sealed: SealedAccess) => Result<GrantedAccess, TokenSealUnavailable>;
  markSyncAnswered: MarkSyncAnswered;
  endRequest: (connectionId: MessagingConnectionId) => Promise<Result<null, PersistenceError>>;
  log: ConnectionLog;
}>;

/** How long after connecting the contacts and the history are still asked for. */
const giveUpAfterMs = 24 * 60 * 60 * 1000;

type Kind = "contacts" | "history";

/** One connection that is due: claim it, ask what is still owed and mark what the provider accepted, now or before. */
async function requestFor(holder: ConnectionHolder, deps: RequestMessageHistoryDependencies): Promise<Result<null, RequestMessageHistoryError>> {
  const failed = (error: RequestMessageHistoryError) => {
    deps.log("error", "message_history_request_failed", { ...holder, errorCode: error.code });
    return err(error);
  };
  // A business without the feature stays due: switched on within the 24 hours it is asked, later the request ends without asking.
  const featureOn = await deps.isFeatureOn(holder.companyId);
  if (!featureOn.success) return failed(featureOn.error);
  if (!featureOn.data) return ok(null);

  const now = deps.clock();
  const claimed = await deps.claim(holder.connectionId, now);
  if (!claimed.success) return failed(claimed.error);
  if (claimed.data === null) return ok(null);

  const { externalNumberId, access, connectedAt, contactsRequestedAt, historyRequestedAt } = claimed.data;
  const owed: readonly Kind[] = [...contactsRequestedAt === null ? ["contacts" as const] : [], ...historyRequestedAt === null ? ["history" as const] : []];
  const elapsedMs = now.getTime() - connectedAt.getTime();
  if (elapsedMs >= giveUpAfterMs) {
    const ended = await deps.endRequest(holder.connectionId);
    if (!ended.success) return failed(ended.error);
    deps.log("error", "message_history_request_failed", { ...holder, kind: owed.join(","), errorCode: "REQUEST_EXPIRED" });
    return ok(null);
  }

  const opened = deps.openAccess(access);
  for (const kind of owed) {
    const warn = (errorCode: string, providerErrorCode?: string) =>
      deps.log("warn", "message_history_request_failed", { ...holder, kind, errorCode, providerErrorCode });
    if (!opened.success) { warn(opened.error.code); continue; }
    const request = kind === "contacts" ? deps.requestContacts : deps.requestHistory;
    const asked = await request({ externalNumberId, accessToken: opened.data.accessToken });
    if (!asked.success) { warn(asked.error.code, asked.error.providerErrorCode); continue; }
    const marked = await deps.markSyncAnswered(holder.connectionId, kind);
    if (!marked.success) return failed(marked.error);
    deps.log("info", "message_history_requested", { ...holder, kind, elapsedMs });
  }
  return ok(null);
}

/**
 * The minute job: no person and no session. Each connection is asked under its own company, and one that fails does not stop the others.
 * The connections left when `signal` aborts were not claimed, so they stay due.
 */
export async function requestMessageHistory(signal: AbortSignal, deps: RequestMessageHistoryDependencies): Promise<Result<null, RequestMessageHistoryError>> {
  const due = await deps.listDue(deps.clock());
  if (!due.success) {
    deps.log("error", "message_history_request_failed", { errorCode: due.error.code });
    return due;
  }
  let failure: Result<null, RequestMessageHistoryError> | null = null;
  for (const holder of due.data) {
    if (signal.aborted) break;
    const outcome = await deps.inCompany(holder.companyId, () => requestFor(holder, deps));
    if (!outcome.success) failure ??= outcome;
  }
  return failure ?? ok(null);
}
