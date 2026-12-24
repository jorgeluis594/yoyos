import { expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import { activationExpiry, activationLinkState, formatActivationToken, isAccountActive, parseAccountName, parseActivationSecret, parseActivationToken,
  parseNewPassword, parseSecretHash, parseSignupId, type ActivationRecord } from "@core/src/features/users/domain/account-activation";

const id = parseSignupId("3f2b8c1a-9d4e-4f6a-8b2c-1a2b3c4d5e6f");
const secret = parseActivationSecret("A".repeat(20) + "_-" + "b".repeat(21));
const hash = parseSecretHash("a".repeat(64));
const now = new Date("2026-12-24T12:00:00Z");
const record: ActivationRecord = { userId: "user-1" as UserId, email: "rosa@example.com", name: "", emailVerified: false, hasPassword: false, storeName: null, secretHash: hash, expiresAt: activationExpiry(now, 3) };

test("a token survives formatting and parsing, and a malformed one is refused", () => {
  const token = formatActivationToken(id, secret);
  expect(parseActivationToken(token)).toEqual({ success: true, data: { signupId: id, secret } });
  for (const bad of ["", id, `${id}.`, `.${secret}`, `${id}.${secret}.x`, `${id}.${secret.slice(1)}`, `${id}.${secret}=`, `nope.${secret}`])
    expect(parseActivationToken(bad).success).toBe(false);
});

test("an active account wins over a pending, used, expired or replaced link", () => {
  const active = { ...record, emailVerified: true, hasPassword: true };
  const other = parseSecretHash("b".repeat(64));
  expect(activationLinkState(active, hash, now)).toBe("active");
  expect(activationLinkState(active, other, now)).toBe("active");
  expect(activationLinkState(active, hash, activationExpiry(now, 30))).toBe("active");
});

test("a link is unusable at the instant it expires and when its secret was replaced", () => {
  expect(record.expiresAt).toEqual(new Date("2026-12-27T12:00:00Z"));
  expect(activationLinkState(record, hash, new Date(record.expiresAt.getTime() - 1))).toBe("usable");
  expect(activationLinkState(record, hash, record.expiresAt)).toBe("unusable");
  expect(activationLinkState(record, parseSecretHash("b".repeat(64)), now)).toBe("unusable");
});

test("an account verified without a password still has a usable link", () => {
  expect(isAccountActive({ emailVerified: true, hasPassword: false })).toBe(false);
  expect(activationLinkState({ ...record, emailVerified: true }, hash, now)).toBe("usable");
  expect(activationLinkState({ ...record, hasPassword: true }, hash, now)).toBe("usable");
});

test("names are trimmed and accept 1 to 120 characters", () => {
  expect(parseAccountName("  Rosa Díaz  ")).toEqual({ success: true, data: "Rosa Díaz" });
  expect(parseAccountName("a".repeat(120)).success).toBe(true);
  expect(parseAccountName("a".repeat(121)).success).toBe(false);
  expect(parseAccountName("   ").success).toBe(false);
  expect(parseAccountName("Rosa\u0000").success).toBe(false);
});

test("a password is 8 to 128 characters and is not trimmed", () => {
  expect(parseNewPassword(" 123456 ")).toEqual({ success: true, data: " 123456 " });
  expect(parseNewPassword("1234567").success).toBe(false);
  expect(parseNewPassword("a".repeat(129)).success).toBe(false);
});
