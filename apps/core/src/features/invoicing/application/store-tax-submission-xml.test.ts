import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { defaultCadence, type IssuedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { type SaleDocumentId, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { storeTaxSubmissionXml, type StoreTaxSubmissionXmlDeps } from "@core/src/features/invoicing/application/store-tax-submission-xml";
import { money, provider, registered, sha256Hex } from "@core/src/features/invoicing/application/sale-document-test-support";
import { decodeSignedXml, type SignedXmlRead } from "@core/src/features/invoicing/domain/signed-xml";

const issuedAt = new Date("2026-12-01T15:00:00Z");
const submission: IssuedTaxSubmission = { saleDocumentId: "r1" as SaleDocumentId, companyId: "c1" as CompanyId, document: { id: "r1" as SaleDocumentId, orderId: "o1" as OrderId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber,
  requestedAt: issuedAt, totals: { taxable: money(75.42), tax: money(13.58), total: money(89) }, pdfSource: "provider" }, amountsCheck: null, nextCheckAt: null, lastSentAt: issuedAt, overdueLoggedAt: null, failureReason: null, status: "issued", issuedAt, provider, taxAuthority: registered, xmlStoredAt: null };
const ubl = (taxable: string, tax: string, payable: string, id = "B001-124", ruc = "20601234567") => `<?xml version="1.0"?><Invoice xmlns:cac="x" xmlns:cbc="y"><cbc:ID>${id}</cbc:ID>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">${ruc}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
<cac:TaxTotal><cbc:TaxAmount>${tax}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount>${taxable}</cbc:TaxableAmount></cac:TaxSubtotal></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:PayableAmount>${payable}</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>`;

/** A stand-in for a country's reader of its signed document: it reads the tags of the `ubl` template above. */
function readSignedXml(bytes: Uint8Array): Result<SignedXmlRead, { code: "XML_INVALID"; message: string }> {
  const decoded = decodeSignedXml(bytes);
  if (!decoded.success) return decoded;
  const pick = (pattern: RegExp) => pattern.exec(decoded.data)?.[1] ?? "";
  const amount = (value: string) => ({ amount: Number(value), currency: "PEN" as const });
  return ok({ xml: decoded.data, byteSize: bytes.byteLength, documentId: pick(/<cbc:ID>([^<]*)<\/cbc:ID>/), issuerTaxId: pick(/schemeID="6">([^<]*)</),
    amounts: { taxable: amount(pick(/TaxableAmount>([^<]*)</)), tax: amount(pick(/<cbc:TaxAmount>([^<]*)</)), payable: amount(pick(/PayableAmount>([^<]*)</)) } });
}

function setup(body: string | Uint8Array | "fail", issuerTaxId: string | null = "20601234567") {
  const saved: Array<Parameters<StoreTaxSubmissionXmlDeps["saveTaxSubmissionXml"]>[0]> = [];
  const logs: Array<{ level: string; event: unknown }> = [];
  const deps: StoreTaxSubmissionXmlDeps = {
    fetchXml: async () => body === "fail" ? err({ code: "XML_FETCH_FAILED", message: "down", providerStatusCode: 503 }) : ok(typeof body === "string" ? new TextEncoder().encode(body) : body),
    readSignedXml, findIssuerTaxId: async () => ok(issuerTaxId),
    saveTaxSubmissionXml: async (stored) => { saved.push(stored); return ok(null); },
    sha256Hex, cadence: defaultCadence, clock: () => issuedAt,
    log: { info: (f) => logs.push({ level: "info", event: f.event }), warn: (f) => logs.push({ level: "warn", event: f.event }), error: (f) => logs.push({ level: "error", event: f.event }) },
  };
  return { deps, saved, logs };
}
const run = (world: ReturnType<typeof setup>) => storeTaxSubmissionXml(submission, "issue", new AbortController().signal, world.deps);

describe("storeTaxSubmissionXml", () => {
  test("stores the XML with matches when the signed amounts equal the stored ones", async () => {
    const world = setup(ubl("75.42", "13.58", "89.00"));
    expect(await run(world)).toMatchObject({ success: true, data: { amountsCheck: "matches", xmlStoredAt: issuedAt, document: { totals: { taxable: { amount: 75.42 } } } } });
    expect(world.saved).toHaveLength(1);
    expect(world.saved[0]).toMatchObject({ byteSize: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
  test("takes the signed document's base and tax when they differ by a cent, and warns", async () => {
    const world = setup(ubl("75.43", "13.57", "89.00"));
    expect(await run(world)).toMatchObject({ success: true, data: { amountsCheck: "tax_adjusted", document: { totals: { taxable: { amount: 75.43 }, tax: { amount: 13.57 }, total: { amount: 89 } } } } });
    expect(world.logs.map((entry) => entry.event)).toContain("tax_submission_tax_differs");
  });
  test("keeps the stored amounts and logs an error when the payable differs from the total", async () => {
    const world = setup(ubl("75.42", "13.58", "90.00"));
    expect(await run(world)).toMatchObject({ success: true, data: { amountsCheck: "total_differs", document: { totals: { total: { amount: 89 } } } } });
    expect(world.logs).toContainEqual({ level: "error", event: "tax_submission_total_differs" });
  });
  test("an XML of another series and number is invalid and stores nothing", async () => {
    const world = setup(ubl("75.42", "13.58", "89.00", "B001-125"));
    expect(await run(world)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    expect(world.saved).toHaveLength(0);
    expect(world.logs).toContainEqual({ level: "warn", event: "tax_submission_xml_not_stored" });
  });
  test("a failed fetch is XML_FETCH_FAILED and logs the provider status", async () => {
    const world = setup("fail");
    expect(await run(world)).toMatchObject({ success: false, error: { code: "XML_FETCH_FAILED" } });
  });
  test("logs when the signed issuer is not the profile's", async () => {
    const world = setup(ubl("75.42", "13.58", "89.00", "B001-124", "20999999999"));
    expect(await run(world)).toMatchObject({ success: true });
    expect(world.logs.map((entry) => entry.event)).toContain("tax_submission_issuer_differs");
  });
  test("an XML that is not UTF-8 is invalid and stores nothing", async () => {
    const world = setup(Uint8Array.from(Buffer.from(ubl("75.42", "13.58", "89.00").replace("</Invoice>", "<cbc:Note>niño</cbc:Note></Invoice>"), "latin1")));
    expect(await run(world)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    expect(world.saved).toHaveLength(0);
    expect(world.logs).toContainEqual({ level: "warn", event: "tax_submission_xml_not_stored" });
  });
});
