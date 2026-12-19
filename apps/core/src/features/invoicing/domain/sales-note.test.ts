import { describe, expect, test } from "vitest";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { canIssueSalesNote, parseCustomerName, salesNoteDigest, salesNoteIssuerOf, salesNoteLinesOf, type OrderDocumentKinds } from "@core/src/features/invoicing/domain/sales-note";
import { sampleLine } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-fixtures";
import { profile, sha256Hex } from "@core/src/features/invoicing/application/sale-document-test-support";

const order = { cancelled: false, delivery: null, total: { amount: 89, currency: "PEN" }, taxSubmissionLock: null } as unknown as OrderForSaleDocument;
const none: OrderDocumentKinds = { taxDocument: false, salesNote: null };
const code = (target: OrderForSaleDocument, kinds: OrderDocumentKinds = none) => { const result = canIssueSalesNote(target, kinds); return result.success ? "ok" : result.error.code; };

describe("sales note rules", () => {
  test("refuses a sales note when the order already has one, before checking the cancellation", () => {
    expect(code({ ...order, cancelled: true }, { taxDocument: false, salesNote: "n" as SaleDocumentId })).toBe("ORDER_HAS_SALES_NOTE");
    expect(code(order, { taxDocument: true, salesNote: "n" as SaleDocumentId })).toBe("ORDER_HAS_SALES_NOTE");
  });
  test("refuses a sales note when the order already has a boleta or factura", () => {
    expect(code(order, { taxDocument: true, salesNote: null })).toBe("ORDER_HAS_TAX_DOCUMENT");
  });
  test("refuses a sales note on a cancelled order and on an order with a zero total", () => {
    expect(code({ ...order, cancelled: true })).toBe("ORDER_CANCELLED");
    expect(code({ ...order, total: { amount: 0, currency: "PEN" } } as OrderForSaleDocument)).toBe("NOTHING_TO_INVOICE");
    expect(code({ ...order, cancelled: true, total: { amount: 0, currency: "PEN" } } as OrderForSaleDocument)).toBe("ORDER_CANCELLED");
  });
  test("allows a sales note on an unpaid order without delivery", () => {
    expect(code({ ...order, paymentStatus: "pending", delivery: null } as unknown as OrderForSaleDocument)).toBe("ok");
  });
  test("keeps an empty customer name as public and refuses one over 200 characters", () => {
    expect(parseCustomerName("  Carla Ríos ")).toEqual({ success: true, data: "Carla Ríos" });
    expect(parseCustomerName("   ")).toEqual({ success: true, data: null });
    expect(parseCustomerName("a".repeat(200))).toMatchObject({ success: true });
    expect(parseCustomerName("a".repeat(201))).toMatchObject({ success: false, error: { code: "INVALID_CUSTOMER" } });
    expect(parseCustomerName(7)).toMatchObject({ success: false, error: { code: "INVALID_CUSTOMER" } });
  });
  test("builds the sales note lines from the boleta lines without base or tax", () => {
    const [line] = salesNoteLinesOf([sampleLine("Traje de Príncipe Azul · Talla M")]);
    expect(line).toEqual({ description: "Traje de Príncipe Azul · Talla M", quantity: 1, unitPrice: { amount: 89, currency: "PEN" }, total: { amount: 89, currency: "PEN" } });
    expect(line).not.toHaveProperty("base");
    expect(line).not.toHaveProperty("tax");
  });
  test("changes the sales note digest when a line or the total changes", () => {
    const lines = salesNoteLinesOf([sampleLine("Traje")]);
    const total = { amount: 89, currency: "PEN" as const };
    const digest = salesNoteDigest(lines, total, sha256Hex);
    expect(salesNoteDigest(lines, total, sha256Hex)).toBe(digest);
    expect(salesNoteDigest(salesNoteLinesOf([sampleLine("Traje azul")]), total, sha256Hex)).not.toBe(digest);
    expect(salesNoteDigest(lines, { amount: 90, currency: "PEN" }, sha256Hex)).not.toBe(digest);
  });
  test("takes the issuer from the fiscal profile, preferring its trade name, or from the company name without one", () => {
    expect(salesNoteIssuerOf(profile, "Kira")).toEqual({ kind: "fiscal", name: "Kira Store", taxId: "20601234567", address: "Av. Larco 123" });
    const noTrade = { ...profile, issuer: { ...profile.issuer, tradeName: null } } as FiscalProfileView;
    expect(salesNoteIssuerOf(noTrade, "Kira")).toMatchObject({ kind: "fiscal", name: "Kira Store SAC" });
    expect(salesNoteIssuerOf(null, "Kira Mayorista")).toEqual({ kind: "company", name: "Kira Mayorista" });
  });
});
