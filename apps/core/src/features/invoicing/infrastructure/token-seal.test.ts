import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { parseProviderToken } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import { openToken, sealToken } from "@core/src/features/invoicing/infrastructure/token-seal";

const key = randomBytes(32);
const token = (() => {
  const parsed = parseProviderToken("factpro-secret-token-123");
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
})();
const sealed = () => {
  const result = sealToken(token, key);
  if (!result.success) throw new Error("Expected the token to seal");
  return result.data;
};

test("a sealed token opens to the same value and never contains it in clear", () => {
  const bytes = sealed();
  expect(Buffer.from(bytes).includes(Buffer.from("factpro-secret-token-123"))).toBe(false);
  expect(Buffer.from(bytes).toString("base64")).not.toContain(Buffer.from("factpro-secret-token-123").toString("base64"));
  expect(bytes[0]).toBe(1);
  expect(bytes.length).toBe(1 + 12 + 16 + "factpro-secret-token-123".length);
  expect(openToken(bytes, key)).toEqual({ success: true, data: "factpro-secret-token-123" });
});

test("two seals of the same token differ", () => {
  expect(Buffer.from(sealed()).equals(Buffer.from(sealed()))).toBe(false);
});

test("a tampered sealed token does not open", () => {
  const bytes = Uint8Array.from(sealed());
  bytes[bytes.length - 1] ^= 1;
  expect(openToken(bytes as never, key)).toMatchObject({ success: false, error: { code: "TOKEN_UNREADABLE" } });
  expect(openToken(sealed(), randomBytes(32))).toMatchObject({ success: false, error: { code: "TOKEN_UNREADABLE" } });
  expect(openToken(new Uint8Array([1, 2, 3]) as never, key)).toMatchObject({ success: false, error: { code: "TOKEN_UNREADABLE" } });
  const otherVersion = Uint8Array.from(sealed());
  otherVersion[0] = 2;
  expect(openToken(otherVersion as never, key)).toMatchObject({ success: false, error: { code: "TOKEN_UNREADABLE" } });
});

test("refuses a key that is not 32 bytes", () => {
  expect(sealToken(token, randomBytes(16))).toMatchObject({ success: false, error: { code: "TOKEN_SEAL_UNAVAILABLE" } });
  expect(openToken(sealed(), randomBytes(31))).toMatchObject({ success: false, error: { code: "TOKEN_UNREADABLE" } });
});
