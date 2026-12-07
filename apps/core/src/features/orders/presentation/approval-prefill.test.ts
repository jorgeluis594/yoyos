import { expect, test } from "vitest";
import { approvalPrefill } from "@core/src/features/orders/presentation/approval-prefill";

const money = (amount: number) => ({ amount, currency: "PEN" as const });

test("prefills the received amount when it is below the balance", () => {
  expect(approvalPrefill(money(25), money(20))).toEqual(money(20));
});

test("prefills the balance when the received amount is the balance or above it", () => {
  expect(approvalPrefill(money(25), money(30))).toEqual(money(25));
  expect(approvalPrefill(money(20), money(20))).toEqual(money(20));
});
