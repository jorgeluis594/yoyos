import { z } from "zod";

/** Initial value, adjustable with `INVOICING_ALERT_ATTEMPTS`. */
const defaultAttempts = 5;

export type TaxSubmissionAlertsEnv = Readonly<{ recipient: string | null; maxAttempts: number }>;

/** Never throws: a missing or invalid address leaves the alerts pending, and invoicing goes on. */
export function readTaxSubmissionAlertsEnv(env: Record<string, string | undefined>): TaxSubmissionAlertsEnv {
  const recipient = z.email().safeParse(env.INVOICING_ALERT_EMAIL?.trim());
  const attempts = z.coerce.number().int().positive().safeParse(env.INVOICING_ALERT_ATTEMPTS);
  return { recipient: recipient.success ? recipient.data : null, maxAttempts: attempts.success ? attempts.data : defaultAttempts };
}

/** Initial value, adjustable with `INVOICING_REJECTED_LISTED_DAYS`: for how long the list shows a rejected document. */
const defaultRejectedListedDays = 30;

export function readRejectedListedDays(env: Record<string, string | undefined>): number {
  const days = z.coerce.number().int().positive().safeParse(env.INVOICING_REJECTED_LISTED_DAYS);
  return days.success ? days.data : defaultRejectedListedDays;
}
