import { afterEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { createPublicationWeeks, publicationWeeksCacheSeconds } from "@core/src/composition/publication-weeks";
import type { PublicationWeeks, WeekStart } from "@core/src/features/social-publications/domain/publication-weeks";

afterEach(() => { vi.restoreAllMocks(); });

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user" };
const row = (week: string) => ({
  label: { week: week as WeekStart, withYear: false },
  publications: { total: 0, byKind: { live: 0, video: 0, photo: 0, story: 0, status: 0 } }, views: null, newChats: 0, sales: 0, salesPerChat: null,
});
const weeks = (count: number): PublicationWeeks => ({ state: "weeks", weeks: Array.from({ length: count }, (_, i) => row(`2026-11-${String(9 + 7 * i).padStart(2, "0")}`)), viewsShown: false, linkNoticeShown: false });
const base = { cacheSeconds: 60, clock: () => new Date("2026-12-02T15:00:00Z"), timeZone: "America/Lima" };

test("resolves to failed and logs step unexpected once when the read throws", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const boom = new Error("boom");
  const result = await createPublicationWeeks({ ...base, read: async () => { throw boom; } }).read(access);
  expect(result).toEqual({ state: "failed" });
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0]![0]).toMatchObject({ event: "publication_weeks_read_failed", companyId: access.companyId, userId: access.userId, step: "unexpected", err: boom });
});

test("resolves to failed when the mapped result does not match the loader schema", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const result = await createPublicationWeeks({ ...base, read: async () => ok(weeks(1)) }).read(access);
  expect(result).toEqual({ state: "failed" });
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0]![0]).toMatchObject({ step: "unexpected" });
});

test("logs a failed result once with its step and error code, and never caches it", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const read = vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down", step: "new_chats" } as const));
  const service = createPublicationWeeks({ ...base, read });
  expect(await service.read(access)).toEqual({ state: "failed" });
  expect(await service.read(access)).toEqual({ state: "failed" });
  expect(read).toHaveBeenCalledTimes(2);
  expect(error).toHaveBeenCalledTimes(2);
  expect(error.mock.calls[0]![0]).toMatchObject({ step: "new_chats", errorCode: "PERSISTENCE_UNAVAILABLE" });
});

test("serves a success from the cache within the TTL, reads again after it and in a new week, and does not cache when the TTL is 0", async () => {
  vi.spyOn(log, "info").mockImplementation(() => undefined);
  let now = new Date("2026-12-02T15:00:00Z");
  const read = vi.fn(async () => ok(weeks(2)));
  const service = createPublicationWeeks({ ...base, read, clock: () => now });
  await service.read(access); await service.read(access);
  expect(read).toHaveBeenCalledTimes(1);
  now = new Date("2026-12-02T15:01:01Z");
  await service.read(access);
  expect(read).toHaveBeenCalledTimes(2);
  now = new Date("2026-12-07T04:59:30Z"); // still Sunday in Lima: same week
  await service.read(access);
  expect(read).toHaveBeenCalledTimes(3);
  now = new Date("2026-12-07T05:00:10Z"); // Monday 00:00:10 in Lima, inside the TTL of the previous read
  await service.read(access);
  expect(read).toHaveBeenCalledTimes(4);
  const uncached = vi.fn(async () => ok(weeks(2)));
  const off = createPublicationWeeks({ ...base, cacheSeconds: 0, read: uncached });
  await off.read(access); await off.read(access);
  expect(uncached).toHaveBeenCalledTimes(2);
});

test("reads the cache TTL as whole seconds, 60 by default, and rejects anything else", () => {
  expect(publicationWeeksCacheSeconds(undefined)).toEqual(ok(60));
  expect(publicationWeeksCacheSeconds("0")).toEqual(ok(0));
  expect(publicationWeeksCacheSeconds("15")).toEqual(ok(15));
  for (const invalid of ["-1", "1.5", "soon"]) expect(publicationWeeksCacheSeconds(invalid)).toMatchObject({ success: false, error: { code: "INVALID_CONFIGURATION" } });
});
