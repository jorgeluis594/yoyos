import { describe, expect, test } from "vitest";
import { toReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import type { ReceiptCardRow } from "@core/src/features/invoicing/application/read-order-receipt";
import type { ReceiptId, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const row = (overrides: Partial<ReceiptCardRow> = {}): ReceiptCardRow => ({ id: "r1" as ReceiptId, receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, status: "issued",
  requestedAt: new Date("2026-12-01T15:00:00Z"), issuedAt: new Date("2026-12-01T15:00:05Z"), totals: { taxable: money(75.42), tax: money(13.58), total: money(89) },
  taxAuthority: { kind: "pending", code: "01", description: "REGISTRADO" }, nextCheckAt: new Date(), rejection: null, buyer: { kind: "anonymous" }, ...overrides });

describe("receipt card projection", () => {
  test("the receipt card projection carries no links, hash, QR, stored payload or amounts check", () => {
    const json = JSON.stringify(toReceiptCardJson({ kind: "receipt", receipt: { ...row(), provider: { hash: "SECRET-HASH", qr: "SECRET-QR", files: { pdf: "https://f/p" } }, document: { lines: [] }, amountsCheck: "matches" } as ReceiptCardRow, overdue: false }));
    for (const hidden of ["SECRET-HASH", "SECRET-QR", "https://f", "\"document\"", "amountsCheck", "\"provider\"", "\"files\""]) expect(json).not.toContain(hidden);
    expect(JSON.parse(json)).toMatchObject({ kind: "receipt", receipt: { series: "B001", number: 124, taxAuthority: { kind: "pending" }, overdue: false } });
    expect(JSON.parse(json)).not.toHaveProperty("canIssueAgain");
  });
  test("a queued document carries its status and overdue flag", () => {
    expect(toReceiptCardJson({ kind: "receipt", receipt: row({ status: "queued", issuedAt: null, taxAuthority: null }), overdue: true }))
      .toMatchObject({ kind: "receipt", receipt: { status: "queued", issuedAt: null, taxAuthority: null, overdue: true } });
  });
  test("a rejection says whether the document had been issued", () => {
    const issuedBefore = row({ status: "rejected", issuedAt: new Date("2026-12-01T15:00:05Z"), taxAuthority: null, rejection: { reason: "tax_authority_rejected", providerMessage: "RUC", afterIssue: true } });
    expect(toReceiptCardJson({ kind: "receipt", receipt: issuedBefore, overdue: false })).toMatchObject({ receipt: { issuedAt: "2026-12-01T15:00:05.000Z", rejection: { afterIssue: true } } });
  });
  test("a tax authority line with no next check is stopped", () => {
    expect(toReceiptCardJson({ kind: "receipt", receipt: row({ nextCheckAt: null }), overdue: false })).toMatchObject({ receipt: { taxAuthority: { kind: "stopped" } } });
  });
  test("a cancelled order is a blocking reason of the empty card", () => {
    expect(toReceiptCardJson({ kind: "none", blocking: "cancelled" })).toEqual({ kind: "none", blocking: "cancelled" });
  });
});
