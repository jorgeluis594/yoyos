/** Store-local wall time ↔ instant for any IANA zone. Pure: uses only `Intl`. */

import type { Result } from "@shared/result";

export type WallTime = Readonly<{ day: string; time: string }>; // "2026-11-30", "20:00"

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A real calendar day, 00:00–23:59. */
export function parseWallTime(day: string, time: string): Result<WallTime, Readonly<{ code: "INVALID_DATE" | "INVALID_TIME"; message: string }>> {
  const parts = dayPattern.exec(day);
  const date = parts ? new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))) : null;
  const isReal = parts !== null && date !== null && date.getUTCFullYear() === Number(parts[1]) && date.getUTCMonth() === Number(parts[2]) - 1 && date.getUTCDate() === Number(parts[3]);
  if (!isReal) return { success: false, error: { code: "INVALID_DATE", message: "The day is not a real calendar day." } };
  if (!timePattern.test(time)) return { success: false, error: { code: "INVALID_TIME", message: "The time must be between 00:00 and 23:59." } };
  return { success: true, data: { day, time } };
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, found);
  }
  return found;
}

/** The wall clock at `instantMs` in the zone, read as if it were UTC. */
function wallClockAsUtc(instantMs: number, timeZone: string): number {
  const fields: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instantMs))) if (part.type !== "literal") fields[part.type] = Number(part.value);
  return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second);
}

/** The zone's offset from UTC in milliseconds at an instant (whole seconds only). */
const offsetAt = (instantMs: number, timeZone: string) => wallClockAsUtc(Math.floor(instantMs / 1000) * 1000, timeZone) - Math.floor(instantMs / 1000) * 1000;

/**
 * Let `naive` be the wall time read as UTC, `before` the zone's offset at `naive − 24 h` and `after` its offset at `naive + 24 h`.
 * Each offset gives a candidate `naive − offset`; a candidate is valid when the zone's offset at it is the one that produced it.
 * - One valid candidate (the ordinary case, and always when `before` equals `after`): that one.
 * - Two valid candidates (a repeated wall time, autumn): the earlier instant.
 * - None valid (a wall time inside a forward gap, spring): `naive − before`, which lands after the gap (02:30 → 03:30).
 * The offset therefore belongs to the resulting instant, not to the day's midnight, and the rule is the same east and west of UTC.
 */
export function wallTimeToInstant(wall: WallTime, timeZone: string): Date {
  const [year, month, day] = wall.day.split("-").map(Number);
  const [hour, minute] = wall.time.split(":").map(Number);
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const before = offsetAt(naive - 24 * HOUR_MS, timeZone);
  const after = offsetAt(naive + 24 * HOUR_MS, timeZone);
  const valid = [...new Set([before, after])].map((offset) => naive - offset).filter((candidate) => naive - candidate === offsetAt(candidate, timeZone));
  return new Date(valid.length > 0 ? Math.min(...valid) : naive - before);
}

export function instantToWallTime(instant: Date, timeZone: string): WallTime {
  const shifted = new Date(Math.floor((instant.getTime() + offsetAt(instant.getTime(), timeZone)) / MINUTE_MS) * MINUTE_MS);
  const iso = shifted.toISOString();
  return { day: iso.slice(0, 10), time: iso.slice(11, 16) };
}
