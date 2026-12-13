import type { CompanyId } from "@shared/identity";
import type { SocialChannel } from "@shared/social-publications";

export type SocialAccountConnectionId = string & { readonly __brand: "SocialAccountConnectionId" };
export type ConnectionStatus = "connected" | "reconnect";
export type AccessEndReason = "expired" | "revoked" | "permission_missing" | "unreadable";

/** What the screen needs; never carries the access. */
export type SocialAccountConnectionView = Readonly<{
  id: SocialAccountConnectionId;
  channel: SocialChannel;
  displayName: string;
  status: ConnectionStatus;
  firstImportCompletedAt: Date | null;
  lastImportSucceededAt: Date | null;
  lastImportFailedAt: Date | null;
}>;

export type SocialConnectionState =
  | Readonly<{ kind: "not_connected" }>
  | Readonly<{ kind: "reconnect"; displayName: string }>
  | Readonly<{
    kind: "connected";
    displayName: string;
    import:
      | Readonly<{ kind: "first_running" }>
      | Readonly<{ kind: "first_failed" }>
      | Readonly<{ kind: "updated"; at: Date }>
      | Readonly<{ kind: "update_failed"; lastSucceededAt: Date }>;
  }>;

/**
 * No row → not connected; reconnect → reconnect; first import not finished → running, or failed when a failure was recorded;
 * otherwise «could not update» when the last failure is newer than the last success. «No videos» is not a state: the screen derives it.
 */
export function connectionState(view: SocialAccountConnectionView | null): SocialConnectionState {
  if (view === null) return { kind: "not_connected" };
  if (view.status === "reconnect") return { kind: "reconnect", displayName: view.displayName };
  const { firstImportCompletedAt, lastImportSucceededAt, lastImportFailedAt } = view;
  if (firstImportCompletedAt === null) {
    return { kind: "connected", displayName: view.displayName, import: lastImportFailedAt === null ? { kind: "first_running" } : { kind: "first_failed" } };
  }
  const succeededAt = lastImportSucceededAt ?? firstImportCompletedAt;
  if (lastImportFailedAt !== null && lastImportFailedAt.getTime() > succeededAt.getTime()) {
    return { kind: "connected", displayName: view.displayName, import: { kind: "update_failed", lastSucceededAt: succeededAt } };
  }
  return { kind: "connected", displayName: view.displayName, import: { kind: "updated", at: succeededAt } };
}

/** What a successful exchange with the network returns; sealed content is the `StoredAccess` subset. */
export type GrantedAccess = Readonly<{ accessToken: string; accessExpiresAt: Date; refreshToken: string; accountId: string; scopes: readonly string[] }>;
export type StoredAccess = Pick<GrantedAccess, "accessToken" | "accessExpiresAt" | "refreshToken">;
export type SealedAccess = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedAccess" };
/** The content of the sealed connect-request cookie. */
export type ConnectRequest = Readonly<{ state: string; companyId: CompanyId; userId: string; locale: string; expiresAt: Date }>;
export type SocialAccountProfile = Readonly<{ accountId: string; displayName: string }>;
