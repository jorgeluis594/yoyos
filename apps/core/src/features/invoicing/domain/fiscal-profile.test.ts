import { expect, test } from "vitest";
import { checkNextNumber, parseProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";

test("refuses a next number at or below the last number used in that series", () => {
  expect(checkNextNumber(100, 125)).toEqual({ success: false, error: { rule: "not_above_last_used", lastUsed: 125, message: expect.any(String) } });
  expect(checkNextNumber(125, 125).success).toBe(false);
  expect(checkNextNumber(126, 125).success).toBe(true);
});

test("accepts any next number for a series never used", () => {
  expect(checkNextNumber(1, null).success).toBe(true);
});

test("a token is required and at most 500 characters", () => {
  expect(parseProviderToken("  ")).toEqual({ success: false, error: expect.objectContaining({ issues: [{ field: "token", rule: "required" }] }) });
  expect(parseProviderToken("a".repeat(501))).toEqual({ success: false, error: expect.objectContaining({ issues: [{ field: "token", rule: "format" }] }) });
  expect(parseProviderToken(" abc ")).toEqual({ success: true, data: "abc" });
});
