import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { findSocialPublicationPage } from "@core/src/features/social-publications/application/find-social-publication-page";
import { getSocialPublication } from "@core/src/features/social-publications/application/get-social-publication";
import { recordSocialPublication } from "@core/src/features/social-publications/application/record-social-publication";
import { isPersistenceError } from "@core/src/features/social-publications/application/errors";

const id = "22222222-2222-4222-8222-222222222222";
const down = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };

describe("finding the page of a publication", () => {
  test("pages hold twenty publications, counted from page one", async () => {
    const page = (count: number) => findSocialPublicationPage({ id, startedAt: new Date() } as never, { countBefore: async () => ok(count) });
    expect(await page(0)).toEqual({ success: true, data: 1 });
    expect(await page(19)).toEqual({ success: true, data: 1 });
    expect(await page(20)).toEqual({ success: true, data: 2 });
    expect(await page(45)).toEqual({ success: true, data: 3 });
    expect(await findSocialPublicationPage({ id, startedAt: new Date() } as never, { countBefore: async () => err(down) })).toEqual({ success: false, error: down });
  });
});

describe("reading one publication", () => {
  test("an invalid id answers nothing without reading, and a valid one reads the stored detail", async () => {
    const readPublication = vi.fn(async () => ok({ id } as never));
    expect(await getSocialPublication({ id: "nope" }, { readPublication })).toEqual({ success: true, data: null });
    expect(readPublication).not.toHaveBeenCalled();
    expect(await getSocialPublication({ id: id.toUpperCase() }, { readPublication })).toEqual({ success: true, data: { id } });
    expect(readPublication).toHaveBeenCalledWith(id);
  });
});

describe("recording a publication", () => {
  const input = { id, channel: "tiktok", contentType: "video", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: null,
    viewCount: null, saveCount: null, shareCount: null, productIds: [] } as never;
  const access = { companyId: "11111111-1111-4111-8111-111111111111", userId: "u1" } as never;
  const deps = (overrides: Record<string, unknown> = {}) => ({ transaction: async (_: string, work: () => Promise<unknown>) => work(), publicationExists: async () => ok(false),
    insertPublication: async () => ok(null), clock: () => new Date("2026-12-01T14:00:00Z"), timeZone: "America/Lima", ...overrides }) as never;

  test("answers the recorded publication, or already exists with the id of the stored one", async () => {
    expect(await recordSocialPublication(input, access, deps())).toMatchObject({ success: true, data: { id } });
    expect(await recordSocialPublication(input, access, deps({ publicationExists: async () => ok(true) })))
      .toEqual({ success: false, error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", message: "The publication is already recorded.", publicationId: id } });
  });

  test("a lost race on the id is told apart from another company's id, and storage failures are passed on", async () => {
    const conflict = { code: "ID_CONFLICT", message: "taken" };
    let reads = 0;
    const raced = deps({ insertPublication: async () => err(conflict), publicationExists: async () => ok(++reads > 1) });
    expect(await recordSocialPublication(input, access, raced)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId: id } });
    expect(await recordSocialPublication(input, access, deps({ insertPublication: async () => err(conflict) }))).toEqual({ success: false, error: conflict });
    const second = deps({ insertPublication: async () => err(conflict), publicationExists: vi.fn().mockResolvedValueOnce(ok(false)).mockResolvedValueOnce(err(down)) });
    expect(await recordSocialPublication(input, access, second)).toEqual({ success: false, error: down });
    expect(await recordSocialPublication(input, access, deps({ insertPublication: async () => err(down) }))).toEqual({ success: false, error: down });
  });

  test("only a persistence failure counts as a persistence error", () => {
    expect(isPersistenceError({ code: "PERSISTENCE_UNAVAILABLE" })).toBe(true);
    expect(isPersistenceError({ code: "ID_CONFLICT" })).toBe(false);
    expect(isPersistenceError({})).toBe(false);
  });
});
