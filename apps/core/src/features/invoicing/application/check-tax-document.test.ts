import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series } from "@core/src/features/invoicing/domain/sale-document";
import { defaultCadence, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { checkTaxDocument, type CheckTaxDocumentDeps } from "@core/src/features/invoicing/application/check-tax-document";
import { checkTaxSubmission, type CheckTaxSubmissionDeps } from "@core/src/features/invoicing/application/check-tax-submission";
import type { LookupOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import { money, provider, registered } from "@core/src/features/invoicing/application/sale-document-test-support";

const sentAt = new Date("2026-12-01T15:00:00Z");
const minute = 60_000;
const saleDocumentId = "00000000-0000-4000-8000-000000000001" as SaleDocumentId;
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const base = { saleDocumentId, companyId: "company-1" as CompanyId, amountsCheck: null, nextCheckAt: null, lastSentAt: sentAt, overdueLoggedAt: null, failureReason: null,
  document: { id: saleDocumentId, orderId: "order-1" as OrderId, kind: "consumer" as const, series: "B001" as Series, number: 124 as DocumentNumber, requestedAt: sentAt, totals, pdfSource: "own" as const } };
const doubted: TaxSubmission = { ...base, status: "unconfirmed", unconfirmedAt: sentAt, failureReason: "no_response", nextCheckAt: sentAt };
const givenUp: TaxSubmission = { ...base, status: "queued" };
const input = { companyId: "company-1" as CompanyId, series: "B001" as Series, number: 124 as DocumentNumber };

/** The command over the real manual check, with the provider scripted. */
function world(submission: TaxSubmission, lookup: LookupOutcome, minutesAfterSend = 11) {
  const state = { submission };
  const calls: string[] = [];
  const now = new Date(sentAt.getTime() + minutesAfterSend * minute);
  const checkDeps: CheckTaxSubmissionDeps = {
    countryOf: () => ({}),
    transaction: async (_companyId, _trigger, work) => work(),
    claimTaxSubmission: async () => { calls.push("claim"); return ok(state.submission); },
    findTaxSubmission: async () => ok(null),
    lockOrderTaxSubmissionLock: async () => ok(null),
    setTaxSubmissionLock: async () => ok(null),
    saveCheckResult: async (change) => { calls.push(`save:${change.submission.status}`); state.submission = change.submission as TaxSubmission; return ok(true); },
    noteVerdict: async () => undefined,
    deferCheck: async () => { calls.push("defer"); return ok(null); },
    releaseClaim: async () => { calls.push("release"); return ok(null); },
    lookupTaxSubmission: async () => { calls.push("lookup"); return lookup; },
    storeTaxSubmissionXml: async (issued) => ok({ ...issued, xmlStoredAt: now }),
    signalAfter: () => new AbortController().signal,
    limits: { claimLeaseMs: 120_000, lookupTimeoutMs: 10_000, xmlFetchTimeoutMs: 5_000, notFoundGraceMs: 10 * minute, lockedDeferMs: minute, overdueAfterMs: 24 * 60 * minute },
    cadence: defaultCadence,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    clock: () => now,
  };
  const deps: CheckTaxDocumentDeps = {
    findCompany: async () => ok({ country: "PE" }),
    findSubmissionByNumber: async () => ok({ kind: "submission", submission: state.submission }),
    checkSubmission: async (target) => {
      calls.push("check");
      return checkTaxSubmission({ trigger: "manual", access: { companyId: target.companyId, country: target.country, userId: "operator" }, saleDocumentId: target.saleDocumentId, orderId: target.orderId, recheckAccepted: target.recheckAccepted }, new AbortController().signal, checkDeps);
    },
  };
  return { deps, calls, state };
}
const unknown: LookupOutcome = { outcome: "unknown", stage: "deadline", providerStatusCode: null };

test("a stopped send is refused before the check runs", async () => {
  const { deps, calls } = world(givenUp, unknown);
  expect(await checkTaxDocument(input, deps)).toMatchObject({ success: false, error: { code: "SEND_STOPPED", saleDocumentId } });
  expect(calls).toEqual([]);
});

test("a check that leaves the document as it was says nothing changed, also when Factpro does not have it within the grace period", async () => {
  for (const [lookup, minutes] of [[unknown, 11], [{ outcome: "not_found" }, 9]] as const) {
    const { deps, state } = world(doubted, lookup, minutes);
    expect(await checkTaxDocument(input, deps)).toMatchObject({ success: true, data: { outcome: "unchanged", series: "B001", number: 124 } });
    expect(state.submission.status).toBe("unconfirmed");
  }
});

test("a document Factpro does not have is announced as sent again with the same number", async () => {
  const { deps, state } = world(doubted, { outcome: "not_found" });
  expect(await checkTaxDocument(input, deps)).toMatchObject({ success: true, data: { outcome: "requeued", number: 124 } });
  expect(state.submission).toMatchObject({ status: "queued", document: { number: 124 } });
});

test("a check that finds the document answers issued or rejected with the reason", async () => {
  const found = (taxAuthority: Extract<LookupOutcome, { outcome: "found" }>["taxAuthority"]): LookupOutcome => ({ outcome: "found", provider, taxAuthority });
  expect(await checkTaxDocument(input, world(doubted, found({ kind: "answer", answer: registered })).deps)).toMatchObject({ success: true, data: { outcome: "issued" } });
  expect(await checkTaxDocument(input, world(doubted, found({ kind: "rejected", description: "RECHAZADO" })).deps)).toMatchObject({ success: true, data: { outcome: "rejected", reason: "tax_authority_rejected" } });
});

test("only a document in doubt or with stopped checks is checked, and a missing one is not found", async () => {
  const rejected: TaxSubmission = { ...base, status: "rejected", rejectedAt: sentAt, issuedAt: null, reason: "provider_rejected", providerMessage: null, provider: null };
  const { deps, calls } = world(rejected, unknown);
  expect(await checkTaxDocument(input, deps)).toMatchObject({ success: false, error: { code: "NOT_CHECKABLE" } });
  expect(calls).toEqual([]);
  expect(await checkTaxDocument(input, { ...deps, findSubmissionByNumber: async () => ok(null) })).toMatchObject({ success: false, error: { code: "DOCUMENT_NOT_FOUND" } });
  expect(await checkTaxDocument(input, { ...deps, findCompany: async () => ok(null) })).toMatchObject({ success: false, error: { code: "DOCUMENT_NOT_FOUND" } });
  expect(await checkTaxDocument(input, { ...deps, findSubmissionByNumber: async () => ok({ kind: "not_checkable", saleDocumentId }) })).toMatchObject({ success: false, error: { code: "NOT_CHECKABLE" } });
});

const accepted: TaxSubmission = { ...base, status: "issued", issuedAt: sentAt, provider, xmlStoredAt: sentAt, taxAuthority: { kind: "accepted", code: "05", description: "ACEPTADO" } };

test("an accepted document is looked up once to learn that it was voided, and a pending answer leaves it accepted", async () => {
  const found = (taxAuthority: Extract<LookupOutcome, { outcome: "found" }>["taxAuthority"]): LookupOutcome => ({ outcome: "found", provider, taxAuthority });
  const voided = world(accepted, found({ kind: "answer", answer: { kind: "voided", code: "11", description: "ANULADO" } }));
  expect(await checkTaxDocument(input, voided.deps)).toMatchObject({ success: true, data: { outcome: "voided" } });
  expect(voided.state.submission).toMatchObject({ status: "issued", taxAuthority: { kind: "voided" }, nextCheckAt: null });

  const pending = world(accepted, found({ kind: "answer", answer: registered }));
  expect(await checkTaxDocument(input, pending.deps)).toMatchObject({ success: true, data: { outcome: "unchanged" } });
  expect(pending.state.submission).toMatchObject({ taxAuthority: { kind: "accepted" }, nextCheckAt: null });
});
