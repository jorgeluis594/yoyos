/** Words the dates need that Intl does not give in the form the design asks for. */
export type DayWords = Readonly<{ today: string; yesterday: string }>;

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** Calendar days from `date` to `now` in the phone's time zone. */
function daysBetween(date: Date, now: Date): number {
  const start = (value: Date) => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  return Math.round((start(now) - start(date)) / 86_400_000);
}

/** The key of the calendar day in the phone's time zone. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function timeLabel(sentAt: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(sentAt);
}

/** «10 dic», or «10 dic 2025» when it is another year. */
function shortDay(sentAt: Date, now: Date, locale: string): string {
  const year = sentAt.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const };
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", ...year }).format(sentAt).replace(/\./g, "");
}

/** The time of a conversation's latest message in the list: «12:52», «Ayer», «Sábado», «10 dic», «10 dic 2025». */
export function listTimeLabel(sentAt: Date, now: Date, locale: string, words: DayWords): string {
  const days = daysBetween(sentAt, now);
  if (days <= 0) return timeLabel(sentAt, locale);
  if (days === 1) return words.yesterday;
  if (days < 7) return capitalize(new Intl.DateTimeFormat(locale, { weekday: "long" }).format(sentAt));
  return shortDay(sentAt, now, locale);
}

/** The separator between days: «Hoy», «Ayer», «14 dic», «14 dic 2025». */
export function daySeparatorLabel(sentAt: Date, now: Date, locale: string, words: DayWords): string {
  const days = daysBetween(sentAt, now);
  if (days <= 0) return words.today;
  if (days === 1) return words.yesterday;
  return shortDay(sentAt, now, locale);
}

/** The same separator for a screen reader: «14 de diciembre de 2025». */
export function daySeparatorSpokenLabel(sentAt: Date, now: Date, locale: string, words: DayWords): string {
  const days = daysBetween(sentAt, now);
  if (days <= 0) return words.today;
  if (days === 1) return words.yesterday;
  const year = sentAt.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const };
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", ...year }).format(sentAt);
}
