import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { reject, startTaxSubmission, type IssuedTaxSubmission, type QueuedTaxSubmission, type ProviderRecord } from "@core/src/features/invoicing/domain/tax-submission";
import { type TaxSnapshot, type SaleDocumentId, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";
import { issue } from "@core/src/features/invoicing/domain/tax-submission";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { invoicing } from "@core/src/features/invoicing/composition";
import { asSeller, cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import type { SalesNote } from "@core/src/features/invoicing/domain/sales-note";
import { salesNoteRepository } from "@core/src/features/invoicing/infrastructure/sales-note-repository";
import { saleDocumentRepository } from "@core/src/features/invoicing/infrastructure/sale-document-repository";
import { takeNextNumber } from "@core/src/features/invoicing/infrastructure/document-series-repository";
import { findTaxSubmissionXml, saveTaxSubmissionXml } from "@core/src/features/invoicing/infrastructure/tax-submission-xml-repository";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Repository tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
beforeAll(async () => { await admin.connect(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); });

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const provider: ProviderRecord = { filename: "f", hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } };
const document = (series: Series, number: DocumentNumber): TaxSnapshot => ({ kind: "consumer", series, number, issuedOn: "2026-12-01",
  issuer: { taxId: "20601234567" as never, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as never }, buyer: { kind: "anonymous" }, lines: [], totals, currency: "PEN", payment: "cash" });
const queued = (company: Company, orderId: string, number: number, id: string = randomUUID()): QueuedTaxSubmission =>
  startTaxSubmission({ companyId: company.id as CompanyId, document: { id: id as SaleDocumentId, orderId: orderId as OrderId, kind: "consumer", series: "B001" as Series, number: number as DocumentNumber, totals } }, new Date()).submission as QueuedTaxSubmission;
const insert = (company: Company, submission: QueuedTaxSubmission) => asSeller(company, () => withinTransaction(() => saleDocumentRepository.insertQueuedTaxSubmission(submission, document(submission.document.series, submission.document.number))));
/** The queued submission after the provider answered a success. */
function issuedOf(base: QueuedTaxSubmission): IssuedTaxSubmission {
  const moved = issue(base, { provider, taxAuthority: { kind: "pending", code: "01", description: "R" } }, new Date());
  if (!moved.success || moved.data.submission.status !== "issued") throw new Error("transition");
  return moved.data.submission;
}
/** The submission and its document as one row, whatever table a column lives in. */
const stored = async (id: string) => (await admin.query(`SELECT s.*, d.kind, d.series, d.number, d."requestedAt", d."taxableAmount", d."taxAmount", d."totalAmount", d."pdfSource"
  FROM "TaxSubmission" s JOIN "SaleDocument" d ON d.id = s."saleDocumentId" WHERE s."saleDocumentId" = $1`, [id])).rows[0];

test("a rejected submission still blocks a new one for the same order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const first = queued(company, orderId, 1);
  expect(await insert(company, first)).toMatchObject({ success: true });
  expect(await insert(company, queued(company, orderId, 2))).toMatchObject({ success: false, error: { code: "ORDER_HAS_TAX_DOCUMENT" } });
  const rejected = reject(first, { reason: "provider_rejected", providerMessage: "no" }, new Date());
  if (!rejected.success) throw new Error("transition");
  expect(await asSeller(company, () => saleDocumentRepository.saveTaxSubmissionOutcome({ submission: rejected.data.submission, expected: ["queued"] }))).toEqual({ success: true, data: true });
  expect(await insert(company, queued(company, orderId, 2))).toMatchObject({ success: false, error: { code: "ORDER_HAS_TAX_DOCUMENT" } });
  // A write that expects a status the row no longer has changes nothing.
  expect(await asSeller(company, () => saleDocumentRepository.saveTaxSubmissionOutcome({ submission: rejected.data.submission, expected: ["queued"] }))).toEqual({ success: true, data: false });
});

test("stores a new document queued with its own PDF, no send yet and the frozen issuer", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const submission = queued(company, orderId, 1);
  expect(await insert(company, submission)).toMatchObject({ success: true });
  const row = await stored(submission.saleDocumentId);
  expect([row.status, row.pdfSource, row.lastSentAt, row.overdueLoggedAt, new Date(row.nextCheckAt).getTime()]).toEqual(["queued", "own", null, null, submission.document.requestedAt.getTime()]);
  expect(await asSeller(company, () => saleDocumentRepository.findTaxSubmission(submission.saleDocumentId))).toMatchObject({ success: true, data: { submission: { status: "queued", document: { pdfSource: "own" }, lastSentAt: null },
    document: { issuer: { tradeName: null, address: "Av. Larco 123" } } } });
});

test("finds the id of any submission of the order, whatever its status, and nothing for another order or company", async () => {
  const [mine, other] = [await newCompany(), await newCompany()];
  const orderId = await newOrder(mine);
  expect(await asSeller(mine, () => saleDocumentRepository.findOrderTaxDocumentId(orderId as OrderId))).toEqual({ success: true, data: null });
  const submission = queued(mine, orderId, 1);
  await insert(mine, submission);
  expect(await asSeller(mine, () => saleDocumentRepository.findOrderTaxDocumentId(orderId as OrderId))).toEqual({ success: true, data: submission.saleDocumentId });
  const another = await newOrder(mine);
  expect(await asSeller(mine, () => saleDocumentRepository.findOrderTaxDocumentId(another as OrderId))).toEqual({ success: true, data: null });
  expect(await asSeller(other, () => saleDocumentRepository.findOrderTaxDocumentId(orderId as OrderId))).toEqual({ success: true, data: null });
});

test("legacy orders keep several attempts: only a document Yoyos prints is limited to one per order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const insertDocument = (number: number, pdfSource: string) => admin.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", "kind", series, number, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
    VALUES ($1, $2, $3, 'consumer', 'B001', $4, now(), 75.42, 13.58, 89, 'PEN', '{}', $5)`, [randomUUID(), company.id, orderId, number, pdfSource]);
  await insertDocument(1, "provider");
  await insertDocument(2, "provider");
  await insertDocument(3, "provider");
  await insertDocument(4, "own");
  await expect(insertDocument(5, "own")).rejects.toThrow(/SaleDocument_tax_order_key/);
  expect((await admin.query(`SELECT count(*)::int AS n FROM "SaleDocument" WHERE "orderId" = $1`, [orderId])).rows[0].n).toBe(4);
});

test("issuing stores the document and its queued submission, and neither when the submission cannot be inserted", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const submission = queued(company, orderId, 1);
  // The document insert succeeds and the submission insert throws (an invalid send time): the transaction rolls back both.
  const unreachable = { ...submission, lastSentAt: new Date("invalid") } as QueuedTaxSubmission;
  await expect(insert(company, unreachable)).rejects.toThrow();
  const count = async () => (await admin.query(`SELECT (SELECT count(*)::int FROM "SaleDocument" WHERE "orderId" = $1) AS documents,
    (SELECT count(*)::int FROM "TaxSubmission" s JOIN "SaleDocument" d ON d.id = s."saleDocumentId" WHERE d."orderId" = $1) AS submissions`, [orderId])).rows[0];
  expect(await count()).toEqual({ documents: 0, submissions: 0 });
  expect(await insert(company, submission)).toMatchObject({ success: true });
  expect(await count()).toEqual({ documents: 1, submissions: 1 });
});

test("the same series and number cannot be stored twice and maps to PERSISTENCE_UNAVAILABLE", async () => {
  const company = await newCompany();
  const [a, b] = [await newOrder(company), await newOrder(company)];
  expect(await insert(company, queued(company, a, 7))).toMatchObject({ success: true });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    expect(await insert(company, queued(company, b, 7))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(error.mock.calls.map((call) => (call[0] as { event: string }).event)).toContain("tax_submission_number_taken");
  } finally { error.mockRestore(); }
});

test("a submission id that exists in another company maps to DOCUMENT_ID_CONFLICT", async () => {
  const [mine, other] = [await newCompany(), await newCompany()];
  const id = randomUUID();
  expect(await insert(other, queued(other, await newOrder(other), 1, id))).toMatchObject({ success: true });
  expect(await insert(mine, queued(mine, await newOrder(mine), 1, id))).toMatchObject({ success: false, error: { code: "DOCUMENT_ID_CONFLICT" } });
});

test("two simultaneous issues of the same series get consecutive numbers", async () => {
  const company = await newCompany();
  const take = () => asSeller(company, () => withinTransaction(async () => { const taken = await takeNextNumber("consumer"); await new Promise((resolve) => setTimeout(resolve, 50)); return taken; }));
  const taken = await Promise.all([take(), take()]);
  expect(taken.map((result) => result.success && result.data.number).sort()).toEqual([124, 125]);
});

test("a numbering failure logs sale_document_store_failed with the kind", async () => {
  const company = await newCompany("PE", false);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    const taken = await asSeller(company, () => withinTransaction(() => takeNextNumber("business")));
    expect(taken).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(error.mock.calls.map((call) => call[0])).toContainEqual(expect.objectContaining({ event: "sale_document_store_failed", companyId: company.id, kind: "business", operation: "take_number" }));
  } finally { error.mockRestore(); }
});

test("two simultaneous issues of the same order create one document", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const results = await Promise.all([1, 2].map((number) => insert(company, queued(company, orderId, number))));
  expect(results.filter((result) => result.success)).toHaveLength(1);
  expect(results.find((result) => !result.success)).toMatchObject({ error: { code: "ORDER_HAS_TAX_DOCUMENT" } });
});

test("a profile save waiting on an issue refuses a next number at or below the number just taken", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  let inserted!: () => void;
  const hasInserted = new Promise<void>((resolve) => { inserted = resolve; });
  let release!: () => void;
  const mayCommit = new Promise<void>((resolve) => { release = resolve; });
  const issuing = asSeller(company, () => withinTransaction(async () => {
    const taken = await takeNextNumber("consumer");
    if (!taken.success) return taken;
    const done = await saleDocumentRepository.insertQueuedTaxSubmission(queued(company, orderId, taken.data.number), document(taken.data.series, taken.data.number));
    inserted(); await mayCommit;
    return done;
  }));
  await hasInserted;
  const access = { companyId: company.id, userId: company.sellerId, country: "PE" };
  const saving = asSeller(company, () => invoicing.saveFiscalProfile(access, {
    issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
    series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } } }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  expect(await issuing).toMatchObject({ success: true });
  expect(await saving).toMatchObject({ success: false, error: { code: "INVALID_FISCAL_PROFILE", issues: [{ field: "series.consumer.nextNumber", rule: "not_above_last_used", lastUsed: 124 }] } });
});

test("stores the XML once with xmlStoredAt and keeps the first copy on a repeat", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const base = queued(company, orderId, 124);
  await insert(company, base);
  const issued = issuedOf(base);
  await asSeller(company, () => saleDocumentRepository.saveTaxSubmissionOutcome({ submission: issued, expected: ["queued"] }));
  const withXml = (submission: IssuedTaxSubmission, xmlStoredAt: Date) => ({ ...submission, xmlStoredAt, amountsCheck: "matches" as const, nextCheckAt: null });
  const save = (xml: string, submission: IssuedTaxSubmission) => asSeller(company, () => saveTaxSubmissionXml({ submission, totals: submission.document.totals, xml, sha256: "a".repeat(64), byteSize: xml.length, fetchedAt: new Date() }));
  const at = new Date("2026-12-01T16:00:00Z");
  expect(await save("<first/>", withXml(issued, at))).toEqual({ success: true, data: null });
  expect(await save("<second/>", withXml(issued, new Date("2026-12-02T16:00:00Z")))).toEqual({ success: true, data: null });
  expect(await asSeller(company, () => findTaxSubmissionXml(base.saleDocumentId))).toEqual({ success: true, data: "<first/>" });
  expect(new Date((await stored(base.saleDocumentId)).xmlStoredAt).getTime()).toBe(at.getTime());
  expect((await stored(base.saleDocumentId)).amountsCheck).toBe("matches");
});

test("storing an XML with another IGV split updates the stored base and IGV and marks it tax_adjusted", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const base = queued(company, orderId, 124);
  await insert(company, base);
  const issued = issuedOf(base);
  await asSeller(company, () => saleDocumentRepository.saveTaxSubmissionOutcome({ submission: issued, expected: ["queued"] }));
  const adjusted: IssuedTaxSubmission = { ...issued, xmlStoredAt: new Date(), amountsCheck: "tax_adjusted" };
  await asSeller(company, () => saveTaxSubmissionXml({ submission: adjusted, totals: { taxable: money(75.43), tax: money(13.57), total: money(89) }, xml: "<x/>", sha256: "b".repeat(64), byteSize: 4, fetchedAt: new Date() }));
  const row = await stored(base.saleDocumentId);
  expect([row.amountsCheck, Number(row.taxableAmount), Number(row.taxAmount), Number(row.totalAmount)]).toEqual(["tax_adjusted", 75.43, 13.57, 89]);
});

test("the XML table never lets another company read a copy", async () => {
  const [a, b] = [await newCompany(), await newCompany()];
  const base = queued(a, await newOrder(a), 124);
  await insert(a, base);
  const issued = issuedOf(base);
  await asSeller(a, () => saleDocumentRepository.saveTaxSubmissionOutcome({ submission: issued, expected: ["queued"] }));
  await asSeller(a, () => saveTaxSubmissionXml({ submission: { ...issued, xmlStoredAt: new Date(), amountsCheck: "matches" }, totals: issued.document.totals, xml: "<a/>", sha256: "c".repeat(64), byteSize: 4, fetchedAt: new Date() }));
  expect(await withTenantIsolation(b.id, () => findTaxSubmissionXml(base.saleDocumentId))).toEqual({ success: true, data: null });
  expect(await withTenantIsolation(b.id, () => saleDocumentRepository.findTaxSubmission(base.saleDocumentId))).toEqual({ success: true, data: null });
  void prisma;
});

/** An issued submission in the database and the XML save a store step would make for it, with a schedule computed before the fetch. */
async function issuedWithXmlSave() {
  const company = await newCompany();
  const base = queued(company, await newOrder(company), 124);
  await insert(company, base);
  const issued = issuedOf(base);
  await asSeller(company, () => saleDocumentRepository.saveTaxSubmissionOutcome({ submission: issued, expected: ["queued"] }));
  const nextCheckAt = new Date("2026-12-01T20:00:00Z");
  const save = () => asSeller(company, () => saveTaxSubmissionXml({ submission: { ...issued, xmlStoredAt: new Date(), amountsCheck: "matches", nextCheckAt }, totals: issued.document.totals, xml: "<x/>", sha256: "d".repeat(64), byteSize: 4, fetchedAt: new Date() }));
  return { company, base, nextCheckAt, save };
}

test("an XML stored on an unmoved submission writes its schedule", async () => {
  const { base, nextCheckAt, save } = await issuedWithXmlSave();
  await save();
  expect(new Date((await stored(base.saleDocumentId)).nextCheckAt).getTime()).toBe(nextCheckAt.getTime());
});

test("an XML stored after a concurrent the tax authority rejection keeps the submission rejected with no next check", async () => {
  const { company, base, save } = await issuedWithXmlSave();
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'tax_authority_rejected', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [base.saleDocumentId]);
  expect(await save()).toEqual({ success: true, data: null });
  const row = await stored(base.saleDocumentId);
  expect([row.status, row.nextCheckAt, row.amountsCheck]).toEqual(["rejected", null, "matches"]);
  expect(row.xmlStoredAt).not.toBeNull();
  expect(await asSeller(company, () => findTaxSubmissionXml(base.saleDocumentId))).toEqual({ success: true, data: "<x/>" });
});

test("an XML stored after a concurrent the tax authority acceptance keeps the check's nextCheckAt", async () => {
  const { base, save } = await issuedWithXmlSave();
  const checkNext = new Date("2026-12-05T10:00:00Z");
  await admin.query(`UPDATE "TaxSubmission" SET "taxAuthorityCode" = '05', "taxAuthorityDescription" = 'ACEPTADO', "nextCheckAt" = $2 WHERE "saleDocumentId" = $1`, [base.saleDocumentId, checkNext]);
  await save();
  const row = await stored(base.saleDocumentId);
  expect(new Date(row.nextCheckAt).getTime()).toBe(checkNext.getTime());
  expect(row.xmlStoredAt).not.toBeNull();
});

test("a sales note never blocks the tax document guard, and its two unique indexes map to ORDER_HAS_SALES_NOTE and DOCUMENT_ID_CONFLICT", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const note = (id: string, number: number): SalesNote => ({ id: id as SaleDocumentId, companyId: company.id, orderId: orderId as OrderId, kind: "sales_note", series: "NV01" as Series, number: number as DocumentNumber,
    requestedAt: new Date("2026-12-18T15:00:00Z"), pdfSource: "own", total: money(89),
    snapshot: { series: "NV01" as Series, number: number as DocumentNumber, issuedOn: "2026-12-18", issuer: { kind: "company", name: "Kira" }, customerName: null, lines: [], total: money(89), currency: "PEN" } });
  const insertNote = (value: SalesNote) => asSeller(company, () => withinTransaction(() => salesNoteRepository.insertSalesNote(value)));
  const first = note(randomUUID(), 1);
  expect(await insertNote(first)).toMatchObject({ success: true });
  expect(await asSeller(company, () => saleDocumentRepository.findOrderTaxDocumentId(orderId as OrderId))).toEqual({ success: true, data: null });
  expect(await insertNote(note(randomUUID(), 2))).toMatchObject({ success: false, error: { code: "ORDER_HAS_SALES_NOTE" } });
  expect(await insertNote({ ...first, orderId: await newOrder(company) as OrderId })).toMatchObject({ success: false, error: { code: "DOCUMENT_ID_CONFLICT" } });
  expect(await asSeller(company, () => salesNoteRepository.findOrderDocumentKinds(orderId as OrderId))).toEqual({ success: true, data: { taxDocument: false, salesNote: first.id } });
  // A boleta is accepted on the same order, and the note's row is read without its document by the card query.
  expect(await insert(company, queued(company, orderId, 1))).toMatchObject({ success: true });
  expect(await asSeller(company, () => salesNoteRepository.findOrderDocumentKinds(orderId as OrderId))).toMatchObject({ data: { taxDocument: true, salesNote: first.id } });
  expect(await asSeller(company, () => saleDocumentRepository.findOrderDocumentsCard(orderId as OrderId))).toMatchObject({ success: true, data: { taxDocument: { series: "B001", number: 1, status: "queued" }, salesNote: { id: first.id, series: "NV01", number: 1 } } });
  expect(await asSeller(company, () => salesNoteRepository.findSalesNote(first.id, orderId as OrderId))).toMatchObject({ success: true, data: { snapshot: { series: "NV01", customerName: null } } });
});
