/** One product a seller adds from the order detail. The id is created when the sheet opens, before any tap. */
export type Addition = Readonly<{ additionId: string; variantId: string; quantity: number;
  /** How the variant is named to the seller, also after the app was closed; core does not receive it. */
  label: string }>;

export type AdditionAttempt =
  /** Nothing is written yet: `failure` says why the last press saved nothing. */
  | Readonly<{ kind: "choosing"; additionId: string; failure: AdditionFailure | null }>
  | Readonly<{ kind: "saving"; addition: Addition }>
  /** The answer was lost: the request may or may not have been saved. */
  | Readonly<{ kind: "in_doubt"; addition: Addition; verifying: boolean }>;

export type AdditionFailure = Readonly<{ kind: "not_sent" } | { kind: "refused"; code: string; label: string }>;

/** While one is unresolved, its id is the only one there can be for the order. */
export const isUnresolved = (attempt: AdditionAttempt | null) => attempt?.kind === "saving" || attempt?.kind === "in_doubt";

export const startAddition = (additionId: string): AdditionAttempt => ({ kind: "choosing", additionId, failure: null });

/** Answers that may have been lost, or that never looked at the request: they say nothing about an earlier one. */
const lostCodes = new Set(["NETWORK_ERROR", "SERVER_ERROR", "INTERNAL_ERROR", "INVALID_RESPONSE", "OPERATION_CANCELLED"]);
const uninformativeCodes = new Set(["SERVICE_UNAVAILABLE", "RATE_LIMITED", "UNAUTHENTICATED",
  // The phone or the session stopped the request before core saw it.
  "SECURE_STORAGE_ERROR", "COMPANY_REQUIRED", "INVALID_COMPANY"]);

/** What a failed write leaves, for any write that core recognizes by its id. */
export function afterFailedWrite(code: string, wasInDoubt: boolean): "in_doubt" | "not_sent" | "refused" {
  if (lostCodes.has(code) || (wasInDoubt && uninformativeCodes.has(code))) return "in_doubt";
  return uninformativeCodes.has(code) ? "not_sent" : "refused";
}

/**
 * What a failed send leaves. A lost answer is a doubt. A refusal of core is definite, because core looks for the id before anything else;
 * one that never got that far only ends a request that was not already in doubt.
 */
export function afterFailedAddition(addition: Addition, code: string, wasInDoubt: boolean): AdditionAttempt {
  const left = afterFailedWrite(code, wasInDoubt);
  if (left === "in_doubt") return { kind: "in_doubt", addition, verifying: false };
  return { kind: "choosing", additionId: addition.additionId,
    failure: left === "not_sent" ? { kind: "not_sent" } : { kind: "refused", code, label: addition.label } };
}
