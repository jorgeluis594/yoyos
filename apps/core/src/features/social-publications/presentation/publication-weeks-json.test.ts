import { expect, test } from "vitest";
import { publicationWeeksJsonSchema } from "./publication-weeks-json";

const label = (week: string) => ({ week, withYear: false });
const row = (week: string, overrides: Record<string, unknown> = {}) => ({
  label: label(week),
  publications: { total: 2, byKind: { live: 1, video: 1, photo: 0, story: 0, status: 0 } },
  views: 4600, newChats: 19, sales: 9, salesPerChat: 47, ...overrides,
});
const weeks = (rows: unknown[]) => ({ state: "weeks", weeks: rows, viewsShown: true, linkNoticeShown: false });

test("accepts a weeks payload with 2 rows, views hidden and a row without views", () => {
  const payload = { ...weeks([row("2026-11-02", { views: null }), row("2026-11-09", { views: null })]), viewsShown: false };
  expect(publicationWeeksJsonSchema.safeParse(payload).success).toBe(true);
  expect(publicationWeeksJsonSchema.safeParse(weeks([row("2026-11-02", { views: null }), row("2026-11-09")])).success).toBe(true);
});

test("accepts the failed, empty and not enough weeks states", () => {
  for (const payload of [{ state: "failed" }, { state: "no_publications" }, { state: "no_messages" }, { state: "not_enough_weeks", availableFrom: { week: "2026-12-14", withYear: true } }]) {
    expect(publicationWeeksJsonSchema.safeParse(payload).success, payload.state).toBe(true);
  }
});

test("rejects a loader payload with fewer than 2 weeks in the weeks state", () => {
  expect(publicationWeeksJsonSchema.safeParse(weeks([row("2026-11-02")])).success).toBe(false);
  expect(publicationWeeksJsonSchema.safeParse(weeks([])).success).toBe(false);
});

test("rejects a weeks payload with 9 rows or a row with negative sales", () => {
  const nine = Array.from({ length: 9 }, (_, i) => row(`2026-0${i + 1}-05`));
  expect(publicationWeeksJsonSchema.safeParse(weeks(nine)).success).toBe(false);
  expect(publicationWeeksJsonSchema.safeParse(weeks([row("2026-11-02"), row("2026-11-09", { sales: -1 })])).success).toBe(false);
});
