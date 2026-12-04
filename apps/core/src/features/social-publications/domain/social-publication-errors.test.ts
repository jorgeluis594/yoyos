import { describe, expect, test } from "vitest";
import { buildSocialPublication, parseSocialPublicationId, type SocialPublicationFields } from "@core/src/features/social-publications/domain/social-publication";
import { parseWeekStart, publicationKind } from "@core/src/features/social-publications/domain/publication-weeks";
import type { CompanyId } from "@shared/identity";

const companyId = "11111111-1111-4111-8111-111111111111" as CompanyId;
const id = "22222222-2222-4222-8222-222222222222";
const productA = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-12-01T14:15:40Z");
const context = { id, companyId, now, timeZone: "America/Lima" };
const fields: SocialPublicationFields = { channel: "tiktok", contentType: "video", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: null,
  viewCount: null, saveCount: null, shareCount: null, productIds: [] };
const rule = (issue: string, message: string, field?: string) => ({ success: false, error: { code: "INVALID_SOCIAL_PUBLICATION", issue, message, ...(field ? { field } : {}) } });
const build = (overrides: Partial<SocialPublicationFields>, at = now) => buildSocialPublication({ ...fields, ...overrides }, { ...context, now: at });

describe("social publication rules answer with the exact issue, message and field", () => {
  test("identity, channel, content type and their combination", () => {
    expect(buildSocialPublication(fields, { ...context, id: "nope" })).toEqual(rule("INVALID_ID", "The publication id is not valid.", "id"));
    expect(parseSocialPublicationId(id.toUpperCase())).toEqual({ success: true, data: id });
    expect(build({ channel: "myspace" })).toEqual(rule("UNKNOWN_CHANNEL", "The channel is not known.", "channel"));
    expect(build({ contentType: "podcast" })).toEqual(rule("UNKNOWN_CONTENT_TYPE", "The content type is not known.", "contentType"));
    expect(build({ channel: "whatsapp", contentType: "video" })).toEqual(rule("CONTENT_TYPE_NOT_OFFERED", "The channel does not offer this content type.", "contentType"));
    expect(build({ durationMinutes: 30 })).toEqual(rule("DURATION_NOT_OFFERED", "Only a live has a duration.", "durationMinutes"));
  });

  test("start: invalid date or time name their field and the current minute is the latest allowed", () => {
    expect(build({ startedOn: "2026-02-31" })).toMatchObject({ success: false, error: { issue: "INVALID_START", field: "startedOn" } });
    expect(build({ startedTime: "25:00" })).toMatchObject({ success: false, error: { issue: "INVALID_START", field: "startedTime" } });
    expect(build({ startedOn: "2026-12-01", startedTime: "09:16" })).toEqual(rule("FUTURE_START", "The start cannot be in the future.", "startedTime"));
    const exact = new Date("2026-12-01T14:15:00Z");
    expect(build({ startedOn: "2026-12-01", startedTime: "09:15" }, exact)).toMatchObject({ success: true });
    expect(build({ startedOn: "2026-12-01", startedTime: "09:15" }, new Date(exact.getTime() - 1))).toMatchObject({ success: false, error: { issue: "FUTURE_START" } });
  });

  test("live duration from one minute to twenty four hours", () => {
    const live = { contentType: "live" as const };
    expect(build({ ...live, durationMinutes: 1 })).toMatchObject({ success: true });
    expect(build({ ...live, durationMinutes: 1440 })).toMatchObject({ success: true });
    for (const durationMinutes of [0, 1441, 1.5]) expect(build({ ...live, durationMinutes })).toEqual(rule("DURATION_OUT_OF_RANGE", "The duration goes from 1 minute to 24 hours.", "durationMinutes"));
  });

  test("metrics must be offered by the format and be whole counts up to 999 999 999", () => {
    expect(build({ contentType: "live", saveCount: 1 })).toEqual(rule("METRIC_NOT_OFFERED", "The format does not offer this metric.", "saveCount"));
    expect(build({ channel: "facebook", saveCount: 1 })).toEqual(rule("METRIC_NOT_OFFERED", "The format does not offer this metric.", "saveCount"));
    expect(build({ channel: "facebook", shareCount: 1 })).toMatchObject({ success: true });
    expect(build({ viewCount: 0, saveCount: 999_999_999 })).toMatchObject({ success: true });
    for (const viewCount of [-1, 1_000_000_000, 1.5]) expect(build({ viewCount })).toEqual(rule("METRIC_OUT_OF_RANGE", "The count must be a whole number from 0 to 999 999 999.", "viewCount"));
  });

  test("products are valid, unique case-insensitively and at most one hundred", () => {
    expect(build({ productIds: ["x"] })).toEqual(rule("INVALID_PRODUCT_ID", "A product id is not valid.", "productIds"));
    expect(build({ productIds: [productA, productA.toUpperCase()] })).toEqual(rule("DUPLICATE_PRODUCT", "A product is repeated.", "productIds"));
    const many = (count: number) => Array.from({ length: count }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
    expect(build({ productIds: many(100) })).toMatchObject({ success: true });
    expect(build({ productIds: many(101) })).toEqual(rule("TOO_MANY_PRODUCTS", "Too many products.", "productIds"));
  });
});

describe("publication weeks", () => {
  test("a week starts on a Monday and only a WhatsApp story is a status", () => {
    expect(parseWeekStart("2026-11-30")).toEqual({ success: true, data: "2026-11-30" });
    expect(parseWeekStart("2026-12-01")).toEqual({ success: false, error: { code: "INVALID_WEEK_START", message: "A week starts on a Monday." } });
    expect(parseWeekStart("nope")).toMatchObject({ success: false, error: { code: "INVALID_WEEK_START" } });
    expect(publicationKind({ channel: "whatsapp", contentType: "story" } as never)).toBe("status");
    expect(publicationKind({ channel: "instagram", contentType: "story" } as never)).toBe("story");
    expect(publicationKind({ channel: "whatsapp", contentType: "video" } as never)).toBe("video");
  });
});
