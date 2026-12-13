import { billingDocumentNumberValid } from "@shared/orders-billing";
import { normalizeDocumentNumber, type CustomerDocumentTypeJson } from "@shared/customer-identity";
import { internationalPhonePattern } from "@shared/phone";

export type LookupRequest = Readonly<{ kind: "document"; document: Readonly<{ type: CustomerDocumentTypeJson; number: string }> }> | Readonly<{ kind: "phone"; phone: string }>;
export type LookupMatch = Readonly<{ name: string; phone?: string | null }>;
export type LookupForm = Readonly<{ documentType: CustomerDocumentTypeJson; documentNumber: string; phone: string }>;
/** Which of the buyer's fields an autocomplete filled: the note under «Teléfono» shows while any of them is still as filled. */
export type FilledFields = Readonly<{ name: boolean; phone: boolean }>;
export const noFilled: FilledFields = { name: false, phone: false };

/**
 * What leaving a field looks up, one rule for both: the document with a valid format, or the phone with a valid number when the document is empty.
 * A document that is typed (even one that matched nobody) never lets the phone look anything up.
 */
export function lookupRequestFor(trigger: "document" | "phone", form: LookupForm): LookupRequest | null {
  const number = normalizeDocumentNumber(form.documentNumber);
  if (trigger === "document") return number !== "" && billingDocumentNumberValid(form.documentType, number) ? { kind: "document", document: { type: form.documentType, number } } : null;
  return number === "" && internationalPhonePattern.test(form.phone) ? { kind: "phone", phone: form.phone } : null;
}

/** What a lookup was about; a response for another key is a stale answer. */
export const lookupKey = (request: LookupRequest) => request.kind === "document" ? `document:${request.document.type}:${request.document.number}` : `phone:${request.phone}`;

/**
 * What a lookup answer fills: only «Nombre» and «Teléfono», only where they are empty and the buyer has not typed in them since the lookup started.
 * An answer for a document or phone the buyer has changed, or one that arrives once the buyer confirmed, fills nothing.
 */
export function fillFromLookup(match: LookupMatch | null, context: Readonly<{
  current: Readonly<{ name: string; phone: string }>; editedSince: FilledFields; stale: boolean; confirming: boolean;
}>): Readonly<{ name?: string; phone?: string }> {
  if (!match || context.stale || context.confirming) return {};
  return {
    ...match.name && context.current.name.trim() === "" && !context.editedSince.name ? { name: match.name } : {},
    ...match.phone && context.current.phone.trim() === "" && !context.editedSince.phone ? { phone: match.phone } : {},
  };
}

export const noteVisible = (filled: FilledFields) => filled.name || filled.phone;
/** The buyer edited a field: if it was filled by the lookup, the note no longer describes it. */
export const afterBuyerEdit = (filled: FilledFields, field: keyof FilledFields): FilledFields => filled[field] ? noFilled : filled;
