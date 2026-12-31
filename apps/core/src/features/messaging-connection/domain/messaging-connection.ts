import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { internationalPhonePattern } from "@shared/phone";

/** Identifies one grant: a new one is made on every connection. */
export type MessagingConnectionId = string & { readonly __brand: "MessagingConnectionId" };
/** The access as stored: opaque bytes. */
export type SealedAccess = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedMessagingAccess" };
/** A number in its one written form, `+` and digits. It is the uniqueness key. */
export type PhoneNumber = string & { readonly __brand: "MessagingPhoneNumber" };

export type InvalidPhoneNumber = Readonly<{ code: "INVALID_PHONE_NUMBER"; message: string }>;

export function parsePhoneNumber(text: string): Result<PhoneNumber, InvalidPhoneNumber> {
  return internationalPhonePattern.test(text)
    ? ok(text as PhoneNumber)
    : err({ code: "INVALID_PHONE_NUMBER", message: "The phone number is not in international format." });
}

/** The result of exchanging the signup code. `accessExpiresAt` is `null` when the access does not expire. */
export type GrantedAccess = Readonly<{ accessToken: string; accessExpiresAt: Date | null }>;

/** What the provider says about a number. */
export type ProviderNumber = Readonly<{ phoneNumber: PhoneNumber; usedInBusinessApp: boolean }>;

/** What the screen read selects: never the access nor the provider's identifiers. */
export type MessagingConnectionView =
  | Readonly<{ status: "connected"; phoneNumber: PhoneNumber; connectedAt: Date; disconnectedAt: null }>
  | Readonly<{ status: "disconnected"; phoneNumber: PhoneNumber; connectedAt: Date; disconnectedAt: Date }>;

export type MessagingConnectionState =
  | Readonly<{ kind: "not_connected" }>
  | Readonly<{ kind: "connected"; phoneNumber: PhoneNumber; connectedAt: Date }>
  | Readonly<{ kind: "disconnected"; phoneNumber: PhoneNumber; disconnectedAt: Date }>;

export function connectionState(view: MessagingConnectionView | null): MessagingConnectionState {
  if (view === null) return { kind: "not_connected" };
  return view.status === "connected"
    ? { kind: "connected", phoneNumber: view.phoneNumber, connectedAt: view.connectedAt }
    : { kind: "disconnected", phoneNumber: view.phoneNumber, disconnectedAt: view.disconnectedAt };
}
