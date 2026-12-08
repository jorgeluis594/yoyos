import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { sealToken, type PlainToken } from "@core/src/shared/infrastructure/token-seal";
import type { ConnectRequest, SealedAccess } from "@core/src/features/social-publications/domain/social-account-connection";
import { openConnectRequest, openStoredAccess, sealConnectRequest, sealStoredAccess } from "@core/src/features/social-publications/infrastructure/access-seal";

const key = randomBytes(32);
const access = { accessToken: "act.secret-access", accessExpiresAt: new Date("2026-12-05T10:00:00.000Z"), refreshToken: "rft.secret-refresh" };
const request: ConnectRequest = { state: "state-1", companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user-1", locale: "es-PE", expiresAt: new Date("2026-12-04T15:10:00.000Z") };

function sealedAccess() {
  const sealed = sealStoredAccess(access, key);
  if (!sealed.success) throw new Error("Expected the access to seal");
  return sealed.data;
}

test("a sealed access opens to the same tokens and expiry and never carries them in clear", () => {
  const sealed = sealedAccess();
  expect(Buffer.from(sealed).includes(Buffer.from("act.secret-access"))).toBe(false);
  expect(openStoredAccess(sealed, key)).toEqual({ success: true, data: access });
});

test("an access sealed with another key, tampered or sealed with another shape is unreadable", () => {
  expect(openStoredAccess(sealedAccess(), randomBytes(32))).toMatchObject({ success: false, error: { code: "TOKEN_UNREADABLE" } });
  const tampered = Uint8Array.from(sealedAccess());
  tampered[tampered.length - 1] ^= 1;
  expect(openStoredAccess(tampered as SealedAccess, key)).toMatchObject({ success: false });
  const wrongShape = sealToken(JSON.stringify({ accessToken: "a", extra: true }) as PlainToken, key);
  if (!wrongShape.success) throw new Error("seal");
  expect(openStoredAccess(wrongShape.data as unknown as SealedAccess, key)).toMatchObject({ success: false });
  const notJson = sealToken("not json" as PlainToken, key);
  if (!notJson.success) throw new Error("seal");
  expect(openStoredAccess(notJson.data as unknown as SealedAccess, key)).toMatchObject({ success: false });
});

test("sealing without a 32-byte key is unavailable", () => {
  expect(sealStoredAccess(access, randomBytes(16))).toMatchObject({ success: false, error: { code: "TOKEN_SEAL_UNAVAILABLE" } });
  expect(sealConnectRequest(request, randomBytes(16))).toMatchObject({ success: false, error: { code: "TOKEN_SEAL_UNAVAILABLE" } });
});

test("a connect request round-trips through a cookie-safe value without exposing its content", () => {
  const sealed = sealConnectRequest(request, key);
  if (!sealed.success) throw new Error("Expected the request to seal");
  expect(sealed.data).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(Buffer.from(sealed.data, "base64url").includes(Buffer.from("state-1"))).toBe(false);
  expect(openConnectRequest(sealed.data, key)).toEqual({ success: true, data: request });
});

test("a connect request that is garbage, tampered or sealed with another key is unreadable", () => {
  const sealed = sealConnectRequest(request, key);
  if (!sealed.success) throw new Error("Expected the request to seal");
  expect(openConnectRequest("%%%", key)).toMatchObject({ success: false, error: { code: "REQUEST_UNREADABLE" } });
  expect(openConnectRequest(sealed.data.slice(0, -4), key)).toMatchObject({ success: false });
  expect(openConnectRequest(sealed.data, randomBytes(32))).toMatchObject({ success: false });
});
