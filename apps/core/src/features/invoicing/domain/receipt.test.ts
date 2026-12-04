import { describe, expect, test } from "vitest";
import {
  applyTaxAuthorityAnswer, changesLock, documentIdOf, isLive, isStuckPending, issue, lockFor, markUnconfirmed, nextCheckAt, recordXmlStored, reject, startReceipt, stopChecks,
  type IssuedReceipt, type PendingReceipt, type ProviderRecord, type Receipt, type ReceiptId, type ReceiptNumber, type Series, type TaxAuthorityAnswer, type UnconfirmedReceipt,
} from "@core/src/features/invoicing/domain/receipt";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const t0 = new Date("2026-11-30T15:00:00Z");
const at = (ms: number, from = t0) => new Date(from.getTime() + ms);
const minute = 60_000;
const hour = 60 * minute;
const provider: ProviderRecord = { filename: "B001-124", hash: "h", qr: "q", amountInWords: null, files: { pdf: "p", xml: "x", cdr: null } };
const pendingAnswer: TaxAuthorityAnswer = { kind: "pending", code: "01", description: "REGISTRADO" };
const accepted: TaxAuthorityAnswer = { kind: "accepted", code: "05", description: "ACEPTADO" };
const pending = (): PendingReceipt => {
  const started = startReceipt({ id: "r1" as ReceiptId, companyId: "c" as CompanyId, orderId: "o" as OrderId, receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, totals }, t0);
  return started.receipt as PendingReceipt;
};
const ok = <T>(result: { success: boolean; data?: T }): T => { if (!result.success) throw new Error("expected success"); return result.data as T; };
const issued = (): IssuedReceipt => ok(issue(pending(), { provider, taxAuthority: pendingAnswer }, at(5000))).receipt as IssuedReceipt;
const unconfirmed = (): UnconfirmedReceipt => ok(markUnconfirmed(pending(), at(30_000))).receipt as UnconfirmedReceipt;

describe("receipt state machine", () => {
  test("a pending receipt becomes issued, rejected or unconfirmed with the matching order lock", () => {
    const started = startReceipt({ ...pending() }, t0);
    expect(started.lock).toEqual({ status: "in_doubt" });
    expect(ok(issue(pending(), { provider, taxAuthority: pendingAnswer }, at(5000)))).toMatchObject({ receipt: { status: "issued", issuedAt: at(5000), xmlStoredAt: null }, lock: { status: "issued" } });
    expect(ok(reject(pending(), { reason: "duplicate_number", providerMessage: null }, at(5000)))).toMatchObject({ receipt: { status: "rejected", providerMessage: null, provider: null }, lock: null });
    expect(ok(markUnconfirmed(pending(), at(25_000)))).toMatchObject({ receipt: { status: "unconfirmed", unconfirmedAt: at(25_000) }, lock: { status: "in_doubt" } });
  });
  test("a pending receipt is due for recovery 60 seconds after it was requested", () => {
    expect(pending().nextCheckAt).toEqual(at(60_000));
    expect(isStuckPending(pending(), at(59_999))).toBe(false);
    expect(isStuckPending(pending(), at(60_000))).toBe(true);
  });
  test("an unconfirmed receipt becomes issued when the lookup finds it", () => {
    expect(ok(issue(unconfirmed(), { provider, taxAuthority: pendingAnswer }, at(10 * minute)))).toMatchObject({ receipt: { status: "issued" }, lock: { status: "issued" } });
  });
  test("an issued receipt becomes rejected when the tax authority rejects it and releases the order", () => {
    const next = ok(reject(issued(), { reason: "tax_authority_rejected", providerMessage: "RUC no existe" }, at(20 * minute)));
    expect(next).toMatchObject({ receipt: { status: "rejected", reason: "tax_authority_rejected", provider }, lock: null });
    expect(changesLock(issued(), next.receipt)).toBe(true);
  });
  test("an unconfirmed receipt found with a rejected state becomes rejected as tax_authority_rejected without issuedAt", () => {
    const next = ok(reject(unconfirmed(), { reason: "tax_authority_rejected", providerMessage: "Rechazado", provider }, at(10 * minute)));
    expect(next.receipt).toMatchObject({ status: "rejected", reason: "tax_authority_rejected" });
    expect(next.receipt).not.toHaveProperty("issuedAt");
    expect(next.lock).toBeNull();
  });
  test("a receipt voided in the provider stays issued and stops its the tax authority checks", () => {
    const voided: TaxAuthorityAnswer = { kind: "voided", code: "11", description: "ANULADO" };
    const next = ok(applyTaxAuthorityAnswer(recordXmlStoredOk(issued()), voided, at(2 * hour))).receipt as IssuedReceipt;
    expect(next).toMatchObject({ status: "issued", taxAuthority: voided, nextCheckAt: null });
    expect(lockFor(next)).toEqual({ status: "issued" });
  });
  test("the tax authority rejects only an issued receipt whose the tax authority answer is pending", () => {
    for (const taxAuthority of [accepted, { kind: "voided", code: "11", description: "ANULADO" } as TaxAuthorityAnswer]) {
      const settled = ok(applyTaxAuthorityAnswer(issued(), taxAuthority, at(20 * minute))).receipt;
      expect(reject(settled, { reason: "tax_authority_rejected", providerMessage: "x" }, at(30 * minute))).toMatchObject({ success: false });
    }
  });
  test("a rejected receipt accepts no transition", () => {
    const rejected = ok(reject(pending(), { reason: "provider_rejected", providerMessage: "x" }, at(1000))).receipt;
    expect(isLive(rejected)).toBe(false);
    for (const result of [issue(rejected, { provider, taxAuthority: pendingAnswer }, t0), reject(rejected, { reason: "provider_rejected", providerMessage: null }, t0), markUnconfirmed(rejected, t0),
      applyTaxAuthorityAnswer(rejected, accepted, t0), recordXmlStored(rejected, { totals, amountsCheck: "matches" }, t0)]) {
      expect(result.success).toBe(false);
    }
  });
  test("only transitions that change the order lock need the order row", () => {
    const taxAuthorityChange = ok(applyTaxAuthorityAnswer(issued(), accepted, at(10 * minute))).receipt;
    expect(changesLock(issued(), taxAuthorityChange)).toBe(false);
    expect(changesLock(pending(), unconfirmed())).toBe(false);
    expect(changesLock(unconfirmed(), issued())).toBe(true);
    expect(changesLock(pending(), ok(reject(pending(), { reason: "provider_rejected", providerMessage: null }, t0)).receipt)).toBe(true);
  });
  test("schedules unconfirmed checks every 5 minutes for an hour, then hourly until 24 hours, then stops", () => {
    const rec = unconfirmed();
    expect(nextCheckAt(rec, at(30_000))).toEqual(at(30_000 + 5 * minute));
    expect(nextCheckAt(rec, at(59 * minute))).toEqual(at(64 * minute));
    expect(nextCheckAt(rec, at(hour))).toEqual(at(2 * hour));
    expect(nextCheckAt(rec, at(23 * hour))).toEqual(at(24 * hour));
    expect(nextCheckAt(rec, at(24 * hour))).toBeNull();
  });
  test("an answer with another number stops the checks at once", () => {
    expect(ok(markUnconfirmed(pending(), at(30_000), { numberMismatch: true })).receipt.nextCheckAt).toBeNull();
  });
  test("schedules the first the tax authority check 10 minutes after the issue, then hourly for 3 days", () => {
    const rec = recordXmlStoredOk(issued());
    expect(rec.nextCheckAt).toEqual(at(5000 + 10 * minute));
    expect(nextCheckAt(rec, at(5000 + 10 * minute))).toEqual(at(5000 + 70 * minute));
    expect(nextCheckAt(rec, at(5000 + 71 * hour))).toEqual(at(5000 + 72 * hour));
    expect(nextCheckAt(rec, at(5000 + 72 * hour))).toBeNull();
  });
  test("schedules XML retries every 5 minutes for an hour, then hourly until 3 days", () => {
    const rec = ok(applyTaxAuthorityAnswer(issued(), accepted, at(10 * minute))).receipt as IssuedReceipt;
    const issuedAt = rec.issuedAt;
    expect(issued().nextCheckAt).toEqual(at(5000 + 5 * minute));
    expect(nextCheckAt(rec, at(30 * minute, issuedAt))).toEqual(at(35 * minute, issuedAt));
    expect(nextCheckAt(rec, at(hour, issuedAt))).toEqual(at(2 * hour, issuedAt));
    expect(nextCheckAt(rec, at(72 * hour, issuedAt))).toBeNull();
  });
  test("storing the XML records the reconciled amounts and ends the checks once the tax authority is final", () => {
    const stored = ok(recordXmlStored(ok(applyTaxAuthorityAnswer(issued(), accepted, at(10 * minute))).receipt, { totals: { ...totals, tax: money(13.59), taxable: money(75.41) }, amountsCheck: "tax_adjusted" }, at(11 * minute))).receipt as Receipt;
    expect(stored).toMatchObject({ xmlStoredAt: at(11 * minute), amountsCheck: "tax_adjusted", nextCheckAt: null, totals: { tax: money(13.59) } });
  });
  test("stopping the checks keeps the state and clears the schedule", () => {
    const stopped = stopChecks(unconfirmed());
    expect(stopped).toMatchObject({ status: "unconfirmed", nextCheckAt: null });
    expect(lockFor(stopped)).toEqual({ status: "in_doubt" });
  });
  test("documentIdOf joins series and number", () => {
    expect(documentIdOf("B001" as Series, 124 as ReceiptNumber)).toBe("B001-124");
  });
});

function recordXmlStoredOk(receipt: IssuedReceipt): IssuedReceipt {
  return ok(recordXmlStored(receipt, { totals, amountsCheck: "matches" }, at(10_000))).receipt as IssuedReceipt;
}
