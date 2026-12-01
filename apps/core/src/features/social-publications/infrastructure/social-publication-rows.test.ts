import { expect, test } from "vitest";
import { parseStoredPublication, type PublicationRow } from "@core/src/features/social-publications/infrastructure/social-publication-rows";

const base: PublicationRow = {
  id: "22222222-2222-4222-8222-222222222222", channel: "tiktok", contentType: "live", startedAt: new Date("2026-12-01T01:00:00Z"),
  durationMinutes: 120, viewCount: null, saveCount: null, shareCount: null,
};
const companyId = "11111111-1111-4111-8111-111111111111";

test("reads a valid row into the domain fields", () => {
  expect(parseStoredPublication(base, companyId)).toEqual({ success: true, data: {
    id: base.id, format: { channel: "tiktok", contentType: "live", durationMinutes: 120 }, startedAt: base.startedAt,
    metrics: { viewCount: null, saveCount: null, shareCount: null },
  } });
});

test("reports a stored channel outside the list as invalid stored data", () => {
  expect(parseStoredPublication({ ...base, channel: "myspace" }, companyId)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA", publicationId: base.id } });
});

test("reports a stored duration on a story as invalid stored data", () => {
  expect(parseStoredPublication({ ...base, channel: "instagram", contentType: "story", durationMinutes: 30 }, companyId)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

test("reports a stored combination the channel does not offer as invalid stored data", () => {
  expect(parseStoredPublication({ ...base, channel: "whatsapp", contentType: "live", durationMinutes: null }, companyId)).toMatchObject({ success: false });
});

test("reports a stored count out of range as invalid stored data", () => {
  expect(parseStoredPublication({ ...base, viewCount: -1 }, companyId)).toMatchObject({ success: false });
  expect(parseStoredPublication({ ...base, viewCount: 1_000_000_000 }, companyId)).toMatchObject({ success: false });
});

test("keeps a stored null count as not entered and 0 as zero", () => {
  expect(parseStoredPublication({ ...base, viewCount: 0, saveCount: null }, companyId)).toMatchObject({ success: true, data: { metrics: { viewCount: 0, saveCount: null } } });
});

test("a live stored without a duration stays a live without duration", () => {
  expect(parseStoredPublication({ ...base, durationMinutes: null }, companyId)).toMatchObject({ success: true, data: { format: { contentType: "live", durationMinutes: null } } });
});

test("reports a stored metric the format does not offer as invalid stored data", () => {
  expect(parseStoredPublication({ ...base, channel: "facebook", contentType: "video", durationMinutes: null, saveCount: 3 }, companyId)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  expect(parseStoredPublication({ ...base, channel: "facebook", contentType: "video", durationMinutes: null, shareCount: 3 }, companyId)).toMatchObject({ success: true });
});

test("accepts any stored uuid shape, as the domain does", () => {
  expect(parseStoredPublication({ ...base, id: "00000000-0000-0000-0000-000000000001" }, companyId)).toMatchObject({ success: true });
});
