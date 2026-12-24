import type { SendOutcome } from "@mobile/modules/whatsapp/types";

/** Longest text the box can send, and the longest one attempt may take (initial values, adjustable). */
export const MAX_TEXT_LENGTH = 4000;
export const SEND_TIMEOUT_MS = 30_000;

export type SendFailure = "not_connected" | "refused" | "in_doubt";

/** The life of a message sent from Yoyos on this phone; registration in core is `SyncState`, another lifecycle. */
export type SendState =
  | Readonly<{ kind: "sending"; mayHaveArrived: boolean }>
  | Readonly<{ kind: "sent" }>
  | Readonly<{ kind: "failed"; failure: SendFailure }>;

export type SendAttempt = Readonly<{
  /** An earlier attempt may have reached the buyer. */
  mayHaveArrived: boolean;
  /** The buyer's phone already answered that it has the message. */
  delivered: boolean;
}>;

export type FinishedSend = Exclude<SendState, Readonly<{ kind: "sending" }>>;

/** After a doubt, a new attempt that did not leave settles nothing about the earlier one. */
export function finishAttempt(attempt: SendAttempt, outcome: SendOutcome): FinishedSend {
  if (attempt.delivered || outcome.kind === "accepted") return { kind: "sent" };
  if (attempt.mayHaveArrived || outcome.kind === "unconfirmed") return { kind: "failed", failure: "in_doubt" };
  return { kind: "failed", failure: outcome.kind === "refused" ? "refused" : "not_connected" };
}

export type SendErrorCode =
  | "EMPTY_TEXT" | "TEXT_TOO_LONG" | "CHAT_NOT_FOUND" | "LOCAL_STORAGE_FAILED" | "SENDING_UNAVAILABLE" | "ALREADY_SENDING"
  | "REVIEW_DUE" | "ORDER_CANCELLED" | "STORE_LINK_REQUIRED" | "LINK_UNREADABLE" | "LINK_NO_LONGER_WORKS";

/** `order` names the order of a link that could not be sent. */
export type SendError = Readonly<{ code: SendErrorCode; message: string; order?: Readonly<{ id: string; number: number }> }>;

const diagnostics: Record<SendErrorCode, string> = {
  EMPTY_TEXT: "The text is empty", TEXT_TOO_LONG: "The text is too long", CHAT_NOT_FOUND: "The chat or message is not on this phone",
  LOCAL_STORAGE_FAILED: "Local storage failed", SENDING_UNAVAILABLE: "This phone cannot send for this company", ALREADY_SENDING: "The message is not waiting for a retry",
  REVIEW_DUE: "The order has changes to review", ORDER_CANCELLED: "The order is cancelled", STORE_LINK_REQUIRED: "The store has no link",
  LINK_UNREADABLE: "The order link could not be read", LINK_NO_LONGER_WORKS: "The link of the message no longer opens the order",
};

export const sendError = (code: SendErrorCode, order?: SendError["order"]): SendError =>
  ({ code, message: diagnostics[code], ...(order === undefined ? {} : { order }) });
