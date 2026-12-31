import type { Result } from "@shared/result";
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
