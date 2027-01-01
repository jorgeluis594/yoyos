/** Messages Meta does not charge for, by number and month. */
export const freeMessagesPerMonth = 1000;

/** The count at which the team is told the free ones are ending. */
export const endingMessagesPerMonth = 800;

/** What Yoyos sent from the number this month; `stopped` once Meta refused one for lack of a payment method. */
export type MessageCount = Readonly<{ sent: number; stopped: boolean }>;

/** `YYYY-MM` of the counter, in the time zone of the account. */
export function messageMonth(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((found) => found.type === type)!.value;
  return `${part("year")}-${part("month")}`;
}
