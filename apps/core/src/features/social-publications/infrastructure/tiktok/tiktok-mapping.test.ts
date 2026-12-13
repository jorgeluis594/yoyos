import { expect, test } from "vitest";
import { grantedAccessOf, networkVideoOf, retryAfterSecondsOf, tiktokFailureOf, videoPageOf } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-mapping";

test("maps TikTok's video object to a network video with create_time in seconds", () => {
  expect(networkVideoOf({ id: "7301", create_time: 1764000000, duration: 15, view_count: 4600, share_count: 12 })).toEqual({
    externalId: "7301", publishedAt: new Date(1764000000 * 1000), durationSeconds: 15, viewCount: 4600, shareCount: 12,
  });
});

test("a video object with missing or wrongly typed fields maps them to null for the domain to judge", () => {
  expect(networkVideoOf({ id: 7301, create_time: "soon", view_count: null })).toEqual({ externalId: "7301", publishedAt: null, durationSeconds: null, viewCount: null, shareCount: null });
  expect(networkVideoOf("nope")).toMatchObject({ externalId: "", publishedAt: null });
});

test("maps invalid_grant, access_token_invalid, scope_not_authorized, rate_limit_exceeded and internal_error to their neutral codes", () => {
  const api = (status: number, code: string, headers: string | null = null) => tiktokFailureOf({ status, body: { error: { code, message: "m", log_id: "l" } }, retryAfter: headers });
  expect(tiktokFailureOf({ status: 400, body: { error: "invalid_grant", error_description: "x" }, retryAfter: null })).toMatchObject({ code: "ACCESS_REJECTED", reason: "expired", providerErrorCode: "invalid_grant" });
  expect(api(401, "access_token_invalid")).toMatchObject({ code: "ACCESS_REJECTED", reason: "revoked", providerErrorCode: "access_token_invalid" });
  expect(api(401, "scope_not_authorized")).toMatchObject({ code: "ACCESS_REJECTED", reason: "permission_missing" });
  expect(api(429, "rate_limit_exceeded")).toMatchObject({ code: "SOCIAL_NETWORK_RATE_LIMITED", retryAfterSeconds: 60 });
  expect(api(500, "internal_error")).toMatchObject({ code: "SOCIAL_NETWORK_UNAVAILABLE" });
  expect(api(400, "invalid_params")).toMatchObject({ code: "SOCIAL_NETWORK_INVALID_RESPONSE" });
  expect(api(400, "scope_permission_missed")).toMatchObject({ code: "SOCIAL_NETWORK_INVALID_RESPONSE" });
  expect(tiktokFailureOf({ status: 500, body: { error: "server_error" }, retryAfter: null })).toMatchObject({ code: "SOCIAL_NETWORK_UNAVAILABLE" });
  expect(tiktokFailureOf({ status: 503, body: { error: "temporarily_unavailable" }, retryAfter: null })).toMatchObject({ code: "SOCIAL_NETWORK_UNAVAILABLE" });
});

test("an unknown error is unavailable on 5xx and an invalid response otherwise, and an unreadable body follows the status", () => {
  expect(tiktokFailureOf({ status: 502, body: null, retryAfter: null })).toMatchObject({ code: "SOCIAL_NETWORK_UNAVAILABLE" });
  expect(tiktokFailureOf({ status: 200, body: null, retryAfter: null })).toMatchObject({ code: "SOCIAL_NETWORK_INVALID_RESPONSE" });
  expect(tiktokFailureOf({ status: 418, body: { error: { code: "teapot" } }, retryAfter: null })).toMatchObject({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", providerErrorCode: "teapot" });
});

test("a 429 carries the Retry-After seconds capped at 120, or 60 without the header", () => {
  expect(retryAfterSecondsOf("5")).toBe(5);
  expect(retryAfterSecondsOf("900")).toBe(120);
  expect(retryAfterSecondsOf(null)).toBe(60);
  expect(retryAfterSecondsOf("Wed, 21 Oct 2026 07:28:00 GMT")).toBe(60);
  expect(retryAfterSecondsOf("0")).toBe(60);
  expect(tiktokFailureOf({ status: 429, body: {}, retryAfter: "5" })).toMatchObject({ code: "SOCIAL_NETWORK_RATE_LIMITED", retryAfterSeconds: 5 });
});

test("a token response without video.list in scope reports the granted scopes as returned", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  const body = { access_token: "a", expires_in: 7200, refresh_token: "r", refresh_expires_in: 31536000, open_id: "open-1", scope: "user.info.basic", token_type: "Bearer" };
  expect(grantedAccessOf(body, now)).toEqual({ success: true, data: { accessToken: "a", accessExpiresAt: new Date("2026-12-04T12:00:00Z"), refreshToken: "r", accountId: "open-1", scopes: ["user.info.basic"] } });
});

test("a token response that does not fit its schema is an invalid response", () => {
  expect(grantedAccessOf({ access_token: "a" }, new Date())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_INVALID_RESPONSE" } });
});

test("an account with no public videos is an empty last page, whether videos or has_more are null, missing or data is absent", () => {
  const empty = { success: true, data: { videos: [], cursor: null, hasMore: false } };
  expect(videoPageOf({ data: { videos: null, has_more: false }, error: { code: "ok" } })).toEqual(empty);
  expect(videoPageOf({ data: { videos: [] }, error: { code: "ok" } })).toEqual(empty);
  expect(videoPageOf({ data: {}, error: { code: "ok" } })).toEqual(empty);
  expect(videoPageOf({ error: { code: "ok" } })).toEqual(empty);
});

test("a page that says it has more but gives no cursor, or whose videos are not a list, is an invalid response", () => {
  expect(videoPageOf({ data: { videos: [], has_more: true } })).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_INVALID_RESPONSE" } });
  expect(videoPageOf({ data: { videos: "nope", has_more: false } })).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_INVALID_RESPONSE" } });
});
