import type { ProviderMessage, ProviderPerson } from "@core/src/features/chats/domain/provider-message";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";

/** The messages of one person to one provider number, in one delivery. */
export type ProviderMessageGroup = Readonly<{ externalNumberId: string; person: ProviderPerson; history: boolean; messages: readonly ProviderMessage[] }>;

/** What leaves the provider's adapter of a signed notice: no provider field name passes it. */
export type ProviderDelivery = Readonly<{
  groups: readonly ProviderMessageGroup[];
  /** What happened later with messages Yoyos sent. */
  statuses: readonly MessageStatus[];
  answeredSyncs: readonly Readonly<{ externalNumberId: string; kind: "contacts" | "history"; declined: boolean }>[];
  /** Messages of a kind Yoyos does not read: videos, reactions, documents, groups and the like. */
  unsupported: number;
}>;
