import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { reject, startReceipt, type IssuedReceipt, type QueuedReceipt, type ProviderRecord, type ReceiptDocument, type ReceiptId, type ReceiptNumber, type Series } from "@core/src/features/invoicing/domain/receipt";
import { issue } from "@core/src/features/invoicing/domain/receipt";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { invoicing } from "@core/src/features/invoicing/composition";
import { asSeller, cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/receipt-db.integration";
import { receiptRepository } from "@core/src/features/invoicing/infrastructure/receipt-repository";
import { takeNextNumber } from "@core/src/features/invoicing/infrastructure/receipt-series-repository";
import { findReceiptXml, saveReceiptXml } from "@core/src/features/invoicing/infrastructure/receipt-xml-repository";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Repository tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
beforeAll(async () => { await admin.connect(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); });

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const provider: ProviderRecord = { filename: "f", hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } };
const document = (series: Series, number: ReceiptNumber): ReceiptDocument => ({ receiptKind: "consumer", series, number, issuedOn: "2026-12-01",
  issuer: { taxId: "20601234567" as never, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as never }, buyer: { kind: "anonymous" }, lines: [], totals, currency: "PEN", payment: "cash" });
const queued = (company: Company, orderId: string, number: number, id: string = randomUUID()): QueuedReceipt =>
  startReceipt({ id: id as ReceiptId, companyId: company.id as CompanyId, orderId: orderId as OrderId, receiptKind: "consumer", series: "B001" as Series, number: number as ReceiptNumber, totals }, new Date()).receipt as QueuedReceipt;
const insert = (company: Company, receipt: QueuedReceipt) => asSeller(company, () => withinTransaction(() => receiptRepository.insertQueuedReceipt(receipt, document(receipt.series, receipt.number))));
/** The queued receipt after the provider answered a success. */
function issuedOf(base: QueuedReceipt): IssuedReceipt {
  const moved = issue(base, { provider, taxAuthority: { kind: "pending", code: "01", description: "R" } }, new Date());
  if (!moved.success || moved.data.receipt.status !== "issued") throw new Error("transition");
  return moved.data.receipt;
}
const stored = async (id: string) => (await admin.query(`SELECT * FROM "ElectronicReceipt" WHERE id = $1`, [id])).rows[0];

test("a rejected receipt still blocks a new one for the same order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const first = queued(company, orderId, 1);
  expect(await insert(company, first)).toMatchObject({ success: true });
  expect(await insert(company, queued(company, orderId, 2))).toMatchObject({ success: false, error: { code: "ORDER_HAS_RECEIPT" } });
  const rejected = reject(first, { reason: "provider_rejected", providerMessage: "no" }, new Date());
  if (!rejected.success) throw new Error("transition");
  expect(await asSeller(company, () => receiptRepository.saveReceiptOutcome({ receipt: rejected.data.receipt, expected: ["queued"] }))).toEqual({ success: true, data: true });
  expect(await insert(company, queued(company, orderId, 2))).toMatchObject({ success: false, error: { code: "ORDER_HAS_RECEIPT" } });
  // A write that expects a status the row no longer has changes nothing.
  expect(await asSeller(company, () => receiptRepository.saveReceiptOutcome({ receipt: rejected.data.receipt, expected: ["queued"] }))).toEqual({ success: true, data: false });
});

test("stores a new document queued with its own PDF, no send yet and the frozen issuer", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const receipt = queued(company, orderId, 1);
  expect(await insert(company, receipt)).toMatchObject({ success: true });
  const row = await stored(receipt.id);
  expect([row.status, row.pdfSource, row.lastSentAt, row.overdueLoggedAt, new Date(row.nextCheckAt).getTime()]).toEqual(["queued", "own", null, null, receipt.requestedAt.getTime()]);
  expect(await asSeller(company, () => receiptRepository.findReceipt(receipt.id))).toMatchObject({ success: true, data: { receipt: { status: "queued", pdfSource: "own", lastSentAt: null },
    document: { issuer: { tradeName: null, address: "Av. Larco 123" } } } });
});

test("finds the id of any receipt of the order, whatever its status, and nothing for another order or company", async () => {
  const [mine, other] = [await newCompany(), await newCompany()];
  const orderId = await newOrder(mine);
  expect(await asSeller(mine, () => receiptRepository.findOrderReceiptId(orderId as OrderId))).toEqual({ success: true, data: null });
  const receipt = queued(mine, orderId, 1);
  await insert(mine, receipt);
  expect(await asSeller(mine, () => receiptRepository.findOrderReceiptId(orderId as OrderId))).toEqual({ success: true, data: receipt.id });
  const another = await newOrder(mine);
  expect(await asSeller(mine, () => receiptRepository.findOrderReceiptId(another as OrderId))).toEqual({ success: true, data: null });
  expect(await asSeller(other, () => receiptRepository.findOrderReceiptId(orderId as OrderId))).toEqual({ success: true, data: null });
});

test("legacy orders keep several attempts: only a document Yoyos prints is limited to one per order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const insertLegacy = (number: number, status: string) => admin.query(`INSERT INTO "ElectronicReceipt" (id, "companyId", "orderId", "receiptKind", series, number, status, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
    VALUES ($1, $2, $3, 'consumer', 'B001', $4, $5, now(), 75.42, 13.58, 89, 'PEN', '{}', 'provider')`, [randomUUID(), company.id, orderId, number, status]);
  await insertLegacy(1, "rejected");
  await insertLegacy(2, "rejected");
  await insertLegacy(3, "unconfirmed");
  await expect(insertLegacy(4, "queued")).rejects.toThrow(/ElectronicReceipt_live_order_key/);
  expect((await admin.query(`SELECT count(*)::int AS n FROM "ElectronicReceipt" WHERE "orderId" = $1`, [orderId])).rows[0].n).toBe(3);
});

test("the same series and number cannot be stored twice and maps to PERSISTENCE_UNAVAILABLE", async () => {
  const company = await newCompany();
  const [a, b] = [await newOrder(company), await newOrder(company)];
  expect(await insert(company, queued(company, a, 7))).toMatchObject({ success: true });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    expect(await insert(company, queued(company, b, 7))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(error.mock.calls.map((call) => (call[0] as { event: string }).event)).toContain("electronic_receipt_number_taken");
  } finally { error.mockRestore(); }
});

test("a receipt id that exists in another company maps to RECEIPT_ID_CONFLICT", async () => {
  const [mine, other] = [await newCompany(), await newCompany()];
  const id = randomUUID();
  expect(await insert(other, queued(other, await newOrder(other), 1, id))).toMatchObject({ success: true });
  expect(await insert(mine, queued(mine, await newOrder(mine), 1, id))).toMatchObject({ success: false, error: { code: "RECEIPT_ID_CONFLICT" } });
});

test("two simultaneous issues of the same series get consecutive numbers", async () => {
  const company = await newCompany();
  const take = () => asSeller(company, () => withinTransaction(async () => { const taken = await takeNextNumber("consumer"); await new Promise((resolve) => setTimeout(resolve, 50)); return taken; }));
  const taken = await Promise.all([take(), take()]);
  expect(taken.map((result) => result.success && result.data.number).sort()).toEqual([124, 125]);
});

test("two simultaneous issues of the same order create one document", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const results = await Promise.all([1, 2].map((number) => insert(company, queued(company, orderId, number))));
  expect(results.filter((result) => result.success)).toHaveLength(1);
  expect(results.find((result) => !result.success)).toMatchObject({ error: { code: "ORDER_HAS_RECEIPT" } });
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
    const done = await receiptRepository.insertQueuedReceipt(queued(company, orderId, taken.data.number), document(taken.data.series, taken.data.number));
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
  await asSeller(company, () => receiptRepository.saveReceiptOutcome({ receipt: issued, expected: ["queued"] }));
  const withXml = (receipt: IssuedReceipt, xmlStoredAt: Date) => ({ ...receipt, xmlStoredAt, amountsCheck: "matches" as const, nextCheckAt: null });
  const save = (xml: string, receipt: IssuedReceipt) => asSeller(company, () => saveReceiptXml({ receipt, xml, sha256: "a".repeat(64), byteSize: xml.length, fetchedAt: new Date() }));
  const at = new Date("2026-12-01T16:00:00Z");
  expect(await save("<first/>", withXml(issued, at))).toEqual({ success: true, data: null });
  expect(await save("<second/>", withXml(issued, new Date("2026-12-02T16:00:00Z")))).toEqual({ success: true, data: null });
  expect(await asSeller(company, () => findReceiptXml(base.id))).toEqual({ success: true, data: "<first/>" });
  expect(new Date((await stored(base.id)).xmlStoredAt).getTime()).toBe(at.getTime());
  expect((await stored(base.id)).amountsCheck).toBe("matches");
});

test("storing an XML with another IGV split updates the stored base and IGV and marks it tax_adjusted", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const base = queued(company, orderId, 124);
  await insert(company, base);
  const issued = issuedOf(base);
  await asSeller(company, () => receiptRepository.saveReceiptOutcome({ receipt: issued, expected: ["queued"] }));
  const adjusted: IssuedReceipt = { ...issued, xmlStoredAt: new Date(), amountsCheck: "tax_adjusted", totals: { taxable: money(75.43), tax: money(13.57), total: money(89) } };
  await asSeller(company, () => saveReceiptXml({ receipt: adjusted, xml: "<x/>", sha256: "b".repeat(64), byteSize: 4, fetchedAt: new Date() }));
  const row = await stored(base.id);
  expect([row.amountsCheck, Number(row.taxableAmount), Number(row.taxAmount), Number(row.totalAmount)]).toEqual(["tax_adjusted", 75.43, 13.57, 89]);
});

test("the XML table never lets another company read a copy", async () => {
  const [a, b] = [await newCompany(), await newCompany()];
  const base = queued(a, await newOrder(a), 124);
  await insert(a, base);
  const issued = issuedOf(base);
  await asSeller(a, () => receiptRepository.saveReceiptOutcome({ receipt: issued, expected: ["queued"] }));
  await asSeller(a, () => saveReceiptXml({ receipt: { ...issued, xmlStoredAt: new Date(), amountsCheck: "matches" }, xml: "<a/>", sha256: "c".repeat(64), byteSize: 4, fetchedAt: new Date() }));
  expect(await withTenantIsolation(b.id, () => findReceiptXml(base.id))).toEqual({ success: true, data: null });
  expect(await withTenantIsolation(b.id, () => receiptRepository.findReceipt(base.id))).toEqual({ success: true, data: null });
  void prisma;
});

/** An issued receipt in the database and the XML save a store step would make for it, with a schedule computed before the fetch. */
async function issuedWithXmlSave() {
  const company = await newCompany();
  const base = queued(company, await newOrder(company), 124);
  await insert(company, base);
  const issued = issuedOf(base);
  await asSeller(company, () => receiptRepository.saveReceiptOutcome({ receipt: issued, expected: ["queued"] }));
  const nextCheckAt = new Date("2026-12-01T20:00:00Z");
  const save = () => asSeller(company, () => saveReceiptXml({ receipt: { ...issued, xmlStoredAt: new Date(), amountsCheck: "matches", nextCheckAt }, xml: "<x/>", sha256: "d".repeat(64), byteSize: 4, fetchedAt: new Date() }));
  return { company, base, nextCheckAt, save };
}

test("an XML stored on an unmoved receipt writes its schedule", async () => {
  const { base, nextCheckAt, save } = await issuedWithXmlSave();
  await save();
  expect(new Date((await stored(base.id)).nextCheckAt).getTime()).toBe(nextCheckAt.getTime());
});

test("an XML stored after a concurrent the tax authority rejection keeps the receipt rejected with no next check", async () => {
  const { company, base, save } = await issuedWithXmlSave();
  await admin.query(`UPDATE "ElectronicReceipt" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'tax_authority_rejected', "nextCheckAt" = NULL WHERE id = $1`, [base.id]);
  expect(await save()).toEqual({ success: true, data: null });
  const row = await stored(base.id);
  expect([row.status, row.nextCheckAt, row.amountsCheck]).toEqual(["rejected", null, "matches"]);
  expect(row.xmlStoredAt).not.toBeNull();
  expect(await asSeller(company, () => findReceiptXml(base.id))).toEqual({ success: true, data: "<x/>" });
});

test("an XML stored after a concurrent the tax authority acceptance keeps the check's nextCheckAt", async () => {
  const { base, save } = await issuedWithXmlSave();
  const checkNext = new Date("2026-12-05T10:00:00Z");
  await admin.query(`UPDATE "ElectronicReceipt" SET "taxAuthorityCode" = '05', "taxAuthorityDescription" = 'ACEPTADO', "nextCheckAt" = $2 WHERE id = $1`, [base.id, checkNext]);
  await save();
  const row = await stored(base.id);
  expect(new Date(row.nextCheckAt).getTime()).toBe(checkNext.getTime());
  expect(row.xmlStoredAt).not.toBeNull();
});
