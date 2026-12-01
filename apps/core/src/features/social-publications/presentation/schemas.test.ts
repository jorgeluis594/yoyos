import { expect, test } from "vitest";
import {
  editSocialPublicationRequestSchema, newSocialPublicationSchema, recordSocialPublicationRequestSchema, socialPublicationActionErrorSchema,
  socialPublicationDetailSchema, socialPublicationListItemSchema, socialPublicationListSchema,
} from "./schemas";

const id = "6f0d8f2e-3a4b-4c5d-8e9f-0a1b2c3d4e5f";
const productId = "0b1c2d3e-4f50-4a6b-9c7d-8e9f0a1b2c3d";
const body = { channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: null, viewCount: null, saveCount: null, shareCount: null, productIds: [] };
const base = { id, channel: "tiktok", contentType: "live", startedAt: "2026-12-01T01:00:00.000Z", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120, viewCount: 1200, saveCount: null, shareCount: 0 };

test("the record request accepts channel, content type, start, nulls and no products", () => {
  expect(recordSocialPublicationRequestSchema.safeParse({ id, ...body }).success).toBe(true);
  expect(editSocialPublicationRequestSchema.safeParse(body).success).toBe(true);
});

test("the record request rejects an extra field and the edit request rejects an id", () => {
  expect(recordSocialPublicationRequestSchema.safeParse({ id, ...body, note: "x" }).success).toBe(false);
  expect(editSocialPublicationRequestSchema.safeParse({ id, ...body }).success).toBe(false);
});

test("the request rejects an unknown channel, a malformed time, a negative count and 101 products", () => {
  const rejected = [{ channel: "kwai" }, { contentType: "post" }, { startedTime: "24:00" }, { startedTime: "8:00" }, { startedOn: "2026-02-30" }, { viewCount: -1 }, { viewCount: 1_000_000_000 }, { viewCount: 1.5 }, { productIds: Array.from({ length: 101 }, () => productId) }, { productIds: ["nope"] }];
  for (const change of rejected) expect(recordSocialPublicationRequestSchema.safeParse({ id, ...body, ...change }).success, JSON.stringify(change).slice(0, 40)).toBe(false);
});

test("the response schemas accept a later optional field", () => {
  expect(socialPublicationListItemSchema.safeParse({ ...base, shownProducts: { count: 3, firstNames: ["Casaca", "Polo"] }, chats: 4 }).success).toBe(true);
  expect(socialPublicationDetailSchema.safeParse({ ...base, products: [{ id: productId, name: "Casaca" }], createdAt: "2026-12-01T02:00:00.000Z", updatedAt: "2026-12-01T02:00:00.000Z" }).success).toBe(true);
  expect(socialPublicationListItemSchema.safeParse({ ...base, shownProducts: { count: 3, firstNames: ["a", "b", "c"] } }).success).toBe(false);
});

test("the list, new-form and error answers parse", () => {
  expect(socialPublicationListSchema.safeParse({ items: [], page: 1, pageSize: 20, total: 0, today: "2026-12-01" }).success).toBe(true);
  expect(socialPublicationListSchema.safeParse({ items: [], page: 0, pageSize: 20, total: 0, today: "2026-12-01" }).success).toBe(false);
  expect(newSocialPublicationSchema.safeParse({ id, now: { day: "2026-12-01", time: "09:15" } }).success).toBe(true);
  expect(socialPublicationActionErrorSchema.safeParse({ code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START", field: "startedTime" }).success).toBe(true);
  expect(socialPublicationActionErrorSchema.safeParse({ code: "SOMETHING_ELSE" }).success).toBe(false);
});
