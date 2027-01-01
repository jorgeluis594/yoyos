import type { ConnectionState, WhatsAppErrorCode } from "@mobile/modules/whatsapp/types";
import type { ReceptionStatus } from "@mobile/features/whatsapp/application/reception-lifecycle";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";
import type { NumberRejection } from "@mobile/features/whatsapp/domain/number-check";

export type WhatsAppStatus = Readonly<{
  link: "none" | "otherCompany" | "linked";
  connection: ConnectionState;
  /** The connected number, as WhatsApp reports it; null until it is known. */
  accountId: ReceptionStatus["accountId"];
  qr: Readonly<{ value: string; expiresAt: number }> | null;
  notice: WhatsAppErrorCode | null;
  lastError: ReceptionStatus["lastError"];
  unsynced: number;
  /** The number of the active link; null when it was never known. */
  linkNumber: string | null;
  /** The phone keeps conversations, of this link or of earlier ones. */
  hasChats: boolean;
  /** Why the app ended the last link by itself. */
  numberNotice: NumberRejection | null;
}>;

export const initialWhatsAppStatus: WhatsAppStatus = {
  link: "none", connection: "disconnected", accountId: null, qr: null, notice: null, lastError: null, unsynced: 0,
  linkNumber: null, hasChats: false, numberNotice: null,
};

export function toWhatsAppStatus(input: Readonly<{
  activeLink: WhatsAppLink | null;
  companyId: string;
  reception: ReceptionStatus;
  unsynced: number;
  linkNumber: string | null;
  hasChats: boolean;
  numberNotice: NumberRejection | null;
}>): WhatsAppStatus {
  const link = input.activeLink === null ? "none" : input.activeLink.companyId === input.companyId ? "linked" : "otherCompany";
  const { unsynced, linkNumber, hasChats, numberNotice } = input;
  return { link, ...input.reception, unsynced, linkNumber, hasChats, numberNotice };
}

/** What the chat says above the box, or instead of it on a phone that cannot send; null when it can answer. */
export type SendingBand = "unsupported" | "provider_number" | "not_linked" | "expired" | "disconnected" | "connecting" | "other_number";

export type SendingAvailability = Readonly<{ band: SendingBand | null; blocked: boolean }>;

/**
 * Whether the seller can answer a chat now. While the linked number is not known it counts as connecting, so nothing leaves
 * from the wrong number; a send attempted meanwhile fails at once and can be retried.
 */
export function sendingAvailability(
  status: Pick<WhatsAppStatus, "link" | "connection" | "accountId">, chatAccountId: string | null, supported: boolean,
  /** The chat's number now receives through the official connection. */
  officialNumber = false,
): SendingAvailability {
  const blocked = (band: SendingBand) => ({ band, blocked: true });
  if (!supported) return blocked("unsupported");
  if (officialNumber) return blocked("provider_number");
  if (status.link !== "linked") return blocked("not_linked");
  if (status.connection === "sessionExpired") return blocked("expired");
  if (status.connection === "disconnected") return { band: "disconnected", blocked: false };
  if (status.connection !== "connected" || status.accountId === null) return { band: "connecting", blocked: false };
  if (chatAccountId !== null && status.accountId !== chatAccountId) return blocked("other_number");
  return { band: null, blocked: false };
}
