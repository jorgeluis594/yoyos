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
    const json = JSON.stringify(toReceiptCardJson({ kind: "attempt", receipt: { ...row(), provider: { hash: "SECRET-HASH", qr: "SECRET-QR", files: { pdf: "https://f/p" } }, document: { lines: [] }, amountsCheck: "matches" } as ReceiptCardRow, blocking: null }));
    for (const hidden of ["SECRET-HASH", "SECRET-QR", "https://f", "\"document\"", "amountsCheck", "\"provider\"", "\"files\""]) expect(json).not.toContain(hidden);
    expect(JSON.parse(json)).toMatchObject({ kind: "attempt", receipt: { series: "B001", number: 124, taxAuthority: { kind: "pending" } }, canIssueAgain: false });
  });
  test("carries the full buyer, so Emitir de nuevo reopens the dialog with the previous data", () => {
    const buyer = { kind: "business" as const, taxId: "20100070970" as never, legalName: "Cliente SAC", address: "Av. Perú 10" };
    expect(toReceiptCardJson({ kind: "attempt", receipt: row({ buyer, status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason: "provider_rejected", providerMessage: null } }), blocking: null }))
      .toMatchObject({ canIssueAgain: true, receipt: { buyer, rejection: { providerMessage: null } } });
  });
  test("an unconfirmed receipt whose checks ended says so, and a the tax authority line with no next check is stopped", () => {
    expect(toReceiptCardJson({ kind: "attempt", receipt: row({ status: "unconfirmed", issuedAt: null, taxAuthority: null, nextCheckAt: null }), blocking: null })).toMatchObject({ receipt: { checksStopped: true } });
    expect(toReceiptCardJson({ kind: "attempt", receipt: row({ nextCheckAt: null }), blocking: null })).toMatchObject({ receipt: { taxAuthority: { kind: "stopped" } } });
  });
});
