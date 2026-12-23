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
