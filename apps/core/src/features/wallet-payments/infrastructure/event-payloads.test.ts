import { expect, test } from "vitest";
import { parseWalletPaymentReceived } from "@core/src/features/wallet-payments/infrastructure/event-payloads";

const id = "00000000-0000-4000-8000-000000000001";

test("parses a strict wallet_payment_received payload", () => {
  expect(parseWalletPaymentReceived({ companyId: id, walletPaymentId: id })).toEqual({ success: true, data: { companyId: id, walletPaymentId: id } });
  expect(parseWalletPaymentReceived({ companyId: id, walletPaymentId: id, extra: 1 }).success).toBe(false);
  expect(parseWalletPaymentReceived({ companyId: "x", walletPaymentId: id }).success).toBe(false);
});
