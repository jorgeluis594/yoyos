import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { DispatchDate } from "@shared/dispatch-date";
import { addDays } from "@shared/orders-date";
import type { Result } from "@shared/result";

export const transitDayChoices = [0, 1, 2, 3, 4, 5, 6, 7, 10, 15] as const;
/** ISO weekday: 1 is Monday, 7 is Sunday. */
export type DispatchWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type TransitDays = typeof transitDayChoices[number];
type NonEmpty<T> = readonly [T, ...T[]];
/** When an option dispatches. Days and transit time exist together: an option without them has no plan at all. */
export type DispatchPlan = Readonly<{ weekdays: NonEmpty<DispatchWeekday>; transitDays: TransitDays }>;
/** What a plan offers on a date: the days that can be chosen and how long the courier takes. */
export type OfferedDispatch = Readonly<{ days: NonEmpty<DispatchDate>; transitDays: TransitDays }>;
export type DispatchPlanError = Readonly<{ code: "INVALID_DISPATCH_PLAN"; message: string }>;

export const transitDaysSchema = z.literal(transitDayChoices);
export const dispatchWeekdaySchema = z.literal([1, 2, 3, 4, 5, 6, 7]);
const planSchema = z.strictObject({
  weekdays: z.array(dispatchWeekdaySchema).min(1).refine((days) => days.every((day, index) => index === 0 || days[index - 1] < day)),
  transitDays: transitDaysSchema,
});

/** Weekdays come sorted and unique, as they are stored. */
export function parseDispatchPlan(input: unknown): Result<DispatchPlan, DispatchPlanError> {
  const parsed = planSchema.safeParse(input);
  return parsed.success ? ok({ weekdays: parsed.data.weekdays as unknown as DispatchPlan["weekdays"], transitDays: parsed.data.transitDays })
    : err({ code: "INVALID_DISPATCH_PLAN", message: "Dispatch needs sorted weekdays and a transit time" });
}

/** How far ahead a day can be chosen, counting from tomorrow. */
const offeredWindowDays = 14;
const isoWeekday = (day: string) => (new Date(`${day}T00:00:00.000Z`).getUTCDay() || 7) as DispatchWeekday;

/** The days the plan dispatches on within the next 14, from tomorrow. `today` is the sales calendar day. */
export function offeredDispatchDays(plan: DispatchPlan, today: DispatchDate): OfferedDispatch {
  const days = Array.from({ length: offeredWindowDays }, (_, index) => addDays(today, index + 1))
    .filter((day) => plan.weekdays.includes(isoWeekday(day)));
  // Two weeks hold every weekday twice, so a plan always offers days.
  return { days: days as unknown as OfferedDispatch["days"], transitDays: plan.transitDays };
}

export function arrivalDate(day: DispatchDate, transitDays: TransitDays): DispatchDate {
  return addDays(day, transitDays);
}

/**
 * Whether a new delivery drops the saved day: the day had an arrival date, because the order had a transit time, and the new delivery offers no days.
 * A day without arrival date was noted by the seller and stays.
 */
export function clearsDispatchDay(order: Readonly<{ scheduledDispatchDate: DispatchDate | null; deliveryTransitDays?: number | null }>,
  offered: OfferedDispatch | null): boolean {
  return order.scheduledDispatchDate !== null && (order.deliveryTransitDays ?? null) !== null && offered === null;
}
