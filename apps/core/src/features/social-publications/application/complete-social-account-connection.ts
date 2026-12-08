import { timingSafeEqual } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { ConnectRequest, GrantedAccess, SealedAccess, SocialAccountConnectionId, SocialAccountProfile } from "@core/src/features/social-publications/domain/social-account-connection";
import type { ConnectionAccess } from "@core/src/features/social-publications/application/connection-access";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { SocialNetworkError } from "@core/src/features/social-publications/application/social-network";

export type CompleteSocialAccountConnectionInput = Readonly<{ requestCookie: string | null; state: string | null; code: string | null; error: string | null }>;
export type SocialAccountConnected = Readonly<{ connectionId: SocialAccountConnectionId; displayName: string }>;
export type NewSocialAccountConnection = Readonly<{
  id: SocialAccountConnectionId; channel: "tiktok"; accountId: string; displayName: string; access: SealedAccess; connectedByUserId: string; connectedAt: Date;
}>;
type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;
export type CompleteSocialAccountConnectionError =
  | Readonly<{ code: "CONNECT_REQUEST_EXPIRED" | "CONNECTION_CANCELLED" | "VIDEOS_PERMISSION_MISSING"; message: string }>
  | SocialNetworkError
  | TokenSealUnavailable
  | PersistenceError;
/** The return locale is that of the opened request, or `null` when it could not be opened. */
export type SocialAccountCompletion = Readonly<{ outcome: Result<SocialAccountConnected, CompleteSocialAccountConnectionError>; locale: string | null }>;

export type ConnectionLog = (level: "info" | "warn" | "error", event: string, fields: Readonly<Record<string, unknown>>) => void;

export type CompleteSocialAccountConnectionDependencies = Readonly<{
  openRequest: (cookie: string) => Result<ConnectRequest, Readonly<{ code: "REQUEST_UNREADABLE"; message: string }>>;
  clock: () => Date;
  exchangeCode: (code: string) => Promise<Result<GrantedAccess, SocialNetworkError>>;
  readProfile: (accessToken: string) => Promise<Result<SocialAccountProfile, SocialNetworkError>>;
  /** Best effort, used only when the videos permission was not granted. */
  revokeAccess: (accessToken: string) => Promise<Result<void, SocialNetworkError>>;
  sealAccess: (access: GrantedAccess) => Result<SealedAccess, TokenSealUnavailable>;
  newId: () => SocialAccountConnectionId;
  transaction: <T, E extends { code?: string; message: string }>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceError>>;
  saveConnection: (connection: NewSocialAccountConnection) => Promise<Result<null, PersistenceError>>;
  requestImport: (payload: Readonly<{ companyId: CompanyId; connectionId: SocialAccountConnectionId }>) => Promise<Result<void, Readonly<{ code: string; message: string }>>>;
  log: ConnectionLog;
}>;

const expired = err({ code: "CONNECT_REQUEST_EXPIRED", message: "The connect request is missing, expired or not yours." } as const);

function sameState(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Finishes the owner's trip: checks the request, trades the code for the access, saves the connection and asks for the first import. */
export async function completeSocialAccountConnection(
  input: CompleteSocialAccountConnectionInput,
  access: ConnectionAccess,
  deps: CompleteSocialAccountConnectionDependencies,
): Promise<SocialAccountCompletion> {
  const started = deps.clock().getTime();
  const durationMs = () => deps.clock().getTime() - started;
  const base = { companyId: access.companyId, userId: access.userId, channel: "tiktok" } as const;
  const failed = (stage: string, error: SocialNetworkError | TokenSealUnavailable | PersistenceError) => deps.log("error", "social_account_connect_failed",
    { ...base, stage, errorCode: error.code, providerErrorCode: "providerErrorCode" in error ? error.providerErrorCode : undefined, durationMs: durationMs() });
  const rejected = (reason: "cancelled" | "permission_missing" | "expired") => deps.log("info", "social_account_connect_rejected", { ...base, reason });

  if (input.requestCookie === null) { rejected("expired"); return { outcome: expired, locale: null }; }
  const opened = deps.openRequest(input.requestCookie);
  if (!opened.success) { rejected("expired"); return { outcome: expired, locale: null }; }
  const request = opened.data;
  const locale = request.locale;
  const valid = input.state !== null && sameState(request.state, input.state) && request.expiresAt.getTime() > started
    && request.companyId === access.companyId && request.userId === access.userId;
  if (!valid) { rejected("expired"); return { outcome: expired, locale }; }
  if (input.error !== null) { rejected("cancelled"); return { outcome: err({ code: "CONNECTION_CANCELLED", message: "The connection was cancelled." }), locale }; }
  if (input.code === null) { rejected("expired"); return { outcome: expired, locale }; }

  const exchanged = await deps.exchangeCode(input.code);
  if (!exchanged.success) { failed("exchange", exchanged.error); return { outcome: exchanged, locale }; }
  const granted = exchanged.data;
  if (!granted.scopes.includes("video.list")) {
    const revoked = await deps.revokeAccess(granted.accessToken);
    if (!revoked.success) deps.log("warn", "social_account_access_revoke_failed", { ...base, errorCode: revoked.error.code, providerErrorCode: revoked.error.providerErrorCode });
    rejected("permission_missing");
    return { outcome: err({ code: "VIDEOS_PERMISSION_MISSING", message: "The videos permission was not granted." }), locale };
  }
  const profile = await deps.readProfile(granted.accessToken);
  if (!profile.success) { failed("profile", profile.error); return { outcome: profile, locale }; }
  const sealed = deps.sealAccess(granted);
  if (!sealed.success) { failed("seal", sealed.error); return { outcome: sealed, locale }; }

  const connectionId = deps.newId();
  const saved = await deps.transaction(access.companyId, () => deps.saveConnection({
    id: connectionId, channel: "tiktok", accountId: profile.data.accountId, displayName: profile.data.displayName,
    access: sealed.data, connectedByUserId: access.userId, connectedAt: deps.clock(),
  }));
  if (!saved.success) { failed("persist", saved.error); return { outcome: saved, locale }; }
  deps.log("info", "social_account_connected", { ...base, connectionId, durationMs: durationMs() });

  const requested = await deps.requestImport({ companyId: access.companyId, connectionId });
  if (!requested.success) deps.log("error", "social_account_import_request_failed", { companyId: access.companyId, connectionId, trigger: "connect", errorCode: requested.error.code });
  return { outcome: ok({ connectionId, displayName: profile.data.displayName }), locale };
}
