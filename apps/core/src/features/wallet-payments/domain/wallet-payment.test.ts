import { expect, test } from "vitest";
import { parseSenderName, parseWalletPaymentCode } from "@core/src/features/wallet-payments/domain/wallet-payment";

test("accepts a sender name of 1 to 120 characters after trimming", () => {
  expect(parseSenderName("  Lucía Quispe  ")).toEqual({ success: true, data: "Lucía Quispe" });
  expect(parseSenderName("a".repeat(120)).success).toBe(true);
  expect(parseSenderName("   ").success).toBe(false);
  expect(parseSenderName("a".repeat(121)).success).toBe(false);
});

test("rejects a code with symbols or longer than 12 characters", () => {
  expect(parseWalletPaymentCode("482")).toEqual({ success: true, data: "482" });
  expect(parseWalletPaymentCode("AB12cd").success).toBe(true);
  expect(parseWalletPaymentCode("48-2").success).toBe(false);
  expect(parseWalletPaymentCode("1".repeat(13)).success).toBe(false);
  expect(parseWalletPaymentCode("").success).toBe(false);
});
