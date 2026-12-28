import { salesCalendarDay } from "@shared/orders-date";

/** The document's issue date, `YYYY-MM-DD` in `salesTimeZone`. */
export function issueDateOf(now: Date): string {
  return salesCalendarDay(now);
}
