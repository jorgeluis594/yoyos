import type { Result } from "@shared/result";
import type { ProviderMessage, ProviderPerson } from "@core/src/features/chats/domain/provider-message";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";

export type RegisterProviderMessagesInput = Readonly<{
  /** The store number the person wrote to. */
  storePhone: PhoneNumber;
  person: ProviderPerson;
  history: boolean;
  messages: readonly ProviderMessage[];
}>;

export type RegisterProviderMessagesError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "EVENT_BUS_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** Stores what the provider brought of one person, in the company's context. Used by messaging-connection. */
export type RegisterProviderMessages = (input: RegisterProviderMessagesInput) =>
  Promise<Result<Readonly<{ stored: number; duplicates: number }>, RegisterProviderMessagesError>>;
