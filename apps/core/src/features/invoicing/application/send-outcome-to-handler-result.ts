import type { Result } from "@shared/result";
import type { CheckSummary } from "@core/src/features/invoicing/application/check-tax-submission";
import type { SendTaxSubmissionError } from "@core/src/features/invoicing/application/send-tax-submission";

/** What the event handler does with a send: finish the job, fail the attempt so pg-boss retries it, or stop sending for good. */
export type SendDecision = "done" | "retry" | "give_up";

/**
 * Only a send that certainly did not reach the provider is retried: the row went back to `queued` (`not_reached`, `token_refused`), or the send could not start
 * (the claim's row is still `queued`). Every other outcome ends the job: a verdict, a rejection or a possible delivery is for the lookups to settle.
 * The last attempt gives up instead of retrying.
 */
export function decideAfterSend(result: Result<CheckSummary, SendTaxSubmissionError>, attempt: number, maxAttempts: number): SendDecision {
  const notSent = result.success
    ? result.data.kind === "updated" && result.data.submission.status === "queued"
    : result.error.code === "PERSISTENCE_UNAVAILABLE";
  if (!notSent) return "done";
  return attempt >= maxAttempts ? "give_up" : "retry";
}
