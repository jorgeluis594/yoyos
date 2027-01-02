import type { Result } from "@shared/result";
import type { DownloadedImage } from "@core/src/shared/images";
import type { GrantedAccess, ProviderNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";

export type MessagingProviderError = Readonly<{
  code: "PROVIDER_UNCONFIGURED" | "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED" | "PROVIDER_INVALID_RESPONSE";
  message: string;
  /** Opaque, for logs only. */
  providerErrorCode?: string;
}>;

/** The provider's side of connecting a number, named by role. The adapter owns every provider detail. */
export type MessagingProvider = Readonly<{
  exchangeCode: (code: string) => Promise<Result<GrantedAccess, MessagingProviderError>>;
  /** `null` when the account does not hold that number. An answer without an expected field is an error, never `null`. */
  readNumber: (query: Readonly<{ externalAccountId: string; externalNumberId: string; accessToken: string }>) =>
    Promise<Result<ProviderNumber | null, MessagingProviderError>>;
  subscribeToNotices: (query: Readonly<{ externalAccountId: string; accessToken: string }>) => Promise<Result<null, MessagingProviderError>>;
}>;

type SyncQuery = Readonly<{ externalNumberId: string; accessToken: string }>;

/**
 * Asks the provider to send a number's contacts and message history, as notices. They need only the access, not the app's credentials.
 * A request the provider says was already made succeeds.
 */
export type MessagingSync = Readonly<{
  requestContacts: (query: SyncQuery) => Promise<Result<null, MessagingProviderError>>;
  requestHistory: (query: SyncQuery) => Promise<Result<null, MessagingProviderError>>;
}>;

export type MessagingMediaError = MessagingProviderError | Readonly<{ code: "PHOTO_GONE" | "IMAGE_TOO_LARGE"; message: string }>;

type MediaQuery = Readonly<{ mediaId: string; accessToken: string; signal: AbortSignal }>;

/** Brings a file the provider holds. It needs only the access. An audio fails with the codes of a photo. */
export type MessagingMedia = Readonly<{
  fetchPhoto: (query: MediaQuery) => Promise<Result<DownloadedImage, MessagingMediaError>>;
  fetchAudio: (query: MediaQuery) => Promise<Result<DownloadedImage, MessagingMediaError>>;
}>;
