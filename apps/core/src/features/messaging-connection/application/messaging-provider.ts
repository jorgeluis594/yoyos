import type { Result } from "@shared/result";
import type { DownloadedImage } from "@core/src/shared/images";
import type { GrantedAccess, ProviderNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";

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

/** Who gets a message: the phone, or else the provider's identifier of the person. */
export type Recipient = Readonly<{ kind: "phone"; phone: string }> | Readonly<{ kind: "person"; externalUserId: string }>;

/** What the provider answered to one message. Only `refused` certainly did not leave. */
export type PostedMessage =
  | Readonly<{ kind: "accepted"; externalMessageId: string }>
  | Readonly<{ kind: "refused"; cause: "payment" | "window_closed" | "throughput" | "access" | "unavailable" | "other"; providerErrorCode: string }>
  | Readonly<{ kind: "unknown"; providerErrorCode?: string }>;

/** Sending and what it needs of the account. They need only the access. */
export type MessagingDelivery = Readonly<{
  /** One attempt, never repeated. */
  postMessage: (query: Readonly<{ externalNumberId: string; accessToken: string; recipient: Recipient; message: OutgoingMessage; reference: string; signal: AbortSignal }>) =>
    Promise<PostedMessage>;
  /** The account's time zone as an IANA name, or `null` when the provider names one Yoyos does not know. */
  readAccountTimeZone: (query: Readonly<{ externalAccountId: string; accessToken: string; signal?: AbortSignal }>) => Promise<Result<string | null, MessagingProviderError>>;
}>;
