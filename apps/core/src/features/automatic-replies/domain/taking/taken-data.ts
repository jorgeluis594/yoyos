import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";

export type TakenMethod = "home" | "agency" | "store";

/** What the buyer gave for the order and is not saved in it yet. */
export type TakenData = Readonly<{
  buyerName: BuyerName | null;
  phone: PhoneNumber | null;
  recipient: Readonly<{ name: string | null; phone: PhoneNumber | null }> | null;
  document: string | null;
  method: TakenMethod | null;
  place: Readonly<{ district: string; province: string | null }> | null;
  address: string | null;
  agencyWords: string | null;
  /** The row the buyer touched, and the message whose list it was: what that list said is what they saw. */
  chosen: Readonly<{ optionId: DeliveryOptionId; agencyId: DeliveryAgencyId | null; replyId: string }> | null;
  /** The buyer's language as the handover read it: what the messages use until a message of the buyer is read. */
  language: BuyerLanguage | null;
}>;

export const emptyTakenData: TakenData = { buyerName: null, phone: null, recipient: null, document: null, method: null, place: null, address: null, agencyWords: null, chosen: null, language: null };

export const isEmptyTakenData = (data: TakenData): boolean => Object.entries(data).every(([field, value]) => field === "language" || value === null);

/** The newest value wins; what the new reading lacks stays. A new touch also ends what was written before it. */
export function mergeTakenData(known: TakenData, newer: Partial<TakenData>): TakenData {
  const recipient = newer.recipient
    ? { name: newer.recipient.name ?? known.recipient?.name ?? null, phone: newer.recipient.phone ?? known.recipient?.phone ?? null }
    : known.recipient;
  return {
    buyerName: newer.buyerName ?? known.buyerName,
    phone: newer.phone ?? known.phone,
    recipient,
    document: newer.document ?? known.document,
    method: newer.method ?? known.method,
    place: newer.place ?? known.place,
    address: newer.address ?? known.address,
    agencyWords: newer.agencyWords ?? (newer.chosen ? null : known.agencyWords),
    chosen: newer.chosen ?? known.chosen,
    language: newer.language ?? known.language,
  };
}

/** What a handover reads, which is the old chat again: its agency words are not newer than a touch still to be saved. */
export const mergeHandover = (known: TakenData, read: Partial<TakenData>): TakenData =>
  mergeTakenData(known, known.chosen ? { ...read, agencyWords: null } : read);
