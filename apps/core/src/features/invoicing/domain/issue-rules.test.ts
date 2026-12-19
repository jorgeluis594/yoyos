import { describe, expect, test } from "vitest";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import { canIssue } from "@core/src/features/invoicing/domain/issue-rules";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";

const base = { cancelled: false, delivery: { method: "store" }, total: { amount: 89, currency: "PEN" }, taxSubmissionLock: null, billing: null } as unknown as OrderForSaleDocument;
const code = (order: OrderForSaleDocument, existing: SaleDocumentId | null = null) => { const result = canIssue(order, existing); return result.success ? "ok" : result.error.code; };

describe("canIssue", () => {
  test("refuses an order that already has a submission in any status, rejected included", () => {
    // The submission's status is not an input: the rule only sees that one exists, so a rejected one blocks as much as an issued one.
    expect(code(base, "r" as SaleDocumentId)).toBe("ORDER_HAS_TAX_DOCUMENT");
    expect(code({ ...base, cancelled: true, total: { amount: 0, currency: "PEN" } } as OrderForSaleDocument, "r" as SaleDocumentId)).toBe("ORDER_HAS_TAX_DOCUMENT");
  });
  test("refuses a cancelled order", () => {
    expect(code({ ...base, cancelled: true })).toBe("ORDER_CANCELLED");
  });
  test("refuses an order with nothing to invoice", () => {
    expect(code({ ...base, total: { amount: 0, currency: "PEN" } })).toBe("NOTHING_TO_INVOICE");
    expect(code({ ...base, cancelled: true, total: { amount: 0, currency: "PEN" } })).toBe("ORDER_CANCELLED");
  });
  test("allows an order whose confirmed payments do not cover the total: issuing is the business's decision", () => {
    expect(code({ ...base, paymentStatus: "pending" } as unknown as OrderForSaleDocument)).toBe("ok");
  });
  test("allows an order whose delivery is undefined: the submission just has no delivery line", () => {
    expect(code({ ...base, delivery: null })).toBe("ok");
  });
  test("allows an order with a total and no submission", () => {
    expect(code(base)).toBe("ok");
  });
});
