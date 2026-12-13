import { expect, test } from "vitest";
import { buildSocialPublication, buildSocialPublicationChange, parseStoredFormat, type SocialPublicationFields } from "@core/src/features/social-publications/domain/social-publication";
import type { CompanyId } from "@shared/identity";

const companyId = "11111111-1111-4111-8111-111111111111" as CompanyId;
const id = "22222222-2222-4222-8222-222222222222";
const productA = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-12-01T14:15:40Z"); // 09:15:40 in Lima
const context = { id, companyId, now, timeZone: "America/Lima" };

const fields: SocialPublicationFields = {
  channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120,
  viewCount: null, saveCount: null, shareCount: null, productIds: [],
};

function rejected(result: ReturnType<typeof buildSocialPublication>) {
  if (result.success) throw new Error("expected a rule error");
  return result.error;
}

test("builds a publication with only channel, type and start", () => {
  const built = buildSocialPublication({ ...fields, contentType: "video", durationMinutes: null }, context);
  expect(built).toEqual({ success: true, data: {
    id, companyId, format: { channel: "tiktok", contentType: "video", durationSeconds: null }, startedAt: new Date("2026-12-01T01:00:00Z"),
    metrics: { viewCount: null, saveCount: null, shareCount: null }, productIds: [], externalId: null,
  } });
});

test("builds a live with its duration, a typed zero and the product ids", () => {
  const built = buildSocialPublication({ ...fields, viewCount: 0, productIds: [productA] }, context);
  expect(built).toMatchObject({ success: true, data: { format: { channel: "tiktok", contentType: "live", durationSeconds: 7200 }, metrics: { viewCount: 0, saveCount: null }, productIds: [productA] } });
});

test("a live without a duration keeps it as not entered", () => {
  expect(buildSocialPublication({ ...fields, durationMinutes: null }, context)).toMatchObject({ success: true, data: { format: { contentType: "live", durationSeconds: null } } });
});

test("rejects a start one minute after now and accepts the current minute", () => {
  expect(rejected(buildSocialPublication({ ...fields, startedOn: "2026-12-01", startedTime: "09:16" }, context))).toMatchObject({ code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START", field: "startedTime" });
  expect(buildSocialPublication({ ...fields, startedOn: "2026-12-01", startedTime: "09:15" }, context)).toMatchObject({ success: true, data: { startedAt: new Date("2026-12-01T14:15:00Z") } });
});

test("accepts any past start, years back", () => {
  expect(buildSocialPublication({ ...fields, startedOn: "2019-01-05" }, context)).toMatchObject({ success: true });
});

test("rejects a start that is not a real day or minute", () => {
  expect(rejected(buildSocialPublication({ ...fields, startedOn: "2026-02-30" }, context)).issue).toBe("INVALID_START");
  expect(rejected(buildSocialPublication({ ...fields, startedTime: "24:00" }, context)).issue).toBe("INVALID_START");
});

test("rejects a whatsapp live and a tiktok story", () => {
  expect(rejected(buildSocialPublication({ ...fields, channel: "whatsapp" }, context)).issue).toBe("CONTENT_TYPE_NOT_OFFERED");
  expect(rejected(buildSocialPublication({ ...fields, contentType: "story", durationMinutes: null }, context)).issue).toBe("CONTENT_TYPE_NOT_OFFERED");
});

test("rejects a duration on a video", () => {
  expect(rejected(buildSocialPublication({ ...fields, contentType: "video" }, context))).toMatchObject({ issue: "DURATION_NOT_OFFERED", field: "durationMinutes" });
});

test("rejects a duration of zero, above 24 hours or not whole", () => {
  for (const durationMinutes of [0, 1441, 1.5]) expect(rejected(buildSocialPublication({ ...fields, durationMinutes }, context)).issue).toBe("DURATION_OUT_OF_RANGE");
});

test("rejects saves on a facebook video instead of dropping them", () => {
  expect(rejected(buildSocialPublication({ ...fields, channel: "facebook", contentType: "video", durationMinutes: null, saveCount: 3 }, context))).toMatchObject({ issue: "METRIC_NOT_OFFERED", field: "saveCount" });
});

test("rejects a metric above the maximum, negative or not whole", () => {
  for (const viewCount of [1_000_000_000, -1, 2.5]) expect(rejected(buildSocialPublication({ ...fields, viewCount }, context)).issue).toBe("METRIC_OUT_OF_RANGE");
});

test("rejects a repeated product and a 101st product", () => {
  expect(rejected(buildSocialPublication({ ...fields, productIds: [productA, productA] }, context)).issue).toBe("DUPLICATE_PRODUCT");
  const many = Array.from({ length: 101 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  expect(rejected(buildSocialPublication({ ...fields, productIds: many }, context)).issue).toBe("TOO_MANY_PRODUCTS");
  expect(buildSocialPublication({ ...fields, productIds: many.slice(0, 100) }, context)).toMatchObject({ success: true });
});

test("rejects the same product written in upper and lower case as a repeat and keeps ids in lower case", () => {
  expect(rejected(buildSocialPublication({ ...fields, productIds: [productA, productA.toUpperCase().replace(/-/g, "-")] }, context)).issue).toBe("DUPLICATE_PRODUCT");
  expect(buildSocialPublication({ ...fields, productIds: ["AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"] }, context)).toMatchObject({ success: true, data: { productIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"] } });
});

test("rejects a product id that is not a uuid", () => {
  expect(rejected(buildSocialPublication({ ...fields, productIds: ["abc"] }, context)).issue).toBe("INVALID_PRODUCT_ID");
});

test("rejects an unknown channel code and an unknown content type", () => {
  expect(rejected(buildSocialPublication({ ...fields, channel: "myspace" }, context)).issue).toBe("UNKNOWN_CHANNEL");
  expect(rejected(buildSocialPublication({ ...fields, contentType: "reel" }, context)).issue).toBe("UNKNOWN_CONTENT_TYPE");
});

test("rejects an id that is not a uuid", () => {
  expect(rejected(buildSocialPublication(fields, { ...context, id: "nope" })).issue).toBe("INVALID_ID");
});

test("the change of an edit follows the same rules and carries no company", () => {
  expect(buildSocialPublicationChange(fields, { id, now, timeZone: "America/Lima" })).toMatchObject({ success: true, data: { id, format: { contentType: "live" } } });
  expect(buildSocialPublicationChange({ ...fields, durationMinutes: 0 }, { id, now, timeZone: "America/Lima" })).toMatchObject({ success: false, error: { issue: "DURATION_OUT_OF_RANGE" } });
});

test("a typed live duration in minutes is stored as seconds and read back as the same minutes", () => {
  const built = buildSocialPublication({ ...fields, durationMinutes: 90 }, context);
  if (!built.success || built.data.format.contentType !== "live") throw new Error("expected a live");
  expect(built.data.format.durationSeconds).toBe(5400);
  const stored = parseStoredFormat("tiktok", "live", built.data.format.durationSeconds);
  expect(stored).toMatchObject({ success: true, data: { durationSeconds: 5400 } });
  expect((stored.success && stored.data.contentType === "live" ? stored.data.durationSeconds ?? 0 : 0) / 60).toBe(90);
});

test("a stored live duration that is not whole minutes is invalid stored data", () => {
  expect(parseStoredFormat("tiktok", "live", 90)).toMatchObject({ success: false, error: { issue: "DURATION_OUT_OF_RANGE" } });
  expect(parseStoredFormat("tiktok", "video", 15)).toMatchObject({ success: true, data: { contentType: "video", durationSeconds: 15 } });
  expect(parseStoredFormat("tiktok", "video", 86_401)).toMatchObject({ success: false });
  expect(parseStoredFormat("instagram", "story", 60)).toMatchObject({ success: false });
});
