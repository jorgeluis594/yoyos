import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { failureOf, grantedAccessOf, isAlreadyRequested, numberPageOf, phoneNumberOf, providerNumberOf } from "./meta-mapping";

const now = new Date("2026-12-30T15:00:00Z");

test("the provider's number with or without plus sign, spaces and hyphens is one number", () => {
  for (const display of ["51900000100", "+51 900 000 100", "+51 900-000-100", "+51 (900) 000.100"]) expect(phoneNumberOf(display)).toEqual(ok("+51900000100"));
});

test("a number with letters is refused as an unreadable answer", () => {
  for (const display of ["+51 900 ABC 100", "", "+", "51900000100 ext 2"]) expect(phoneNumberOf(display)).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
});

test("an answer without whether the app uses the number is unreadable, not a refused number", () => {
  expect(providerNumberOf({ display_phone_number: "51900000100" })).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
});

test("an access without expiry, or with zero, does not expire", () => {
  expect(grantedAccessOf({ access_token: "a" }, now)).toEqual(ok({ accessToken: "a", accessExpiresAt: null }));
  expect(grantedAccessOf({ access_token: "a", expires_in: 0 }, now)).toEqual(ok({ accessToken: "a", accessExpiresAt: null }));
  expect(grantedAccessOf({ access_token: "a", expires_in: 60 }, now)).toEqual(ok({ accessToken: "a", accessExpiresAt: new Date("2026-12-30T15:01:00Z") }));
});

test("a page without a next one is the last, and a next one without a cursor is unreadable", () => {
  expect(numberPageOf({ data: [{ id: "1" }], paging: { cursors: { after: "x" } } })).toEqual(ok({ ids: ["1"], after: null }));
  expect(numberPageOf({ data: [], paging: { cursors: { after: "x" }, next: "https://next" } })).toEqual(ok({ ids: [], after: "x" }));
  expect(numberPageOf({ data: [], paging: { next: "https://next" } }).success).toBe(false);
});

test("a server error, a rate limit or a transient error can be retried and any other is a rejection", () => {
  expect(failureOf(503, null)).toMatchObject({ code: "PROVIDER_UNAVAILABLE", providerErrorCode: "http_503" });
  expect(failureOf(400, { error: { code: 2, is_transient: true } })).toMatchObject({ code: "PROVIDER_UNAVAILABLE", providerErrorCode: "2" });
  expect(failureOf(400, { error: { code: 100, error_subcode: 36008 } })).toMatchObject({ code: "PROVIDER_REJECTED", providerErrorCode: "100/36008" });
});

test("only Meta's code for a request already made counts as already requested", () => {
  const made = (status: number, error: object) => isAlreadyRequested(failureOf(status, { error }));
  expect(made(400, { code: 2593107 })).toBe(true);
  expect(made(400, { code: 100, error_subcode: 2593107 })).toBe(true);
  expect(made(429, { code: 2593107 })).toBe(true);
  expect(made(400, { code: 2593108 })).toBe(false);
  expect(made(400, { code: 100 })).toBe(false);
  expect(isAlreadyRequested(failureOf(400, null))).toBe(false);
});
