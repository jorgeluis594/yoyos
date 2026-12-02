import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { instantToWallTime, parseWallTime, wallTimeToInstant } from "@shared/store-time";
import type { SocialFormat } from "@core/src/features/social-publications/domain/social-publication";

/** Initial values, adjustable. */
export const shownWeeksLimit = 8;
export const minimumCompletedWeeks = 2;
export const linkNoticeWeeks = 4;

/** The `YYYY-MM-DD` of a Monday in the store's zone: the identity of a week. */
export type WeekStart = string & { readonly __brand: "WeekStart" };
/** `withYear`: the Monday's year differs from the current year in the zone, so the screen reads no clock. */
export type WeekLabel = Readonly<{ week: WeekStart; withYear: boolean }>;
/** Ascending instants, 2 to 9 values: bucket `i` is `[bounds[i], bounds[i+1])`. */
export type WeekBounds = readonly Date[];

export type PublicationKind = "live" | "video" | "photo" | "story" | "status";
export type PublicationFact = Readonly<{ startedAt: Date; format: SocialFormat; viewCount: number | null }>;

export type WeekPlan =
  | Readonly<{ state: "no_publications" }>
  | Readonly<{ state: "no_messages" }>
  | Readonly<{ state: "not_enough_weeks"; availableFrom: WeekLabel }>
  | Readonly<{ state: "weeks"; weeks: readonly WeekLabel[]; bounds: WeekBounds; linkWeek: WeekStart }>;

export type PublicationWeek = Readonly<{
  label: WeekLabel;
  publications: Readonly<{ total: number; byKind: Readonly<Record<PublicationKind, number>> }>;
  views: number | null;
  newChats: number;
  sales: number;
  salesPerChat: number | null;
}>;

export type PublicationWeeks =
  | Readonly<{ state: "no_publications" }>
  | Readonly<{ state: "no_messages" }>
  | Readonly<{ state: "not_enough_weeks"; availableFrom: WeekLabel }>
  | Readonly<{ state: "weeks"; weeks: readonly PublicationWeek[]; viewsShown: boolean; linkNoticeShown: boolean }>;

const dayMs = 86_400_000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

export function parseWeekStart(value: string): Result<WeekStart, Readonly<{ code: "INVALID_WEEK_START"; message: string }>> {
  const wall = parseWallTime(value, "00:00");
  const monday = wall.success && new Date(utcMs(value)).getUTCDay() === 1;
  return monday ? ok(value as WeekStart) : err({ code: "INVALID_WEEK_START", message: "A week starts on a Monday." });
}

export const addWeeks = (week: WeekStart, count: number): WeekStart => dayOf(utcMs(week) + count * 7 * dayMs) as WeekStart;

/** The calendar day in the zone, moved back to its Monday. Called only for the anchor instants, never per fact. */
export function weekStartOf(instant: Date, timeZone: string): WeekStart {
  const day = utcMs(instantToWallTime(instant, timeZone).day);
  const sinceMonday = (new Date(day).getUTCDay() + 6) % 7;
  return dayOf(day - sinceMonday * dayMs) as WeekStart;
}

/** Monday 00:00 in the zone, as an instant. */
export const weekBoundary = (week: WeekStart, timeZone: string): Date => wallTimeToInstant({ day: week, time: "00:00" }, timeZone);

const weeksBetween = (from: WeekStart, to: WeekStart) => Math.round((utcMs(to) - utcMs(from)) / (7 * dayMs));
const later = (a: WeekStart, b: WeekStart) => (a >= b ? a : b); // `YYYY-MM-DD` sorts as dates do

export type PlanWeeksInput = Readonly<{ now: Date; firstPublicationStart: Date | null; firstMessageReceivedAt: Date | null; timeZone: string }>;

/** Chooses the state before any range is read, so a store in an empty state reads no fact. */
export function planWeeks({ now, firstPublicationStart, firstMessageReceivedAt, timeZone }: PlanWeeksInput): WeekPlan {
  if (firstPublicationStart === null) return { state: "no_publications" };
  if (firstMessageReceivedAt === null) return { state: "no_messages" };
  const currentYear = instantToWallTime(now, timeZone).day.slice(0, 4);
  const label = (week: WeekStart): WeekLabel => ({ week, withYear: week.slice(0, 4) !== currentYear });
  const current = weekStartOf(now, timeZone);
  const linkWeek = weekStartOf(firstMessageReceivedAt, timeZone);
  const first = later(weekStartOf(firstPublicationStart, timeZone), addWeeks(linkWeek, 1));
  const completed = weeksBetween(first, current);
  if (completed < minimumCompletedWeeks) return { state: "not_enough_weeks", availableFrom: label(addWeeks(first, minimumCompletedWeeks)) };
  const shown = Math.min(completed, shownWeeksLimit);
  const weeks = Array.from({ length: shown }, (_, index) => addWeeks(current, index - shown));
  return { state: "weeks", weeks: weeks.map(label), bounds: [...weeks, current].map((week) => weekBoundary(week, timeZone)), linkWeek };
}

/** WhatsApp's story is a «status»; every other network's story stays a story. */
export const publicationKind = (format: SocialFormat): PublicationKind => (format.contentType === "story" && format.channel === "whatsapp" ? "status" : format.contentType);

/** Whole percent, half up, in integer arithmetic. */
export const salesPerChat = (sales: number, newChats: number): number | null => (newChats === 0 ? null : Math.floor((200 * sales + newChats) / (2 * newChats)));

export type WeekFacts = Readonly<{ publications: readonly PublicationFact[]; newChats: readonly number[]; sales: readonly number[] }>;

const countsViews = (format: SocialFormat) => format.channel === "tiktok" && (format.contentType === "video" || format.contentType === "photo");
const emptyKinds = (): Record<PublicationKind, number> => ({ live: 0, video: 0, photo: 0, story: 0, status: 0 });

/** Facts outside the bounds are ignored; a week where no countable publication has views gets `null`. */
export function buildPublicationWeeks(plan: Extract<WeekPlan, { state: "weeks" }>, facts: WeekFacts): Extract<PublicationWeeks, { state: "weeks" }> {
  const kinds = plan.weeks.map(emptyKinds);
  const views: (number | null)[] = plan.weeks.map(() => null);
  for (const publication of facts.publications) {
    const at = publication.startedAt.getTime();
    const index = plan.weeks.findIndex((_, i) => at >= plan.bounds[i]!.getTime() && at < plan.bounds[i + 1]!.getTime());
    if (index < 0) continue;
    kinds[index]![publicationKind(publication.format)] += 1;
    if (countsViews(publication.format) && publication.viewCount !== null) views[index] = (views[index] ?? 0) + publication.viewCount;
  }
  const weeks = plan.weeks.map((label, index): PublicationWeek => {
    const byKind = kinds[index]!;
    const newChats = facts.newChats[index] ?? 0, sales = facts.sales[index] ?? 0;
    return { label, publications: { total: Object.values(byKind).reduce((sum, value) => sum + value, 0), byKind }, views: views[index]!, newChats, sales, salesPerChat: salesPerChat(sales, newChats) };
  });
  return { state: "weeks", weeks, viewsShown: views.some((value) => value !== null), linkNoticeShown: plan.weeks[0]!.week <= addWeeks(plan.linkWeek, linkNoticeWeeks) };
}
