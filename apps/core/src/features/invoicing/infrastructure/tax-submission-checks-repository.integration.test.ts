import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { applyTaxAuthorityAnswer, recordXmlStored, reject, type IssuedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { type SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { asSeller, cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { saveTaxSubmissionXml } from "@core/src/features/invoicing/infrastructure/tax-submission-xml-repository";
import { claimNextDueTaxSubmission, claimTaxSubmission, deferCheck, listCompaniesWithDueChecks, releaseClaim, saveCheckResult } from "@core/src/features/invoicing/infrastructure/tax-submission-checks-repository";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Repository tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
beforeAll(async () => { await admin.connect(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); });

const now = new Date("2026-12-01T16:00:00Z");
const at = (ms: number) => new Date(now.getTime() + ms);
const minute = 60_000;
let sequence = 200;

type Seed = Readonly<{ nextCheckAt?: Date | null; claimedUntil?: Date | null; status?: "unconfirmed" | "issued" }>;
/** An unconfirmed (or issued) submission of its own order, inserted as the issue would have stored it. */
async function seedTaxSubmission(company: Company, seed: Seed = {}): Promise<{ id: string; orderId: string }> {
  const orderId = await newOrder(company);
  const id = randomUUID();
  const number = sequence++;
  const money = (amount: number) => ({ amount, currency: "PEN" });
  const document = { kind: "consumer", series: "B001", number, issuedOn: "2026-12-01", issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" },
    buyer: { kind: "anonymous" }, lines: [], totals: { taxable: money(75.42), tax: money(13.58), total: money(89) }, currency: "PEN", payment: "cash" };
  const issued = seed.status === "issued";
  const provider = { filename: `f-${number}`, hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } };
  await admin.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", "kind", series, number, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
    VALUES ($1, $2, $3, 'consumer', 'B001', $4, $5, 75.42, 13.58, 89, 'PEN', $6, 'provider')`, [id, company.id, orderId, number, at(-30 * minute), document]);
  await admin.query(`INSERT INTO "TaxSubmission" ("saleDocumentId", "companyId", status, "unconfirmedAt", "issuedAt", provider, "taxAuthorityStatus", "taxAuthorityCode", "taxAuthorityDescription", "nextCheckAt", "checkClaimedUntil")
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
  [id, company.id, issued ? "issued" : "unconfirmed", issued ? null : at(-29 * minute), issued ? at(-20 * minute) : null, issued ? provider : null,
    issued ? "pending" : null, issued ? "C1" : null, issued ? "REGISTRADO" : null, seed.nextCheckAt === undefined ? at(-1000) : seed.nextCheckAt, seed.claimedUntil ?? null]);
  return { id, orderId };
}
const row = async (id: string) => (await admin.query(`SELECT s.*, d."taxableAmount", d."taxAmount", d."totalAmount", d."requestedAt" FROM "TaxSubmission" s JOIN "SaleDocument" d ON d.id = s."saleDocumentId"
  WHERE s."saleDocumentId" = $1`, [id])).rows[0];

test("the due-checks function returns only company ids with due, unclaimed submissions", async () => {
  const due = await newCompany("PE", false);
  const future = await newCompany("PE", false);
  const claimed = await newCompany("PE", false);
  const expired = await newCompany("PE", false);
  await seedTaxSubmission(due);
  await seedTaxSubmission(future, { nextCheckAt: at(5 * minute) });
  await seedTaxSubmission(claimed, { claimedUntil: at(minute) });
  await seedTaxSubmission(expired, { claimedUntil: at(-1000) });
  const listed = await listCompaniesWithDueChecks(now);
  expect(listed.success).toBe(true);
  const ids = listed.success ? listed.data : [];
  expect(ids).toEqual(expect.arrayContaining([due.id, expired.id]));
  expect(ids).not.toContain(future.id);
  expect(ids).not.toContain(claimed.id);
  expect([...ids]).toEqual([...ids].sort());
});

test("a claimed submission is not claimed again until its lease ends", async () => {
  const company = await newCompany("PE", false);
  const { id } = await seedTaxSubmission(company);
  const lease = at(2 * minute);
  const first = await asSeller(company, () => claimNextDueTaxSubmission(company.id as CompanyId, now, lease));
  expect(first).toMatchObject({ success: true, data: { saleDocumentId: id, status: "unconfirmed", document: { totals: { total: { amount: 89 } } } } });
  // The claim reads the document's few columns, never its frozen snapshot.
  expect(first.success && first.data && ("issuer" in first.data.document || "lines" in first.data.document)).toBe(false);
  expect(await asSeller(company, () => claimNextDueTaxSubmission(company.id as CompanyId, at(minute), at(3 * minute)))).toEqual({ success: true, data: null });
  expect(await asSeller(company, () => claimNextDueTaxSubmission(company.id as CompanyId, lease, at(4 * minute)))).toMatchObject({ success: true, data: { saleDocumentId: id } });
  const during = await listCompaniesWithDueChecks(at(minute));
  expect(during.success ? during.data : []).not.toContain(company.id);
});

test("two concurrent claims of the same company get different submissions", async () => {
  const company = await newCompany("PE", false);
  const one = await seedTaxSubmission(company);
  const two = await seedTaxSubmission(company);
  const [a, b] = await Promise.all([1, 2].map(() => asSeller(company, () => claimNextDueTaxSubmission(company.id as CompanyId, now, at(2 * minute)))));
  const claimed = [a, b].map((result) => result?.success && result.data ? result.data.saleDocumentId : null);
  expect(claimed.sort()).toEqual([one.id, two.id].sort());
});

test("Comprobar ahora claims one submission of its order, due or not, unless a lease is live", async () => {
  const company = await newCompany("PE", false);
  const { id, orderId } = await seedTaxSubmission(company, { nextCheckAt: at(30 * minute) });
  const other = await seedTaxSubmission(company);
  const taken = await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, now, at(2 * minute)));
  expect(taken).toMatchObject({ success: true, data: { saleDocumentId: id } });
  expect(await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, at(minute), at(3 * minute)))).toEqual({ success: true, data: "claimed_elsewhere" });
  expect(await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, other.orderId as OrderId, at(minute), at(3 * minute)))).toEqual({ success: true, data: null });
  expect(await asSeller(company, () => claimTaxSubmission(randomUUID() as SaleDocumentId, orderId as OrderId, now, at(2 * minute)))).toEqual({ success: true, data: null });
  const stranger = await newCompany("PE", false);
  expect(await asSeller(stranger, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, now, at(2 * minute)))).toEqual({ success: true, data: null });
});

test("deferring or releasing a claim clears the lease and keeps or moves the schedule", async () => {
  const company = await newCompany("PE", false);
  const { id, orderId } = await seedTaxSubmission(company);
  await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, now, at(2 * minute)));
  await asSeller(company, () => releaseClaim(id as SaleDocumentId));
  expect(await row(id)).toMatchObject({ checkClaimedUntil: null, nextCheckAt: at(-1000) });
  await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, now, at(2 * minute)));
  await asSeller(company, () => deferCheck(id as SaleDocumentId, at(minute)));
  expect(await row(id)).toMatchObject({ checkClaimedUntil: null, nextCheckAt: at(minute) });
});

test("an unconfirmed submission found rejected by the tax authority is stored as rejected without issuedAt", async () => {
  const company = await newCompany("PE", false);
  const { id } = await seedTaxSubmission(company);
  const claimed = await asSeller(company, () => claimNextDueTaxSubmission(company.id as CompanyId, now, at(2 * minute)));
  if (!claimed.success || !claimed.data) throw new Error("claim");
  const rejected = reject(claimed.data, { reason: "tax_authority_rejected", providerMessage: "RECHAZADO", provider: null }, now);
  if (!rejected.success) throw new Error("transition");
  expect(await asSeller(company, () => saveCheckResult({ submission: rejected.data.submission, expected: ["unconfirmed"] }))).toEqual({ success: true, data: true });
  expect(await row(id)).toMatchObject({ status: "rejected", rejectionReason: "tax_authority_rejected", providerMessage: "RECHAZADO", issuedAt: null, nextCheckAt: null, checkClaimedUntil: null });
  expect(await asSeller(company, () => saveCheckResult({ submission: rejected.data.submission, expected: ["unconfirmed"] }))).toEqual({ success: true, data: false });
});

test("locking the order for a scheduled check skips a row another transaction holds", async () => {
  const company = await newCompany("PE", false);
  const orderId = await newOrder(company);
  const holder = new pg.Client({ connectionString: adminUrl });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(`SELECT id FROM "Order" WHERE id = $1 FOR UPDATE`, [orderId]);
    const skipped = await asSeller(company, () => withinTransaction(() => orders.lockOrderTaxSubmissionLock(orderId as OrderId, { skipLocked: true }), { lockTimeoutMs: 1000, statementTimeoutMs: 1000 }));
    expect(skipped).toEqual({ success: true, data: "skipped" });
  } finally {
    await holder.query("ROLLBACK");
    await holder.end();
  }
  const free = await asSeller(company, () => withinTransaction(() => orders.lockOrderTaxSubmissionLock(orderId as OrderId, { skipLocked: true }), { lockTimeoutMs: 1000, statementTimeoutMs: 1000 }));
  expect(free).toEqual({ success: true, data: null });
});

const accepted = { kind: "accepted" as const, code: "05" as const, description: "ACEPTADO" };
/** The submission as the XML step stores it: the claim-time snapshot with the signed document's amounts. */
async function claimIssued(company: Company) {
  const { id, orderId } = await seedTaxSubmission(company, { status: "issued" });
  const claimed = await asSeller(company, () => claimNextDueTaxSubmission(company.id as CompanyId, now, at(2 * minute)));
  if (!claimed.success || claimed.data?.status !== "issued") throw new Error("claim");
  return { id, orderId, snapshot: claimed.data as IssuedTaxSubmission };
}
const withXml = (snapshot: IssuedTaxSubmission, next: Date | null): IssuedTaxSubmission => {
  const stored = recordXmlStored(snapshot, { totals: { taxable: { amount: 75.43, currency: "PEN" }, tax: { amount: 13.57, currency: "PEN" }, total: snapshot.document.totals.total }, amountsCheck: "tax_adjusted" }, now);
  if (!stored.success || stored.data.submission.status !== "issued") throw new Error("transition");
  return { ...stored.data.submission, nextCheckAt: next };
};
const adjustedTotals = { taxable: { amount: 75.43, currency: "PEN" as const }, tax: { amount: 13.57, currency: "PEN" as const }, total: { amount: 89, currency: "PEN" as const } };
const xmlOf = (submission: IssuedTaxSubmission) => ({ submission, totals: adjustedTotals, xml: "<Invoice/>", sha256: "a".repeat(64), byteSize: 10, fetchedAt: now });

test("a check result never overwrites the XML copy's columns", async () => {
  const company = await newCompany("PE", false);
  const { id, snapshot } = await claimIssued(company);
  expect(await asSeller(company, () => saveTaxSubmissionXml(xmlOf(withXml(snapshot, null))))).toEqual({ success: true, data: null });
  const answered = applyTaxAuthorityAnswer(snapshot, accepted, at(minute));
  if (!answered.success) throw new Error("transition");
  expect(await asSeller(company, () => saveCheckResult({ submission: answered.data.submission, expected: ["issued"] }))).toEqual({ success: true, data: true });
  const stored = await row(id);
  expect(stored).toMatchObject({ taxAuthorityCode: "05", xmlStoredAt: now, amountsCheck: "tax_adjusted", checkClaimedUntil: null });
  expect([Number(stored.taxableAmount), Number(stored.taxAmount), Number(stored.totalAmount)]).toEqual([75.43, 13.57, 89]);
});

test("a check result saved for the XML step keeps the lease", async () => {
  const company = await newCompany("PE", false);
  const { id, orderId, snapshot } = await claimIssued(company);
  const kept = applyTaxAuthorityAnswer(snapshot, accepted, at(minute));
  if (!kept.success) throw new Error("transition");
  await asSeller(company, () => saveCheckResult({ submission: kept.data.submission, expected: ["issued"] }, { keepClaim: true }));
  expect(await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, at(minute), at(3 * minute)))).toEqual({ success: true, data: "claimed_elsewhere" });
  await asSeller(company, () => saveCheckResult({ submission: kept.data.submission, expected: ["issued"] }));
  expect(await asSeller(company, () => claimTaxSubmission(id as SaleDocumentId, orderId as OrderId, at(minute), at(3 * minute)))).toMatchObject({ success: true, data: { saleDocumentId: id } });
});

test("an XML already stored still writes the check's schedule and leaves the stored copy and xmlStoredAt untouched", async () => {
  const company = await newCompany("PE", false);
  const { id, snapshot } = await claimIssued(company);
  await asSeller(company, () => saveTaxSubmissionXml(xmlOf(withXml(snapshot, at(60 * minute)))));
  const again = { ...withXml(snapshot, at(90 * minute)), xmlStoredAt: at(5 * minute), amountsCheck: "matches" as const };
  expect(await asSeller(company, () => saveTaxSubmissionXml({ ...xmlOf(again), xml: "<Other/>" }))).toEqual({ success: true, data: null });
  const stored = await row(id);
  expect(stored).toMatchObject({ xmlStoredAt: now, amountsCheck: "tax_adjusted", nextCheckAt: at(90 * minute) });
  expect((await admin.query(`SELECT content FROM "TaxSubmissionXml" WHERE "saleDocumentId" = $1`, [id])).rows).toEqual([{ content: "<Invoice/>" }]);
});

test("a copy that exists without xmlStoredAt leaves the due set once the XML step runs", async () => {
  const company = await newCompany("PE", false);
  const { id, snapshot } = await claimIssued(company);
  await admin.query(`INSERT INTO "TaxSubmissionXml" ("companyId", "saleDocumentId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, $2, '<Invoice/>', $3, 10, $4)`, [company.id, id, "a".repeat(64), now]);
  await asSeller(company, () => saveTaxSubmissionXml(xmlOf(withXml(snapshot, at(60 * minute)))));
  const stored = await row(id);
  expect(stored.nextCheckAt).toEqual(at(60 * minute));
  expect(stored.xmlStoredAt).toBeNull();
  const listed = await listCompaniesWithDueChecks(at(minute));
  expect(listed.success ? listed.data : []).not.toContain(company.id);
});
