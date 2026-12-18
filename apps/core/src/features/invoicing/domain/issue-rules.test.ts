import { describe, expect, test } from "vitest";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import { canIssue } from "@core/src/features/invoicing/domain/issue-rules";
import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";

const base = { cancelled: false, delivery: { method: "store" }, total: { amount: 89, currency: "PEN" }, receiptLock: null, billing: null } as unknown as OrderForReceipt;
const code = (order: OrderForReceipt, existing: ReceiptId | null = null) => { const result = canIssue(order, existing); return result.success ? "ok" : result.error.code; };

describe("canIssue", () => {
  test("refuses an order that already has a receipt in any status, rejected included", () => {
    // The receipt's status is not an input: the rule only sees that one exists, so a rejected one blocks as much as an issued one.
    expect(code(base, "r" as ReceiptId)).toBe("ORDER_HAS_RECEIPT");
    expect(code({ ...base, cancelled: true, total: { amount: 0, currency: "PEN" } } as OrderForReceipt, "r" as ReceiptId)).toBe("ORDER_HAS_RECEIPT");
  });
  test("refuses a cancelled order", () => {
    expect(code({ ...base, cancelled: true })).toBe("ORDER_CANCELLED");
  });
  test("refuses an order with nothing to invoice", () => {
    expect(code({ ...base, total: { amount: 0, currency: "PEN" } })).toBe("NOTHING_TO_INVOICE");
    expect(code({ ...base, cancelled: true, total: { amount: 0, currency: "PEN" } })).toBe("ORDER_CANCELLED");
  });
  test("allows an order whose confirmed payments do not cover the total: issuing is the business's decision", () => {
    expect(code({ ...base, paymentStatus: "pending" } as unknown as OrderForReceipt)).toBe("ok");
  });
  test("allows an order whose delivery is undefined: the receipt just has no delivery line", () => {
    expect(code({ ...base, delivery: null })).toBe("ok");
  });
  test("allows an order with a total and no receipt", () => {
    expect(code(base)).toBe("ok");
  });
});
