import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { applyTaxAuthorityAnswer, recordXmlStored, reject, type IssuedReceipt, type ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import { asSeller, cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/receipt-db.integration";
import { saveReceiptXml } from "@core/src/features/invoicing/infrastructure/receipt-xml-repository";
import { claimNextDueReceipt, claimReceipt, deferCheck, listCompaniesWithDueChecks, releaseClaim, saveCheckResult } from "@core/src/features/invoicing/infrastructure/receipt-checks-repository";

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
/** An unconfirmed (or issued) receipt of its own order, inserted as the issue would have stored it. */
async function seedReceipt(company: Company, seed: Seed = {}): Promise<{ id: string; orderId: string }> {
  const orderId = await newOrder(company);
  const id = randomUUID();
  const number = sequence++;
  const money = (amount: number) => ({ amount, currency: "PEN" });
  const document = { receiptKind: "consumer", series: "B001", number, issuedOn: "2026-12-01", issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" },
    buyer: { kind: "anonymous" }, lines: [], totals: { taxable: money(75.42), tax: money(13.58), total: money(89) }, currency: "PEN", payment: "cash" };
  const issued = seed.status === "issued";
  const provider = { filename: `f-${number}`, hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } };
  await admin.query(`INSERT INTO "ElectronicReceipt" (id, "companyId", "orderId", "receiptKind", series, number, status, "requestedAt", "unconfirmedAt", "issuedAt", "taxableAmount", "taxAmount", "totalAmount", currency,
    document, provider, "taxAuthorityStatus", "taxAuthorityCode", "taxAuthorityDescription", "nextCheckAt", "checkClaimedUntil", "pdfSource") VALUES ($1, $2, $3, 'consumer', 'B001', $4, $5, $6, $7, $8, 75.42, 13.58, 89, 'PEN', $9, $10, $11, $12, $13, $14, $15, 'provider')`,
  [id, company.id, orderId, number, issued ? "issued" : "unconfirmed", at(-30 * minute), issued ? null : at(-29 * minute), issued ? at(-20 * minute) : null, document, issued ? provider : null,
    issued ? "pending" : null, issued ? "C1" : null, issued ? "REGISTRADO" : null, seed.nextCheckAt === undefined ? at(-1000) : seed.nextCheckAt, seed.claimedUntil ?? null]);
  return { id, orderId };
}
const row = async (id: string) => (await admin.query(`SELECT * FROM "ElectronicReceipt" WHERE id = $1`, [id])).rows[0];

test("the due-checks function returns only company ids with due, unclaimed receipts", async () => {
  const due = await newCompany("PE", false);
  const future = await newCompany("PE", false);
  const claimed = await newCompany("PE", false);
  const expired = await newCompany("PE", false);
  await seedReceipt(due);
  await seedReceipt(future, { nextCheckAt: at(5 * minute) });
  await seedReceipt(claimed, { claimedUntil: at(minute) });
  await seedReceipt(expired, { claimedUntil: at(-1000) });
  const listed = await listCompaniesWithDueChecks(now);
  expect(listed.success).toBe(true);
  const ids = listed.success ? listed.data : [];
  expect(ids).toEqual(expect.arrayContaining([due.id, expired.id]));
  expect(ids).not.toContain(future.id);
  expect(ids).not.toContain(claimed.id);
  expect([...ids]).toEqual([...ids].sort());
});

test("a claimed receipt is not claimed again until its lease ends", async () => {
  const company = await newCompany("PE", false);
  const { id } = await seedReceipt(company);
  const lease = at(2 * minute);
  const first = await asSeller(company, () => claimNextDueReceipt(company.id as CompanyId, now, lease));
  expect(first).toMatchObject({ success: true, data: { id, status: "unconfirmed", totals: { total: { amount: 89 } } } });
  expect(first.success && first.data && "document" in first.data).toBe(false);
  expect(await asSeller(company, () => claimNextDueReceipt(company.id as CompanyId, at(minute), at(3 * minute)))).toEqual({ success: true, data: null });
  expect(await asSeller(company, () => claimNextDueReceipt(company.id as CompanyId, lease, at(4 * minute)))).toMatchObject({ success: true, data: { id } });
  const during = await listCompaniesWithDueChecks(at(minute));
  expect(during.success ? during.data : []).not.toContain(company.id);
});

test("two concurrent claims of the same company get different receipts", async () => {
  const company = await newCompany("PE", false);
  const one = await seedReceipt(company);
  const two = await seedReceipt(company);
  const [a, b] = await Promise.all([1, 2].map(() => asSeller(company, () => claimNextDueReceipt(company.id as CompanyId, now, at(2 * minute)))));
  const claimed = [a, b].map((result) => result?.success && result.data ? result.data.id : null);
  expect(claimed.sort()).toEqual([one.id, two.id].sort());
});

test("Comprobar ahora claims one receipt of its order, due or not, unless a lease is live", async () => {
  const company = await newCompany("PE", false);
  const { id, orderId } = await seedReceipt(company, { nextCheckAt: at(30 * minute) });
  const other = await seedReceipt(company);
  const taken = await asSeller(company, () => claimReceipt(id as ReceiptId, orderId as OrderId, now, at(2 * minute)));
  expect(taken).toMatchObject({ success: true, data: { id } });
  expect(await asSeller(company, () => claimReceipt(id as ReceiptId, orderId as OrderId, at(minute), at(3 * minute)))).toEqual({ success: true, data: "claimed_elsewhere" });
  expect(await asSeller(company, () => claimReceipt(id as ReceiptId, other.orderId as OrderId, at(minute), at(3 * minute)))).toEqual({ success: true, data: null });
  expect(await asSeller(company, () => claimReceipt(randomUUID() as ReceiptId, orderId as OrderId, now, at(2 * minute)))).toEqual({ success: true, data: null });
  const stranger = await newCompany("PE", false);
  expect(await asSeller(stranger, () => claimReceipt(id as ReceiptId, orderId as OrderId, now, at(2 * minute)))).toEqual({ success: true, data: null });
});

test("deferring or releasing a claim clears the lease and keeps or moves the schedule", async () => {
  const company = await newCompany("PE", false);
  const { id, orderId } = await seedReceipt(company);
  await asSeller(company, () => claimReceipt(id as ReceiptId, orderId as OrderId, now, at(2 * minute)));
  await asSeller(company, () => releaseClaim(id as ReceiptId));
  expect(await row(id)).toMatchObject({ checkClaimedUntil: null, nextCheckAt: at(-1000) });
  await asSeller(company, () => claimReceipt(id as ReceiptId, orderId as OrderId, now, at(2 * minute)));
  await asSeller(company, () => deferCheck(id as ReceiptId, at(minute)));
  expect(await row(id)).toMatchObject({ checkClaimedUntil: null, nextCheckAt: at(minute) });
});

test("an unconfirmed receipt found rejected by the tax authority is stored as rejected without issuedAt", async () => {
  const company = await newCompany("PE", false);
  const { id } = await seedReceipt(company);
  const claimed = await asSeller(company, () => claimNextDueReceipt(company.id as CompanyId, now, at(2 * minute)));
  if (!claimed.success || !claimed.data) throw new Error("claim");
  const rejected = reject(claimed.data, { reason: "tax_authority_rejected", providerMessage: "RECHAZADO", provider: null }, now);
  if (!rejected.success) throw new Error("transition");
  expect(await asSeller(company, () => saveCheckResult({ receipt: rejected.data.receipt, expected: ["unconfirmed"] }))).toEqual({ success: true, data: true });
  expect(await row(id)).toMatchObject({ status: "rejected", rejectionReason: "tax_authority_rejected", providerMessage: "RECHAZADO", issuedAt: null, nextCheckAt: null, checkClaimedUntil: null });
  expect(await asSeller(company, () => saveCheckResult({ receipt: rejected.data.receipt, expected: ["unconfirmed"] }))).toEqual({ success: true, data: false });
});

test("locking the order for a scheduled check skips a row another transaction holds", async () => {
  const company = await newCompany("PE", false);
  const orderId = await newOrder(company);
  const holder = new pg.Client({ connectionString: adminUrl });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(`SELECT id FROM "Order" WHERE id = $1 FOR UPDATE`, [orderId]);
    const skipped = await asSeller(company, () => withinTransaction(() => orders.lockOrderReceiptLock(orderId as OrderId, { skipLocked: true }), { lockTimeoutMs: 1000, statementTimeoutMs: 1000 }));
    expect(skipped).toEqual({ success: true, data: "skipped" });
  } finally {
    await holder.query("ROLLBACK");
    await holder.end();
  }
  const free = await asSeller(company, () => withinTransaction(() => orders.lockOrderReceiptLock(orderId as OrderId, { skipLocked: true }), { lockTimeoutMs: 1000, statementTimeoutMs: 1000 }));
  expect(free).toEqual({ success: true, data: null });
});

const accepted = { kind: "accepted" as const, code: "05" as const, description: "ACEPTADO" };
/** The receipt as the XML step stores it: the claim-time snapshot with the signed document's amounts. */
async function claimIssued(company: Company) {
  const { id, orderId } = await seedReceipt(company, { status: "issued" });
  const claimed = await asSeller(company, () => claimNextDueReceipt(company.id as CompanyId, now, at(2 * minute)));
  if (!claimed.success || claimed.data?.status !== "issued") throw new Error("claim");
  return { id, orderId, snapshot: claimed.data as IssuedReceipt };
}
const withXml = (snapshot: IssuedReceipt, next: Date | null): IssuedReceipt => {
  const stored = recordXmlStored(snapshot, { totals: { taxable: { amount: 75.43, currency: "PEN" }, tax: { amount: 13.57, currency: "PEN" }, total: snapshot.totals.total }, amountsCheck: "tax_adjusted" }, now);
  if (!stored.success || stored.data.receipt.status !== "issued") throw new Error("transition");
  return { ...stored.data.receipt, nextCheckAt: next };
};
const xmlOf = (receipt: IssuedReceipt) => ({ receipt, xml: "<Invoice/>", sha256: "a".repeat(64), byteSize: 10, fetchedAt: now });

test("a check result never overwrites the XML copy's columns", async () => {
  const company = await newCompany("PE", false);
  const { id, snapshot } = await claimIssued(company);
  expect(await asSeller(company, () => saveReceiptXml(xmlOf(withXml(snapshot, null))))).toEqual({ success: true, data: null });
  const answered = applyTaxAuthorityAnswer(snapshot, accepted, at(minute));
  if (!answered.success) throw new Error("transition");
  expect(await asSeller(company, () => saveCheckResult({ receipt: answered.data.receipt, expected: ["issued"] }))).toEqual({ success: true, data: true });
  const stored = await row(id);
  expect(stored).toMatchObject({ taxAuthorityCode: "05", xmlStoredAt: now, amountsCheck: "tax_adjusted", checkClaimedUntil: null });
  expect([Number(stored.taxableAmount), Number(stored.taxAmount), Number(stored.totalAmount)]).toEqual([75.43, 13.57, 89]);
});

test("a check result saved for the XML step keeps the lease", async () => {
  const company = await newCompany("PE", false);
  const { id, orderId, snapshot } = await claimIssued(company);
  const kept = applyTaxAuthorityAnswer(snapshot, accepted, at(minute));
  if (!kept.success) throw new Error("transition");
  await asSeller(company, () => saveCheckResult({ receipt: kept.data.receipt, expected: ["issued"] }, { keepClaim: true }));
  expect(await asSeller(company, () => claimReceipt(id as ReceiptId, orderId as OrderId, at(minute), at(3 * minute)))).toEqual({ success: true, data: "claimed_elsewhere" });
  await asSeller(company, () => saveCheckResult({ receipt: kept.data.receipt, expected: ["issued"] }));
  expect(await asSeller(company, () => claimReceipt(id as ReceiptId, orderId as OrderId, at(minute), at(3 * minute)))).toMatchObject({ success: true, data: { id } });
});

test("an XML already stored still writes the check's schedule and leaves the stored copy and xmlStoredAt untouched", async () => {
  const company = await newCompany("PE", false);
  const { id, snapshot } = await claimIssued(company);
  await asSeller(company, () => saveReceiptXml(xmlOf(withXml(snapshot, at(60 * minute)))));
  const again = { ...withXml(snapshot, at(90 * minute)), xmlStoredAt: at(5 * minute), amountsCheck: "matches" as const };
  expect(await asSeller(company, () => saveReceiptXml({ ...xmlOf(again), xml: "<Other/>" }))).toEqual({ success: true, data: null });
  const stored = await row(id);
  expect(stored).toMatchObject({ xmlStoredAt: now, amountsCheck: "tax_adjusted", nextCheckAt: at(90 * minute) });
  expect((await admin.query(`SELECT content FROM "ElectronicReceiptXml" WHERE "receiptId" = $1`, [id])).rows).toEqual([{ content: "<Invoice/>" }]);
});

test("a copy that exists without xmlStoredAt leaves the due set once the XML step runs", async () => {
  const company = await newCompany("PE", false);
  const { id, snapshot } = await claimIssued(company);
  await admin.query(`INSERT INTO "ElectronicReceiptXml" ("companyId", "receiptId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, $2, '<Invoice/>', $3, 10, $4)`, [company.id, id, "a".repeat(64), now]);
  await asSeller(company, () => saveReceiptXml(xmlOf(withXml(snapshot, at(60 * minute)))));
  const stored = await row(id);
  expect(stored.nextCheckAt).toEqual(at(60 * minute));
  expect(stored.xmlStoredAt).toBeNull();
  const listed = await listCompaniesWithDueChecks(at(minute));
  expect(listed.success ? listed.data : []).not.toContain(company.id);
});
