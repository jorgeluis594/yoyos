import type { ConnectionState, WhatsAppErrorCode } from "@mobile/modules/whatsapp/types";
import type { ReceptionStatus } from "@mobile/features/whatsapp/application/reception-lifecycle";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";

export type WhatsAppStatus = Readonly<{
  link: "none" | "otherCompany" | "linked";
  connection: ConnectionState;
  /** The connected number, as WhatsApp reports it; null until it is known. */
  accountId: ReceptionStatus["accountId"];
  qr: Readonly<{ value: string; expiresAt: number }> | null;
  notice: WhatsAppErrorCode | null;
  lastError: ReceptionStatus["lastError"];
  unsynced: number;
}>;

export const initialWhatsAppStatus: WhatsAppStatus = {
  link: "none", connection: "disconnected", accountId: null, qr: null, notice: null, lastError: null, unsynced: 0,
};

export function toWhatsAppStatus(input: Readonly<{
  activeLink: WhatsAppLink | null;
  companyId: string;
  reception: ReceptionStatus;
  unsynced: number;
}>): WhatsAppStatus {
  const link = input.activeLink === null ? "none" : input.activeLink.companyId === input.companyId ? "linked" : "otherCompany";
  return { link, ...input.reception, unsynced: input.unsynced };
}

/** What the chat says above the box, or instead of it on a phone that cannot send; null when it can answer. */
export type SendingBand = "unsupported" | "not_linked" | "expired" | "disconnected" | "connecting" | "other_number";

export type SendingAvailability = Readonly<{ band: SendingBand | null; blocked: boolean }>;

/**
 * Whether the seller can answer a chat now. While the linked number is not known it counts as connecting, so nothing leaves
 * from the wrong number; a send attempted meanwhile fails at once and can be retried.
 */
export function sendingAvailability(
  status: Pick<WhatsAppStatus, "link" | "connection" | "accountId">, chatAccountId: string | null, supported: boolean,
): SendingAvailability {
  const blocked = (band: SendingBand) => ({ band, blocked: true });
  if (!supported) return blocked("unsupported");
  if (status.link !== "linked") return blocked("not_linked");
  if (status.connection === "sessionExpired") return blocked("expired");
  if (status.connection === "disconnected") return { band: "disconnected", blocked: false };
  if (status.connection !== "connected" || status.accountId === null) return { band: "connecting", blocked: false };
  if (chatAccountId !== null && status.accountId !== chatAccountId) return blocked("other_number");
  return { band: null, blocked: false };
}
