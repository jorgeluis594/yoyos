import { isTooOld, readPaymentMaxAgeMs } from "@mobile/features/payment-reader/domain/read-payment";

const now = new Date("2026-12-07T16:00:00Z");

test("a payment read exactly one hour ago is still usable and one millisecond later it is too old", () => {
  expect(isTooOld(new Date(now.getTime() - readPaymentMaxAgeMs), now)).toBe(false);
  expect(isTooOld(new Date(now.getTime() - readPaymentMaxAgeMs - 1), now)).toBe(true);
});
