import { country } from "@shared/countries/index";
import type { DispatchDate } from "@shared/dispatch-date";

/** The zone every store sells in until a company time zone exists. */
export const salesTimeZone: string = country.timeZone;

export function salesMidnightUtc(day: string): string {
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: salesTimeZone, timeZoneName: "longOffset" })
    .formatToParts(new Date(`${day}T12:00:00.000Z`)).find((part) => part.type === "timeZoneName")!.value.slice(3);
  return new Date(`${day}T00:00:00${offset || "+00:00"}`).toISOString();
}

export function nextCalendarDay(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): DispatchDate {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as DispatchDate;
}

/** The calendar day it is in `salesTimeZone` at this instant. */
export function salesCalendarDay(now: Date): DispatchDate {
  return new Intl.DateTimeFormat("en-CA", { timeZone: salesTimeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now) as DispatchDate;
}
