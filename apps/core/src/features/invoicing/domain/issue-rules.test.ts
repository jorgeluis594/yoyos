import { describe, expect, test } from "vitest";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import { canIssue } from "@core/src/features/invoicing/domain/issue-rules";

const base = { cancelled: false, delivery: { method: "store" }, total: { amount: 89, currency: "PEN" }, receiptLock: null, billing: null } as unknown as OrderForReceipt;
const code = (order: OrderForReceipt) => { const result = canIssue(order); return result.success ? "ok" : result.error.code; };

describe("canIssue", () => {
  test("allows a cancelled order: issuing is the business's decision", () => {
    expect(code({ ...base, cancelled: true })).toBe("ok");
  });
  test("allows an order whose confirmed payments do not cover the total: issuing is the business's decision", () => {
    expect(code({ ...base, paymentStatus: "pending" } as unknown as OrderForReceipt)).toBe("ok");
  });
  test("allows an order whose delivery is undefined: the receipt just has no delivery line", () => {
    expect(code({ ...base, delivery: null })).toBe("ok");
  });
  test("refuses a live receipt before an empty total", () => {
    expect(code({ ...base, total: { amount: 0, currency: "PEN" }, receiptLock: { receiptId: "r", status: "issued" } })).toBe("RECEIPT_ALREADY_LIVE");
  });
  test("refuses an order that already has a live receipt", () => {
    expect(code({ ...base, receiptLock: { receiptId: "r", status: "in_doubt" } })).toBe("RECEIPT_ALREADY_LIVE");
  });
  test("refuses an order whose total is S/ 0.00", () => {
    expect(code({ ...base, total: { amount: 0, currency: "PEN" } })).toBe("NOTHING_TO_INVOICE");
  });
  test("allows an order with a total and no live receipt", () => {
    expect(code(base)).toBe("ok");
  });
});
