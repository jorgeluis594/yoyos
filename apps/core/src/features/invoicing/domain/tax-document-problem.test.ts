import { expect, test } from "vitest";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series } from "@core/src/features/invoicing/domain/sale-document";
import { applySendOutcome, issue, reject, startSending, startTaxSubmission, type IssuedTaxSubmission, type QueuedTaxSubmission, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { problemCauseOf, problemOf } from "@core/src/features/invoicing/domain/tax-document-problem";

const t0 = new Date("2026-12-01T15:00:00Z");
const later = new Date("2026-12-01T17:00:00Z");
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const queued = startTaxSubmission({ companyId: "c1" as never, document: { id: "d1" as SaleDocumentId, orderId: "o1" as OrderId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber,
  totals: { taxable: money(75.42), tax: money(13.58), total: money(89) } } }, t0).submission as QueuedTaxSubmission;
const provider = { filename: "f", hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } };
const pending = { kind: "pending" as const, code: null, description: "" };
const accepted = { kind: "accepted" as const, code: null, description: "" };

function issued(taxAuthority: IssuedTaxSubmission["taxAuthority"], overrides: Partial<IssuedTaxSubmission> = {}): IssuedTaxSubmission {
  const result = issue(queued, { provider, taxAuthority }, t0);
  if (!result.success) throw new Error(result.error.message);
  return { ...result.data.submission as IssuedTaxSubmission, ...overrides };
}
function rejected(from: TaxSubmission, reason: "provider_rejected" | "tax_authority_rejected", at = t0): TaxSubmission {
  const result = reject(from, { reason, providerMessage: "texto del proveedor" }, at);
  if (!result.success) throw new Error(result.error.message);
  return result.data.submission;
}
function sending() {
  const started = startSending(queued, t0);
  if (!started.success) throw new Error(started.error.message);
  return started.data;
}

test("a submission is a problem only in the four stored states the product names", () => {
  expect(problemOf({ ...sending(), failureReason: "no_response" })).toEqual({ kind: "unconfirmed", reason: "no_response", startedAt: t0 });
  expect(problemOf(rejected(queued, "provider_rejected"))).toEqual({ kind: "rejected", reason: "provider_rejected", startedAt: t0 });
  expect(problemOf({ ...rejected(queued, "provider_rejected"), reason: "not_registered" } as TaxSubmission)).toMatchObject({ reason: "provider_rejected" });
  expect(problemOf(issued(pending, { nextCheckAt: null }))).toMatchObject({ kind: "checks_stopped", startedAt: null });
  expect(problemOf({ ...queued, nextCheckAt: null, failureReason: "access_refused" })).toEqual({ kind: "send_stopped", reason: "access_refused", startedAt: null });
  expect(problemOf({ ...queued, nextCheckAt: null })).toMatchObject({ kind: "send_stopped", reason: "not_recorded" });
  expect(problemOf(queued)).toBeNull();
  expect(problemOf({ ...queued, failureReason: "no_connection" })).toBeNull();
  expect(problemOf(issued(pending))).toBeNull();
  expect(problemOf(issued(accepted, { nextCheckAt: null, xmlStoredAt: t0 }))).toBeNull();
});

test("an unconfirmed submission whose send is still running is not a problem", () => {
  expect(problemOf(sending())).toBeNull();
  const verdict = applySendOutcome(sending(), { outcome: "issued", provider, taxAuthority: accepted }, null, t0);
  expect(verdict.success && problemOf(verdict.data.submission)).toBeNull();
});

test("a rejection after the document was issued says so", () => {
  const submission = rejected(issued(pending), "tax_authority_rejected", later);
  expect(problemOf(submission)).toEqual({ kind: "rejected", reason: "tax_authority_rejected_after_issue", startedAt: later });
  expect(problemOf(rejected(queued, "tax_authority_rejected"))).toMatchObject({ reason: "tax_authority_rejected" });
});

test("stopped checks name the missing confirmation, the missing XML or both", () => {
  expect(problemOf(issued(pending, { nextCheckAt: null, xmlStoredAt: t0 }))).toMatchObject({ reason: "tax_authority_silent" });
  expect(problemOf(issued(accepted, { nextCheckAt: null }))).toMatchObject({ reason: "xml_missing" });
  expect(problemOf(issued(pending, { nextCheckAt: null }))).toMatchObject({ reason: "tax_authority_silent_and_xml_missing" });
});

test("a stored problem and reason are read only when they belong together", () => {
  expect(problemCauseOf("rejected", "duplicate_number")).toEqual({ kind: "rejected", reason: "duplicate_number" });
  expect(problemCauseOf("rejected", "no_response")).toBeNull();
  expect(problemCauseOf("unknown", "no_response")).toBeNull();
});
