import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { SocialChannel } from "@shared/social-publications";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { SocialAccountImportRequested } from "@core/src/features/social-publications/application/events";
import type { SocialNetworkError, VideoPage } from "@core/src/features/social-publications/application/social-network";
import type {
  AccessEndReason, ConnectionStatus, GrantedAccess, SealedAccess, SocialAccountConnectionId, StoredAccess,
} from "@core/src/features/social-publications/domain/social-account-connection";
import { importedPublication, type ImportedPublication } from "@core/src/features/social-publications/domain/imported-video";
import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";

/** What an import reads of the connection: the sealed access stays sealed until the use case opens it. */
export type ConnectionForImport = Readonly<{
  id: SocialAccountConnectionId;
  channel: SocialChannel;
  status: ConnectionStatus;
  access: SealedAccess | null;
  lastImportSucceededAt: Date | null;
}>;

export type InvalidStoredConnection = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type AccessKeyError = Readonly<{ code: "TOKEN_KEY_MISSING" | "TOKEN_UNREADABLE"; message: string }>;
type Log = (level: "info" | "warn" | "error", event: string, fields: Readonly<Record<string, unknown>>) => void;

/** `retryable` is always true: every other outcome ends the job successfully. */
export type ImportError = Readonly<{
  code: "ATTEMPT_DEADLINE" | "TOKEN_KEY_MISSING" | "PERSISTENCE_UNAVAILABLE" | Exclude<SocialNetworkError["code"], "ACCESS_REJECTED">;
  message: string;
  retryable: true;
}>;

export type ImportSummary = Readonly<{
  pages: number; videos: number; inserted: number; updated: number; unchanged: number; skipped: number; refreshed: boolean; rateLimitWaits: number;
}>;
export type ImportOutcome =
  | Readonly<{ kind: "completed"; summary: ImportSummary }>
  | Readonly<{ kind: "skipped"; reason: "not_found" | "reconnect" | "already_imported" | "invalid_stored_data" }>
  | Readonly<{ kind: "access_ended"; reason: AccessEndReason }>;

export type ImportDependencies = Readonly<{
  clock: () => Date;
  /** The pause after a rate limit; a fake in tests. */
  wait: (seconds: number, signal: AbortSignal) => Promise<void>;
  deadlineMs: number;
  findConnectionForImport: (connectionId: SocialAccountConnectionId) => Promise<Result<ConnectionForImport | null, PersistenceError | InvalidStoredConnection>>;
  openAccess: (sealed: SealedAccess) => Result<StoredAccess, AccessKeyError>;
  sealAccess: (access: StoredAccess) => Result<SealedAccess, Readonly<{ code: string; message: string }>>;
  refreshAccess: (refreshToken: string, signal: AbortSignal) => Promise<Result<GrantedAccess, SocialNetworkError>>;
  saveRefreshedAccess: (connectionId: SocialAccountConnectionId, sealed: SealedAccess) => Promise<Result<null, PersistenceError>>;
  listVideos: (accessToken: string, cursor: number | null, signal: AbortSignal) => Promise<Result<VideoPage, SocialNetworkError>>;
  newId: () => SocialPublicationId;
  upsertImportedPublications: (rows: readonly ImportedPublication[]) => Promise<Result<Readonly<{ inserted: number; updated: number }>, PersistenceError>>;
  markImportSucceeded: (connectionId: SocialAccountConnectionId, at: Date) => Promise<Result<null, PersistenceError>>;
  markAccessEnded: (connectionId: SocialAccountConnectionId) => Promise<Result<null, PersistenceError>>;
  log: Log;
}>;

type Stage = "open" | "refresh" | "list" | "persist" | "deadline";
const refreshMarginMs = 10 * 60_000;
const defaultRateLimitWaitSeconds = 60;
const maxRateLimitWaits = 2;

/**
 * Brings every public video of the connected account into the store's publications: one transaction per page, restarting at page 1 on each
 * attempt (idempotent through the unique external id). A rejected access ends in Reconnect; any other failure is retryable and keeps the saved pages.
 */
export async function importSocialAccountVideos(
  payload: SocialAccountImportRequested,
  metadata: Readonly<{ occurredAt: string }>,
  context: Readonly<{ signal: AbortSignal; attempt: number }>,
  deps: ImportDependencies,
): Promise<Result<ImportOutcome, ImportError>> {
  const startedAt = deps.clock().getTime();
  const elapsedMs = () => deps.clock().getTime() - startedAt;
  const ids = { companyId: payload.companyId as CompanyId, connectionId: payload.connectionId };
  const counts = { pages: 0, videos: 0, inserted: 0, updated: 0, unchanged: 0, skipped: 0, savedPages: 0, rateLimitWaits: 0 };
  let refreshed = false;

  const skipped = (reason: Extract<ImportOutcome, { kind: "skipped" }>["reason"]): Result<ImportOutcome, ImportError> => {
    deps.log("info", "social_account_import_skipped", { ...ids, reason });
    return ok({ kind: "skipped", reason });
  };
  const fail = (stage: Stage, error: Readonly<{ code: ImportError["code"]; message: string; providerErrorCode?: string }>): Result<never, ImportError> => {
    deps.log("warn", "social_account_import_attempt_failed", {
      ...ids, attempt: context.attempt, stage, errorCode: error.code, providerErrorCode: error.providerErrorCode,
      savedPages: counts.savedPages, rateLimitWaits: counts.rateLimitWaits, durationMs: elapsedMs(),
    });
    return err({ code: error.code, message: error.message, retryable: true });
  };
  const persistenceFailure = (stage: Stage, error: PersistenceError) => fail(stage, { code: "PERSISTENCE_UNAVAILABLE", message: error.message });
  const networkFailure = (stage: Stage, error: SocialNetworkError) => fail(stage, {
    code: error.code === "ACCESS_REJECTED" ? "SOCIAL_NETWORK_INVALID_RESPONSE" : error.code, message: error.message, providerErrorCode: error.providerErrorCode,
  });
  let channel: SocialChannel = "tiktok";

  async function endAccess(reason: AccessEndReason): Promise<Result<ImportOutcome, ImportError>> {
    const marked = await deps.markAccessEnded(ids.connectionId);
    if (!marked.success) return persistenceFailure("persist", marked.error);
    deps.log("warn", "social_account_access_ended", { ...ids, channel, reason });
    return ok({ kind: "access_ended", reason });
  }

  const found = await deps.findConnectionForImport(ids.connectionId);
  if (!found.success) return found.error.code === "INVALID_STORED_DATA" ? skipped("invalid_stored_data") : persistenceFailure("open", found.error);
  const connection = found.data;
  if (connection === null) return skipped("not_found");
  if (connection.status === "reconnect") return skipped("reconnect");
  if (connection.lastImportSucceededAt !== null && connection.lastImportSucceededAt.getTime() >= new Date(metadata.occurredAt).getTime()) return skipped("already_imported");
  channel = connection.channel;

  const opened = connection.access === null ? null : deps.openAccess(connection.access);
  if (opened?.success === false && opened.error.code === "TOKEN_KEY_MISSING") return fail("open", { code: "TOKEN_KEY_MISSING", message: opened.error.message });
  if (opened === null || !opened.success) return endAccess("unreadable");
  let access: StoredAccess = opened.data;

  /** `null` when the access was renewed and saved; otherwise the answer that ends the attempt. */
  async function refresh(): Promise<Result<ImportOutcome, ImportError> | null> {
    const granted = await deps.refreshAccess(access.refreshToken, context.signal);
    if (!granted.success) return granted.error.code === "ACCESS_REJECTED" ? endAccess("expired") : networkFailure("refresh", granted.error);
    const next: StoredAccess = { accessToken: granted.data.accessToken, accessExpiresAt: granted.data.accessExpiresAt, refreshToken: granted.data.refreshToken };
    const sealed = deps.sealAccess(next);
    if (!sealed.success) return fail("refresh", { code: "TOKEN_KEY_MISSING", message: sealed.error.message });
    // The provider has already invalidated the old refresh token: save the new one at once, in its own short transaction.
    const saved = await deps.saveRefreshedAccess(ids.connectionId, sealed.data);
    if (!saved.success) return persistenceFailure("refresh", saved.error);
    access = next;
    refreshed = true;
    return null;
  }

  if (access.accessExpiresAt.getTime() <= deps.clock().getTime() + refreshMarginMs) {
    const ended = await refresh();
    if (ended) return ended;
  }

  let cursor: number | null = null;
  for (;;) {
    if (elapsedMs() >= deps.deadlineMs) return fail("deadline", { code: "ATTEMPT_DEADLINE", message: "The import attempt reached its deadline." });
    const listed = await deps.listVideos(access.accessToken, cursor, context.signal);
    if (!listed.success) {
      const error = listed.error;
      if (error.code === "SOCIAL_NETWORK_RATE_LIMITED") {
        const seconds = error.retryAfterSeconds ?? defaultRateLimitWaitSeconds;
        if (counts.rateLimitWaits >= maxRateLimitWaits || seconds * 1000 > deps.deadlineMs - elapsedMs()) return networkFailure("list", error);
        counts.rateLimitWaits += 1;
        await deps.wait(seconds, context.signal);
        continue;
      }
      if (error.code !== "ACCESS_REJECTED") return networkFailure("list", error);
      if (error.reason === "permission_missing" || refreshed) return endAccess(error.reason ?? "revoked");
      const ended = await refresh();
      if (ended) return ended;
      continue;
    }

    const written = await savePage(listed.data);
    if (!written.success) return written;
    const next = listed.data;
    if (!next.hasMore) break;
    if (next.cursor === null || (cursor !== null && next.cursor >= cursor)) {
      return fail("list", { code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "The video list cursor did not move." });
    }
    cursor = next.cursor;
  }

  const finishedAt = deps.clock();
  const marked = await deps.markImportSucceeded(ids.connectionId, finishedAt);
  if (!marked.success) return persistenceFailure("persist", marked.error);
  const summary: ImportSummary = {
    pages: counts.pages, videos: counts.videos, inserted: counts.inserted, updated: counts.updated, unchanged: counts.unchanged, skipped: counts.skipped,
    refreshed, rateLimitWaits: counts.rateLimitWaits,
  };
  deps.log("info", "social_account_import_completed", { ...ids, channel, attempt: context.attempt, ...summary, durationMs: elapsedMs() });
  return ok({ kind: "completed", summary });

  /** Each valid item goes in one transaction per page; an invalid or repeated one is counted and logged. A page with nothing valid writes nothing. */
  async function savePage(videoPage: VideoPage): Promise<Result<null, ImportError>> {
    counts.pages += 1;
    counts.videos += videoPage.videos.length;
    const rows: ImportedPublication[] = [];
    const seen = new Set<string>();
    for (const video of videoPage.videos) {
      const imported = importedPublication(video, channel, deps.newId());
      if (!imported.success) {
        counts.skipped += 1;
        deps.log("warn", "social_video_skipped", { ...ids, issue: imported.error.issue });
        continue;
      }
      // One statement cannot touch the same row twice, so a repeated id inside a page keeps its first appearance.
      if (seen.has(imported.data.externalId)) { counts.skipped += 1; continue; }
      seen.add(imported.data.externalId);
      rows.push(imported.data);
    }
    if (rows.length > 0) {
      const upserted = await deps.upsertImportedPublications(rows);
      if (!upserted.success) return persistenceFailure("persist", upserted.error);
      counts.inserted += upserted.data.inserted;
      counts.updated += upserted.data.updated;
      counts.unchanged += rows.length - upserted.data.inserted - upserted.data.updated;
    }
    counts.savedPages += 1;
    return ok(null);
  }
}
