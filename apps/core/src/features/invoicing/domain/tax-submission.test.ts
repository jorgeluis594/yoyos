import { describe, expect, test } from "vitest";
import { applyTaxAuthorityAnswer, changesLock, defaultCadence, isLive, isOverdue, issue, lockFor, nextCheckAt, recordXmlStored, reject, requeue, startTaxSubmission, startSending, applySendOutcome, noteOverdue, type IssuedTaxSubmission, type QueuedTaxSubmission, type ProviderRecord, type TaxSubmission, type TaxAuthorityAnswer, type UnconfirmedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { documentIdOf, type SaleDocumentId, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";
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
const queued = (): QueuedTaxSubmission => {
  const started = startTaxSubmission({ companyId: "c" as CompanyId, document: { id: "r1" as SaleDocumentId, orderId: "o" as OrderId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber, totals } }, t0);
  return started.submission as QueuedTaxSubmission;
};
const ok = <T>(result: { success: boolean; data?: T }): T => { if (!result.success) throw new Error("expected success"); return result.data as T; };
const issued = (): IssuedTaxSubmission => ok(issue(queued(), { provider, taxAuthority: pendingAnswer }, at(5000))).submission as IssuedTaxSubmission;
// A document the migration converted from a legacy `pending` one (or one a send left without verdict): the checks look it up.
const unconfirmed = (): UnconfirmedTaxSubmission => ({ ...queued(), status: "unconfirmed", unconfirmedAt: at(30_000), lastSentAt: at(30_000) });

describe("submission state machine", () => {
  test("starts a new submission queued, due at once, without a send, printing its own PDF", () => {
    const started = startTaxSubmission({ companyId: queued().companyId, document: queued().document }, t0);
    expect(started.submission).toMatchObject({ status: "queued", document: { requestedAt: t0, pdfSource: "own" }, nextCheckAt: t0, lastSentAt: null, overdueLoggedAt: null });
    expect(started.lock).toEqual({ status: "in_doubt" });
  });
  test("a queued submission becomes issued or rejected with the matching order lock", () => {
    expect(ok(issue(queued(), { provider, taxAuthority: pendingAnswer }, at(5000)))).toMatchObject({ submission: { status: "issued", issuedAt: at(5000), xmlStoredAt: null }, lock: { status: "issued" } });
    expect(ok(reject(queued(), { reason: "duplicate_number", providerMessage: null }, at(5000)))).toMatchObject({ submission: { status: "rejected", providerMessage: null, provider: null, issuedAt: null }, lock: null });
  });
  test("an unconfirmed submission becomes issued when the lookup finds it", () => {
    expect(ok(issue(unconfirmed(), { provider, taxAuthority: pendingAnswer }, at(10 * minute)))).toMatchObject({ submission: { status: "issued" }, lock: { status: "issued" } });
  });
  test("a rejection after issue keeps its issued time", () => {
    const next = ok(reject(issued(), { reason: "tax_authority_rejected", providerMessage: "RUC no existe" }, at(20 * minute)));
    expect(next).toMatchObject({ submission: { status: "rejected", reason: "tax_authority_rejected", provider, issuedAt: at(5000) }, lock: null });
    expect(changesLock(issued(), next.submission)).toBe(true);
  });
  test("an unconfirmed submission found with a rejected state becomes rejected as tax_authority_rejected without issuedAt", () => {
    const next = ok(reject(unconfirmed(), { reason: "tax_authority_rejected", providerMessage: "Rechazado", provider }, at(10 * minute)));
    expect(next.submission).toMatchObject({ status: "rejected", reason: "tax_authority_rejected" });
    expect(next.submission).toMatchObject({ issuedAt: null });
    expect(next.lock).toBeNull();
  });
  test("a submission voided in the provider stays issued and stops its tax authority checks", () => {
    const voided: TaxAuthorityAnswer = { kind: "voided", code: "11", description: "ANULADO" };
    const next = ok(applyTaxAuthorityAnswer(recordXmlStoredOk(issued()), voided, at(2 * hour))).submission as IssuedTaxSubmission;
    expect(next).toMatchObject({ status: "issued", taxAuthority: voided, nextCheckAt: null });
    expect(lockFor(next)).toEqual({ status: "issued" });
  });
  test("the tax authority rejects only an issued submission whose tax authority answer is pending", () => {
    for (const taxAuthority of [accepted, { kind: "voided", code: "11", description: "ANULADO" } as TaxAuthorityAnswer]) {
      const settled = ok(applyTaxAuthorityAnswer(issued(), taxAuthority, at(20 * minute))).submission;
      expect(reject(settled, { reason: "tax_authority_rejected", providerMessage: "x" }, at(30 * minute))).toMatchObject({ success: false });
    }
  });
  test("a rejected submission accepts no transition", () => {
    const rejected = ok(reject(queued(), { reason: "provider_rejected", providerMessage: "x" }, at(1000))).submission;
    expect(isLive(rejected)).toBe(false);
    for (const result of [issue(rejected, { provider, taxAuthority: pendingAnswer }, t0), reject(rejected, { reason: "provider_rejected", providerMessage: null }, t0), applyTaxAuthorityAnswer(rejected, accepted, t0), recordXmlStored(rejected, { totals, amountsCheck: "matches" }, t0)]) {
      expect(result.success).toBe(false);
    }
  });
  test("only transitions that change the order lock need the order row", () => {
    const taxAuthorityChange = ok(applyTaxAuthorityAnswer(issued(), accepted, at(10 * minute))).submission;
    expect(changesLock(issued(), taxAuthorityChange)).toBe(false);
    expect(changesLock(queued(), unconfirmed())).toBe(false);
    expect(changesLock(unconfirmed(), issued())).toBe(true);
    expect(changesLock(queued(), ok(reject(queued(), { reason: "provider_rejected", providerMessage: null }, t0)).submission)).toBe(true);
  });
  test("queued and unconfirmed submissions are scheduled every 5 minutes the first day and hourly after, without end", () => {
    for (const rec of [queued(), unconfirmed()]) {
      expect(nextCheckAt(rec, at(30_000))).toEqual(at(30_000 + 5 * minute));
      expect(nextCheckAt(rec, at(23 * hour + 55 * minute))).toEqual(at(24 * hour));
      expect(nextCheckAt(rec, at(24 * hour))).toEqual(at(25 * hour));
      expect(nextCheckAt(rec, at(30 * 24 * hour))).toEqual(at(30 * 24 * hour + hour));
    }
  });
  test("a submission is overdue only while queued or unconfirmed and past the threshold", () => {
    const day = 24 * hour;
    expect(isOverdue(queued(), at(day - 1), day)).toBe(false);
    expect(isOverdue(queued(), at(day), day)).toBe(true);
    expect(isOverdue(unconfirmed(), at(day), day)).toBe(true);
    expect(isOverdue(issued(), at(day), day)).toBe(false);
    expect(isOverdue(ok(reject(queued(), { reason: "provider_rejected", providerMessage: null }, at(1000))).submission, at(day), day)).toBe(false);
    expect(isOverdue({ ...queued(), nextCheckAt: null }, at(1000), day)).toBe(true);
  });
  test("schedules the first tax authority check 10 minutes after the issue, then hourly for 3 days", () => {
    const rec = recordXmlStoredOk(issued());
    expect(rec.nextCheckAt).toEqual(at(5000 + 10 * minute));
    expect(nextCheckAt(rec, at(5000 + 10 * minute))).toEqual(at(5000 + 70 * minute));
    expect(nextCheckAt(rec, at(5000 + 71 * hour))).toEqual(at(5000 + 72 * hour));
    expect(nextCheckAt(rec, at(5000 + 72 * hour))).toBeNull();
  });
  test("schedules XML retries every 5 minutes for an hour, then hourly until 3 days", () => {
    const rec = ok(applyTaxAuthorityAnswer(issued(), accepted, at(10 * minute))).submission as IssuedTaxSubmission;
    const issuedAt = rec.issuedAt;
    expect(issued().nextCheckAt).toEqual(at(5000 + 5 * minute));
    expect(nextCheckAt(rec, at(30 * minute, issuedAt))).toEqual(at(35 * minute, issuedAt));
    expect(nextCheckAt(rec, at(hour, issuedAt))).toEqual(at(2 * hour, issuedAt));
    expect(nextCheckAt(rec, at(72 * hour, issuedAt))).toBeNull();
  });
  test("storing the XML records the reconciled amounts and ends the checks once the tax authority is final", () => {
    const stored = ok(recordXmlStored(ok(applyTaxAuthorityAnswer(issued(), accepted, at(10 * minute))).submission, { totals: { ...totals, tax: money(13.59), taxable: money(75.41) }, amountsCheck: "tax_adjusted" }, at(11 * minute)));
    expect(stored.submission).toMatchObject({ xmlStoredAt: at(11 * minute), amountsCheck: "tax_adjusted", nextCheckAt: null });
    expect(stored.totals).toMatchObject({ tax: money(13.59), taxable: money(75.41) });
  });
  describe("sending", () => {
    const sent = at(minute);
    const sending = () => ok(startSending(queued(), sent)) as UnconfirmedTaxSubmission;
    const cadence = defaultCadence;
    test("starting a send makes the queued submission unconfirmed with its send time", () => {
      expect(sending()).toMatchObject({ status: "unconfirmed", lastSentAt: sent, unconfirmedAt: sent });
      expect(startSending(unconfirmed(), sent).success).toBe(false);
    });
    test("a send success moves a queued submission to issued with the provider record", () => {
      expect(ok(applySendOutcome(sending(), { outcome: "issued", provider, taxAuthority: pendingAnswer }, null, at(2 * minute), cadence)))
        .toMatchObject({ submission: { status: "issued", provider, lastSentAt: sent }, lock: { status: "issued" } });
    });
    test("number already used on the first send rejects the submission as duplicate_number", () => {
      expect(ok(applySendOutcome(sending(), { outcome: "rejected", reason: "duplicate_number", providerMessage: "ya existe", provider: null }, null, at(2 * minute), cadence)))
        .toMatchObject({ submission: { status: "rejected", reason: "duplicate_number" }, lock: null });
    });
    test("number already used on a resend leaves the submission unconfirmed", () => {
      expect(ok(applySendOutcome(sending(), { outcome: "rejected", reason: "duplicate_number", providerMessage: "ya existe", provider: null }, t0, at(2 * minute), cadence)))
        .toMatchObject({ submission: { status: "unconfirmed", nextCheckAt: at(7 * minute) }, lock: { status: "in_doubt" } });
    });
    test("a provider rejection rejects the submission on any send", () => {
      expect(ok(applySendOutcome(sending(), { outcome: "rejected", reason: "provider_rejected", providerMessage: "RUC inválido", provider: null }, t0, at(2 * minute), cadence)))
        .toMatchObject({ submission: { status: "rejected", reason: "provider_rejected" } });
    });
    test("a send the provider certainly did not receive keeps the submission queued and restores the previous send time", () => {
      for (const outcome of ["not_reached", "token_refused"] as const) {
        expect(ok(applySendOutcome(sending(), { outcome }, null, at(2 * minute), cadence))).toMatchObject({ submission: { status: "queued", lastSentAt: null, nextCheckAt: at(7 * minute) }, lock: { status: "in_doubt" } });
        expect(ok(applySendOutcome(sending(), { outcome }, t0, at(2 * minute), cadence))).toMatchObject({ submission: { status: "queued", lastSentAt: t0 } });
      }
    });
    test("a send without verdict makes the submission unconfirmed", () => {
      expect(ok(applySendOutcome(sending(), { outcome: "unknown" }, null, at(2 * minute), cadence))).toMatchObject({ submission: { status: "unconfirmed", lastSentAt: sent, nextCheckAt: at(7 * minute) } });
    });
    test("requeues an unconfirmed submission only after the grace since its last send", () => {
      const grace = 10 * minute;
      expect(requeue(sending(), at(minute + 9 * minute), grace).success).toBe(false);
      expect(ok(requeue(sending(), at(minute + 10 * minute), grace))).toMatchObject({ submission: { status: "queued", lastSentAt: sent, nextCheckAt: at(11 * minute) }, lock: { status: "in_doubt" } });
      expect(requeue(queued(), at(hour), grace).success).toBe(false);
      expect(requeue(issued(), at(hour), grace).success).toBe(false);
    });
    test("notes the overdue log once, after 24 hours, only for queued or unconfirmed submissions", () => {
      const day = 24 * hour;
      expect(noteOverdue(queued(), at(day - 1), day).noted).toBe(false);
      const first = noteOverdue(queued(), at(day), day);
      expect(first).toMatchObject({ noted: true, submission: { status: "queued", overdueLoggedAt: at(day) } });
      expect(noteOverdue(first.submission, at(day + hour), day).noted).toBe(false);
      expect(noteOverdue(unconfirmed(), at(day), day).noted).toBe(true);
      expect(noteOverdue(issued(), at(2 * day), day).noted).toBe(false);
    });
  });
  test("documentIdOf joins series and number", () => {
    expect(documentIdOf("B001" as Series, 124 as DocumentNumber)).toBe("B001-124");
  });
});

function recordXmlStoredOk(submission: IssuedTaxSubmission): IssuedTaxSubmission {
  return ok(recordXmlStored(submission, { totals, amountsCheck: "matches" }, at(10_000))).submission as IssuedTaxSubmission;
}
