import { limaCalendarDay } from "@shared/orders-date";

/** The document's issue date, `YYYY-MM-DD` in America/Lima. */
export function issueDateOf(now: Date): string {
  return limaCalendarDay(now);
}
