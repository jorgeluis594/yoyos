import { afterFailedAddition } from "@mobile/features/orders/domain/addition-attempt";

const addition = { additionId: "a", variantId: "v", quantity: 1, label: "Polo" };

test.each(["SECURE_STORAGE_ERROR", "COMPANY_REQUIRED", "INVALID_COMPANY"])("an error of the phone (%s) does not end the doubt of an earlier send", (code) => {
  expect(afterFailedAddition(addition, code, true)).toEqual({ kind: "in_doubt", addition, verifying: false });
});

test("an error of the phone on the first send leaves nothing written", () => {
  expect(afterFailedAddition(addition, "SECURE_STORAGE_ERROR", false)).toEqual({ kind: "choosing", additionId: "a", failure: { kind: "not_sent" } });
});
