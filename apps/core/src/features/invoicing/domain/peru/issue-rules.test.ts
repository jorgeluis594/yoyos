import { describe, expect, test } from "vitest";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import { canIssue } from "@core/src/features/invoicing/domain/peru/issue-rules";

const base = { cancelled: false, paymentStatus: "paid", delivery: { method: "store" }, total: { amount: 89, currency: "PEN" }, receiptLock: null } as unknown as OrderForReceipt;
const code = (order: OrderForReceipt) => { const result = canIssue(order); return result.success ? "ok" : result.error.code; };

describe("canIssue", () => {
  test("refuses a cancelled order before any other reason", () => {
    expect(code({ ...base, cancelled: true, paymentStatus: "pending", delivery: null, receiptLock: { receiptId: "r", status: "issued" } })).toBe("ORDER_CANCELLED");
  });
  test("refuses an order not covered by confirmed payments", () => {
    expect(code({ ...base, paymentStatus: "pending" })).toBe("ORDER_NOT_PAID");
  });
  test("refuses a paid order whose delivery is undefined", () => {
    expect(code({ ...base, delivery: null })).toBe("DELIVERY_UNDEFINED");
  });
  test("refuses an order that already has a live receipt", () => {
    expect(code({ ...base, receiptLock: { receiptId: "r", status: "in_doubt" }, paymentStatus: "pending" })).toBe("RECEIPT_ALREADY_LIVE");
  });
  test("refuses an order whose total is S/ 0.00", () => {
    expect(code({ ...base, total: { amount: 0, currency: "PEN" } })).toBe("NOTHING_TO_INVOICE");
  });
  test("allows a paid order with delivery and no live receipt", () => {
    expect(code(base)).toBe("ok");
  });
});
