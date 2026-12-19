import { describe, expect, test } from "vitest";
import { toSaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import type { SaleDocumentCardRow } from "@core/src/features/invoicing/application/read-order-sale-documents";
import type { SaleDocumentId, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const row = (overrides: Partial<SaleDocumentCardRow> = {}): SaleDocumentCardRow => ({ id: "r1" as SaleDocumentId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber, status: "issued",
  requestedAt: new Date("2026-12-01T15:00:00Z"), issuedAt: new Date("2026-12-01T15:00:05Z"), totals: { taxable: money(75.42), tax: money(13.58), total: money(89) },
  taxAuthority: { kind: "pending", code: "01", description: "REGISTRADO" }, nextCheckAt: new Date(), rejection: null, buyer: { kind: "anonymous" }, ...overrides });

describe("tax document card projection", () => {
  test("the tax document card projection carries no links, hash, QR, stored payload or amounts check", () => {
    const json = JSON.stringify(toSaleDocumentCardJson({ kind: "tax_document", taxDocument: { ...row(), provider: { hash: "SECRET-HASH", qr: "SECRET-QR", files: { pdf: "https://f/p" } }, document: { lines: [] }, amountsCheck: "matches" } as SaleDocumentCardRow, overdue: false }));
    for (const hidden of ["SECRET-HASH", "SECRET-QR", "https://f", "\"document\"", "amountsCheck", "\"provider\"", "\"files\""]) expect(json).not.toContain(hidden);
    expect(JSON.parse(json)).toMatchObject({ kind: "tax_document", taxDocument: { series: "B001", number: 124, taxAuthority: { kind: "pending" }, overdue: false } });
    expect(JSON.parse(json)).not.toHaveProperty("canIssueAgain");
  });
  test("a queued document carries its status and overdue flag", () => {
    expect(toSaleDocumentCardJson({ kind: "tax_document", taxDocument: row({ status: "queued", issuedAt: null, taxAuthority: null }), overdue: true }))
      .toMatchObject({ kind: "tax_document", taxDocument: { status: "queued", issuedAt: null, taxAuthority: null, overdue: true } });
  });
  test("a rejection says whether the document had been issued", () => {
    const issuedBefore = row({ status: "rejected", issuedAt: new Date("2026-12-01T15:00:05Z"), taxAuthority: null, rejection: { reason: "tax_authority_rejected", providerMessage: "RUC", afterIssue: true } });
    expect(toSaleDocumentCardJson({ kind: "tax_document", taxDocument: issuedBefore, overdue: false })).toMatchObject({ taxDocument: { issuedAt: "2026-12-01T15:00:05.000Z", rejection: { afterIssue: true } } });
  });
  test("a tax authority line with no next check is stopped", () => {
    expect(toSaleDocumentCardJson({ kind: "tax_document", taxDocument: row({ nextCheckAt: null }), overdue: false })).toMatchObject({ taxDocument: { taxAuthority: { kind: "stopped" } } });
  });
  test("a cancelled order is a blocking reason of the empty card", () => {
    expect(toSaleDocumentCardJson({ kind: "none", blocking: "cancelled" })).toEqual({ kind: "none", blocking: "cancelled" });
  });
});
