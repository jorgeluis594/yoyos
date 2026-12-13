import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { wallTimeToInstant } from "@shared/store-time";
import { readPublicationWeeks, type ReadPublicationWeeksDependencies } from "@core/src/features/social-publications/application/read-publication-weeks";
import type { CompanyId } from "@shared/identity";
import type { SocialFormat, SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";

const zone = "America/Lima";
const lima = (day: string, time = "00:00") => wallTimeToInstant({ day, time }, zone);
const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user" };
const video = { channel: "tiktok", contentType: "video" } as SocialFormat;
const persistence = { code: "PERSISTENCE_UNAVAILABLE", message: "down" } as const;

function deps(overrides: Partial<ReadPublicationWeeksDependencies> = {}): ReadPublicationWeeksDependencies {
  return {
    snapshot: async (work) => work(),
    firstPublicationStart: async () => ok(lima("2026-11-04")),
    firstMessageReceivedAt: async () => ok(lima("2026-11-01")),
    publicationsStartedBetween: async () => ok([]),
    countNewChatsPerBucket: async (bounds) => ok(bounds.slice(1).map(() => 0)),
    countSalesPerBucket: async (bounds) => ok(bounds.slice(1).map(() => 0)),
    clock: () => lima("2026-12-02", "10:00"),
    timeZone: zone,
    ...overrides,
  };
}

test("reads no range when the plan is not weeks", async () => {
  const publicationsStartedBetween = vi.fn(), countNewChatsPerBucket = vi.fn(), countSalesPerBucket = vi.fn();
  const empty = { publicationsStartedBetween, countNewChatsPerBucket, countSalesPerBucket } as Partial<ReadPublicationWeeksDependencies>;
  expect(await readPublicationWeeks(access, deps({ ...empty, firstPublicationStart: async () => ok(null) }))).toEqual(ok({ state: "no_publications" }));
  const firstMessageReceivedAt = vi.fn(async () => ok(null));
  expect(await readPublicationWeeks(access, deps({ ...empty, firstMessageReceivedAt }))).toEqual(ok({ state: "no_messages" }));
  expect(await readPublicationWeeks(access, deps({ ...empty, firstPublicationStart: async () => ok(lima("2026-11-30")) }))).toMatchObject({ success: true, data: { state: "not_enough_weeks" } });
  for (const read of [publicationsStartedBetween, countNewChatsPerBucket, countSalesPerBucket]) expect(read).not.toHaveBeenCalled();
});

test("returns the rows built from the publications and the per-bucket counts read with the plan's boundaries", async () => {
  const publicationsStartedBetween = vi.fn(async () => ok([{ startedAt: lima("2026-11-10", "09:00"), format: video, viewCount: 100 }]));
  const countNewChatsPerBucket = vi.fn(async () => ok([4, 8]));
  const countSalesPerBucket = vi.fn(async () => ok([2, 3]));
  const result = await readPublicationWeeks(access, deps({ publicationsStartedBetween, countNewChatsPerBucket, countSalesPerBucket, firstPublicationStart: async () => ok(lima("2026-11-16")) , clock: () => lima("2026-12-01", "10:00") }));
  const bounds = [lima("2026-11-16"), lima("2026-11-23"), lima("2026-11-30")];
  expect(countNewChatsPerBucket).toHaveBeenCalledWith(bounds);
  expect(countSalesPerBucket).toHaveBeenCalledWith(bounds);
  expect(publicationsStartedBetween).toHaveBeenCalledWith(bounds[0], bounds[2]);
  expect(result).toMatchObject({ success: true, data: { state: "weeks", weeks: [
    { label: { week: "2026-11-16" }, publications: { total: 0 }, newChats: 4, sales: 2, salesPerChat: 50 },
    { label: { week: "2026-11-23" }, newChats: 8, sales: 3, salesPerChat: 38 },
  ] } });
});

test("fails the whole read with step new_chats when the chats count fails, returning no partial weeks", async () => {
  const result = await readPublicationWeeks(access, deps({ countNewChatsPerBucket: async () => err(persistence) }));
  expect(result).toEqual(err({ ...persistence, step: "new_chats" }));
});

test("tags a snapshot timeout with the step that was running", async () => {
  const timeout = { code: "STATEMENT_TIMEOUT", message: "slow" } as const;
  const result = await readPublicationWeeks(access, deps({
    snapshot: async (work) => { await work(); return err(timeout); },
    countSalesPerBucket: async () => ok([0, 0, 0, 0, 0, 0, 0]),
  }));
  expect(result).toEqual(err({ ...timeout, step: "sales" }));
});

test("fails with INVALID_STORED_DATA and step publications when a stored publication does not parse", async () => {
  const invalid = { code: "INVALID_STORED_DATA", message: "bad", publicationId: "p" as SocialPublicationId } as const;
  const publicationsStartedBetween = async (): Promise<Result<never, typeof invalid>> => err(invalid);
  const result = await readPublicationWeeks(access, deps({ publicationsStartedBetween }));
  expect(result).toEqual(err({ ...invalid, step: "publications" }));
});

test("tags the first reads with their own step", async () => {
  expect(await readPublicationWeeks(access, deps({ firstPublicationStart: async () => err(persistence) }))).toEqual(err({ ...persistence, step: "first_publication" }));
  expect(await readPublicationWeeks(access, deps({ firstMessageReceivedAt: async () => err(persistence) }))).toEqual(err({ ...persistence, step: "first_message" }));
});
