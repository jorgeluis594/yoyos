import type { Result } from "@shared/result";
import type { AccessEndReason, GrantedAccess, SocialAccountProfile } from "@core/src/features/social-publications/domain/social-account-connection";
import type { NetworkVideo } from "@core/src/features/social-publications/domain/imported-video";

export type SocialNetworkError = Readonly<{
  code: "SOCIAL_NETWORK_UNCONFIGURED" | "SOCIAL_NETWORK_UNAVAILABLE" | "SOCIAL_NETWORK_RATE_LIMITED" | "SOCIAL_NETWORK_INVALID_RESPONSE" | "ACCESS_REJECTED";
  message: string;
  /** Opaque, for logs only. */
  providerErrorCode?: string;
  /** Only on `ACCESS_REJECTED`. */
  reason?: AccessEndReason;
  /** Only on `SOCIAL_NETWORK_RATE_LIMITED`. */
  retryAfterSeconds?: number;
}>;

export type VideoPage = Readonly<{ videos: readonly NetworkVideo[]; cursor: number | null; hasMore: boolean }>;

/** A social network's login and video list, named by role. The adapter owns every provider detail and error code. */
export type SocialNetwork = Readonly<{
  authorizationUrl: (state: string) => Result<URL, SocialNetworkError>;
  exchangeCode: (code: string) => Promise<Result<GrantedAccess, SocialNetworkError>>;
  refreshAccess: (refreshToken: string, signal: AbortSignal) => Promise<Result<GrantedAccess, SocialNetworkError>>;
  readProfile: (accessToken: string) => Promise<Result<SocialAccountProfile, SocialNetworkError>>;
  listVideos: (accessToken: string, cursor: number | null, signal: AbortSignal) => Promise<Result<VideoPage, SocialNetworkError>>;
  /** Sends the client key, the client secret and the token. */
  revokeAccess: (accessToken: string) => Promise<Result<void, SocialNetworkError>>;
}>;
