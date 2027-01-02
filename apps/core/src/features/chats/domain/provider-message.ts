import type { ContactUsername } from "@core/src/features/contacts/domain/contact";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { ProtocolMessageId } from "@core/src/features/chats/domain/mobile-message";

/** The provider's identifier of a person: opaque, never logged, and not a LID or a number. */
export type ExternalUserId = string & { readonly __brand: "ExternalUserId" };

/** Who the provider says wrote, or was written to. */
export type ProviderPerson = Readonly<{ externalUserId: ExternalUserId; phone: PhoneNumber | null; username: ContactUsername | null }>;

/** A buyer's message Yoyos does not show: only its kind is read. */
export const unshownKinds = ["audio", "video", "sticker", "document", "location", "contact", "other"] as const;
export type UnshownKind = (typeof unshownKinds)[number];

/** A message as the provider delivers it. Its identifiers stay opaque strings; none is logged. */
export type ProviderMessage = Readonly<{
  externalMessageId: ProtocolMessageId;
  direction: "incoming" | "outgoing";
  sentAt: Date;
  content: Readonly<{ type: "text"; text: string; chosenOption?: string }> | Readonly<{ type: "image"; mediaId: string; caption: string | null }>
    /** Only an incoming message that is not history. */
    | Readonly<{ type: "unshown"; kind: UnshownKind }>;
}>;

/** null: text, or a photo whose image is stored. */
export type PhotoState = "pending" | "unavailable" | null;

/** Whether the database accepts the text: it refuses a null character, and half of a surrogate pair is not UTF-8. */
export const isStorableText = (text: string): boolean => !/[\0\p{Cs}]/u.test(text);

/** 1 to 200 characters without spaces. */
export function parseExternalUserId(raw: string): ExternalUserId | null {
  return raw.length >= 1 && raw.length <= 200 && !/\s/u.test(raw) && isStorableText(raw) ? (raw as ExternalUserId) : null;
}
