import { expect, test, vi } from "vitest";
import { readSenderKey, senderKeyConfigured, warnIfSenderKeyMissing } from "@core/src/features/wallet-payments/infrastructure/sender-key";

test("a missing or blank key is not configured", () => {
  expect(readSenderKey({})).toBeNull();
  expect(readSenderKey({ WALLET_PAYMENT_SENDER_KEY: "  " })).toBeNull();
  expect(senderKeyConfigured({ WALLET_PAYMENT_SENDER_KEY: "secret" })).toBe(true);
});

test("the startup check logs wallet_payment_key_missing only when the key is absent", () => {
  const warn = vi.fn();
  expect(warnIfSenderKeyMissing({}, warn)).toBe(true);
  expect(warn).toHaveBeenCalledWith({ event: "wallet_payment_key_missing" }, expect.any(String));
  expect(warnIfSenderKeyMissing({ WALLET_PAYMENT_SENDER_KEY: "k" }, warn)).toBe(false);
});
