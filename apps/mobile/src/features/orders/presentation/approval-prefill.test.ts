import { approvalPrefill, noticeVisible } from "@mobile/features/orders/presentation/approval-prefill";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });

test("prefills the amount with the received amount when below the balance", () => {
  expect(approvalPrefill(pen(25), pen(20))).toEqual(pen(20));
});

test("prefills the balance when the received amount is above it", () => {
  expect(approvalPrefill(pen(25), pen(30))).toEqual(pen(25));
  expect(approvalPrefill(pen(25), pen(25))).toEqual(pen(25));
});

test("hides the notice when the current total equals the received amount", () => {
  expect(noticeVisible(pen(20), pen(20))).toBe(false);
  expect(noticeVisible(pen(25), pen(20))).toBe(true);
  expect(noticeVisible(pen(30), pen(20))).toBe(true);
});
