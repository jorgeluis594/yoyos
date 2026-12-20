import { randomUUID } from "node:crypto";
import pg from "pg";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { settleAsIssued } from "@core/src/features/invoicing/infrastructure/tax-submission-settle.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

// The routes read the invoicing environment once, when they load: point it at the fake the provider first.
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { action, loader } = await import("@core/app/routes/order-sale-documents");
const { loader: fileLoader } = await import("@core/app/routes/order-sale-documents-file");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
type Body = { error: { code: string; message: string; issues?: unknown; preview: { totals: { total: number } } }; taxDocument: { number: number; status: string }; [key: string]: unknown };
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => action({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
const readCard = (company: Company, orderId: string) => asSeller(company, () => loader({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/sale-documents`) } as unknown as LoaderFunctionArgs));
const download = (company: Company, orderId: string, saleDocumentId: string, file: string) => asSeller(company, async () => {
  try { return await fileLoader({ context: contextOf(company), params: { orderId, documentId: saleDocumentId, file }, request: new Request("http://localhost/x") } as unknown as LoaderFunctionArgs); }
  catch (thrown) { if (thrown instanceof Response) return thrown; throw thrown; }
});
const preview = async (company: Company, orderId: string, kind = "consumer") => (await post(company, orderId, { intent: "preview", kind }) as Response).json() as Promise<{ digest: string }>;
async function issue(company: Company, orderId: string, overrides: Record<string, unknown> = {}) {
  const { digest } = await preview(company, orderId, (overrides.kind as string | undefined) ?? "consumer");
  const saleDocumentId = (overrides.saleDocumentId as string | undefined) ?? randomUUID();
  const response = await post(company, orderId, { intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest, ...overrides }) as Response;
  return { saleDocumentId, response, body: await response.json() as Body };
}
const row = async (saleDocumentId: string) => (await admin.query(`SELECT d.id, d."orderId", d.document, d.kind, d.series, d.number, d."requestedAt", d."taxableAmount", d."taxAmount", d."totalAmount", d."pdfSource", s.* FROM "SaleDocument" d LEFT JOIN "TaxSubmission" s ON s."saleDocumentId" = d.id WHERE d.id = $1`, [saleDocumentId])).rows[0];
const orderLock = async (orderId: string) => (await admin.query(`SELECT "taxSubmissionLock", total FROM "Order" WHERE id = $1`, [orderId])).rows[0];
const nextNumber = async (company: Company, type = "consumer") => Number((await admin.query(`SELECT "nextNumber" FROM "DocumentSeries" WHERE "companyId" = $1 AND "kind" = $2`, [company.id, type])).rows[0].nextNumber);

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; });
afterAll(async () => { await cleanupCompanies(); await admin.end(); await fake.close(); });

test("issues a boleta for a paid order of S/ 89.00 at once, queued, while the provider does not answer", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.documentos = () => ({ kind: "hang" });
  const started = Date.now();
  const { saleDocumentId, response, body } = await issue(company, orderId);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ kind: "tax_document", taxDocument: { status: "queued", series: "B001", number: 124, overdue: false, totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: null, rejection: null } });
  const stored = await row(saleDocumentId);
  expect(stored).toMatchObject({ status: "queued", series: "B001", pdfSource: "own", lastSentAt: null, overdueLoggedAt: null, issuedAt: null, checkClaimedUntil: null });
  expect(Number(stored.number)).toBe(124);
  expect(stored.nextCheckAt).toEqual(stored.requestedAt);
  expect([Number(stored.taxableAmount), Number(stored.taxAmount), Number(stored.totalAmount)]).toEqual([75.42, 13.58, 89]);
  expect(stored.document.issuer).toEqual({ taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" });
  expect(await orderLock(orderId)).toMatchObject({ taxSubmissionLock: { saleDocumentId, status: "in_doubt" }, total: "89.00" });
  // The fake provider received nothing: sending is not part of the request.
  expect(fake.requests).toEqual([]);
  expect(JSON.stringify(body)).not.toMatch(/hash-B001|qr-B001|files\/|amountsCheck/);
  expect(await nextNumber(company)).toBe(125);
});

test("freezes the fiscal profile's trade name and address in the stored document", async () => {
  const company = await newCompany();
  await admin.query(`UPDATE "FiscalProfile" SET "tradeName" = 'Kira Store', address = 'Jr. Unión 45' WHERE "companyId" = $1`, [company.id]);
  const { saleDocumentId } = await issue(company, await newOrder(company));
  expect((await row(saleDocumentId)).document.issuer).toMatchObject({ tradeName: "Kira Store", address: "Jr. Unión 45" });
});

test("Descargar XML fetches the provider's copy on demand once the document is issued, and the PDF streams from the provider without exposing links", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { saleDocumentId } = await issue(company, orderId);
  await settleAsIssued(admin, fake, saleDocumentId);
  const xml = await download(company, orderId, saleDocumentId, "xml");
  expect(xml.status).toBe(200);
  expect(xml.headers.get("content-disposition")).toBe('attachment; filename="B001-124.xml"');
  expect(await xml.text()).toContain("B001-124");
  expect((await row(saleDocumentId)).xmlStoredAt).not.toBeNull();
  fake.script.xml = "missing";
  expect(await (await download(company, orderId, saleDocumentId, "xml")).text()).toContain("B001-124");
  const pdf = await download(company, orderId, saleDocumentId, "pdf");
  expect(pdf.status).toBe(200);
  expect(pdf.headers.get("content-disposition")).toBe('attachment; filename="B001-124.pdf"');
  expect(pdf.headers.get("cache-control")).toBe("no-store");
  expect(await pdf.text()).toContain("%PDF-1.4 fake B001-124");
  expect((await download(company, orderId, saleDocumentId, "zip")).status).toBe(404);
});

test("the PDF route answers application/pdf for a queued document of the company and 404 for another company's", async () => {
  const company = await newCompany();
  const other = await newCompany();
  const orderId = await newOrder(company);
  const { saleDocumentId } = await issue(company, orderId);
  const pdf = await download(company, orderId, saleDocumentId, "pdf");
  expect(pdf.status).toBe(200);
  expect(pdf.headers.get("content-type")).toBe("application/pdf");
  expect(pdf.headers.get("content-disposition")).toBe('attachment; filename="B001-124.pdf"');
  expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await download(other, orderId, saleDocumentId, "pdf")).status).toBe(404);
  // The XML only exists once the provider has accepted the document.
  expect((await download(company, orderId, saleDocumentId, "xml")).status).toBe(503);
});

test("the PDF keeps the frozen issuer and amounts after the order and the fiscal profile change", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { saleDocumentId } = await issue(company, orderId);
  const drawn = async () => Buffer.from(await (await download(company, orderId, saleDocumentId, "pdf")).arrayBuffer());
  const before = await drawn();
  await admin.query(`UPDATE "FiscalProfile" SET "legalName" = 'Otra Razón SAC', address = 'Jr. Nuevo 1' WHERE "companyId" = $1`, [company.id]);
  await admin.query(`UPDATE "Order" SET total = 120, "itemsTotal" = 120 WHERE id = $1`, [orderId]);
  await admin.query(`UPDATE "OrderItem" SET "productName" = 'Otro producto', "unitPrice" = 120, subtotal = 120 WHERE "orderId" = $1`, [orderId]);
  const after = await drawn();
  expect(after.equals(before)).toBe(true);
});

test("once issued, an own-PDF document prints with the QR and the hash from Yoyos's drawing, not the provider's", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { saleDocumentId } = await issue(company, orderId);
  await settleAsIssued(admin, fake, saleDocumentId, { pdfSource: "own" });
  const pdf = await download(company, orderId, saleDocumentId, "pdf");
  expect(pdf.status).toBe(200);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  expect(bytes.toString("latin1")).toContain("/Subtype /Image");
  expect(bytes.toString("latin1")).not.toContain("fake B001-124");
});

test("issues a boleta for an order with S/ 50.00 of S/ 89.00 confirmed: payments do not block", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { paid: 50 });
  expect((await post(company, orderId, { intent: "preview", kind: "consumer" }) as Response).status).toBe(200);
  const { saleDocumentId, response, body } = await issue(company, orderId);
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ kind: "tax_document", taxDocument: { status: "queued", totals: { total: 89 } } });
  expect(await orderLock(orderId)).toMatchObject({ taxSubmissionLock: { saleDocumentId, status: "in_doubt" } });
});

test("issues for an order with undefined delivery", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { delivery: false });
  const { response, body } = await issue(company, orderId);
  expect([response.status, body]).toMatchObject([200, { kind: "tax_document", taxDocument: { status: "queued", totals: { total: 89 } } }]);
});

test("a delivery without price issues a document with no delivery line", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { delivery: "unpriced" });
  const { saleDocumentId, response, body } = await issue(company, orderId);
  expect([response.status, body]).toMatchObject([200, { kind: "tax_document", taxDocument: { status: "queued", totals: { total: 89 } } }]);
  const stored = await row(saleDocumentId);
  expect((stored.document as { lines: { description: string }[] }).lines.map((line) => line.description)).toEqual(["Traje de Príncipe Azul · M"]);
});

test("a cancelled order answers 409 ORDER_CANCELLED from the preview and the issue and takes no number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { cancelled: true });
  const previewed = await post(company, orderId, { intent: "preview", kind: "consumer" }) as Response;
  expect([previewed.status, (await previewed.json() as Body).error.code]).toEqual([409, "ORDER_CANCELLED"]);
  const { response, body, saleDocumentId } = await issue(company, orderId, { expectedDigest: "x" });
  expect([response.status, body.error.code]).toEqual([409, "ORDER_CANCELLED"]);
  expect(await row(saleDocumentId)).toBeUndefined();
  expect(await nextNumber(company)).toBe(124);
  expect((await orderLock(orderId)).taxSubmissionLock).toBeNull();
  expect(await (await readCard(company, orderId) as Response).json()).toEqual({ kind: "open", profileComplete: true, salesNote: null, blocking: "cancelled" });
});

test("refuses to issue without a complete fiscal profile and creates nothing", async () => {
  const company = await newCompany("PE", false);
  const orderId = await newOrder(company);
  const { response, body } = await issue(company, orderId, { expectedDigest: "x" });
  expect([response.status, body.error.code]).toEqual([409, "PROFILE_INCOMPLETE"]);
  expect((await admin.query(`SELECT count(*)::int AS n FROM "SaleDocument" WHERE "companyId" = $1`, [company.id])).rows[0].n).toBe(0);
  expect(fake.requests).toHaveLength(0);
});

test("a profile whose new series is not created at the provider refuses with TOKEN_REFUSED and keeps B001-124", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  await admin.query(`UPDATE "DocumentSeries" SET "providerCreated" = false WHERE "companyId" = $1 AND "kind" = 'consumer'`, [company.id]);
  const refused = await issue(company, orderId);
  expect([refused.response.status, refused.body.error.code]).toEqual([422, "TOKEN_REFUSED"]);
  expect(await row(refused.saleDocumentId)).toBeUndefined();
  expect(await nextNumber(company)).toBe(124);
  expect((await orderLock(orderId)).taxSubmissionLock).toBeNull();
  expect(fake.requests).toEqual([]);
  await admin.query(`UPDATE "DocumentSeries" SET "providerCreated" = true WHERE "companyId" = $1`, [company.id]);
  expect((await issue(company, orderId)).body).toMatchObject({ taxDocument: { number: 124, status: "queued" } });
});

test("a second issue of an order that has a document answers 409 ORDER_HAS_TAX_DOCUMENT, a rejected one included, and takes no number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const first = await issue(company, orderId);
  const again = await issue(company, orderId, { expectedDigest: "x" });
  expect([again.response.status, again.body.error.code]).toEqual([409, "ORDER_HAS_TAX_DOCUMENT"]);
  expect((await post(company, orderId, { intent: "preview", kind: "consumer" }) as Response).status).toBe(409);
  expect(await nextNumber(company)).toBe(125);
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [first.saleDocumentId]);
  await admin.query(`UPDATE "Order" SET "taxSubmissionLock" = NULL WHERE id = $1`, [orderId]);
  const rejected = await issue(company, orderId, { expectedDigest: "x" });
  expect([rejected.response.status, rejected.body.error.code]).toEqual([409, "ORDER_HAS_TAX_DOCUMENT"]);
  expect((await post(company, orderId, { intent: "preview", kind: "consumer" }) as Response).status).toBe(409);
  expect(await nextNumber(company)).toBe(125);
  expect(await (await readCard(company, orderId) as Response).json()).toMatchObject({ kind: "tax_document", taxDocument: { status: "rejected", rejection: { reason: "provider_rejected", afterIssue: false } } });
});

test("two simultaneous issues of one order, as a boleta and as a factura, create one document and advance the series once", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const before = (await nextNumber(company, "consumer")) + (await nextNumber(company, "business"));
  // Both previews first: a preview taken after the other issue committed answers 409 without a digest, which would make the issue a 400 for a missing digest.
  const consumerDigest = (await preview(company, orderId)).digest;
  const businessDigest = (await preview(company, orderId, "business")).digest;
  const [consumer, business] = await Promise.all([
    issue(company, orderId, { expectedDigest: consumerDigest }),
    issue(company, orderId, { expectedDigest: businessDigest, kind: "business", buyer: { taxId: "20100070970", legalName: "Cliente SAC", address: "" } }),
  ]);
  const outcomes = [consumer, business].map((attempt) => attempt.response.status).sort();
  expect(outcomes).toEqual([200, 409]);
  const refused = [consumer, business].find((attempt) => attempt.response.status === 409)!;
  expect(refused.body.error.code).toBe("ORDER_HAS_TAX_DOCUMENT");
  expect((await admin.query(`SELECT count(*)::int AS n FROM "SaleDocument" WHERE "orderId" = $1`, [orderId])).rows[0].n).toBe(1);
  expect((await nextNumber(company, "consumer")) + (await nextNumber(company, "business"))).toBe(before + 1);
});

test("two simultaneous requests with the same tax document id answer the same document", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const saleDocumentId = randomUUID();
  const { digest } = await preview(company, orderId);
  const send = () => post(company, orderId, { intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest }) as Promise<Response>;
  const responses = await Promise.all([send(), send()]);
  const bodies = await Promise.all(responses.map((response) => response.json() as Promise<Body>));
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  expect(bodies.map((body) => [body.taxDocument.status, body.taxDocument.number])).toEqual([["queued", 124], ["queued", 124]]);
  expect((await admin.query(`SELECT count(*)::int AS n FROM "SaleDocument" WHERE "orderId" = $1`, [orderId])).rows[0].n).toBe(1);
  expect(await nextNumber(company)).toBe(125);
});

test("two issues of different orders started together get B001-124 and B001-125", async () => {
  const company = await newCompany();
  const [a, b] = await Promise.all([newOrder(company), newOrder(company)]);
  const [first, second] = await Promise.all([issue(company, a), issue(company, b)]);
  expect([first.body.taxDocument.number, second.body.taxDocument.number].sort()).toEqual([124, 125]);
  expect(await nextNumber(company)).toBe(126);
});

test("changing the order's total between preview and issue answers ORDER_CHANGED with the new preview and stores nothing", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { digest } = await preview(company, orderId);
  await asSeller(company, async () => { await prisma.orderItem.updateMany({ where: { orderId }, data: { unitPrice: new Prisma.Decimal(90), subtotal: new Prisma.Decimal(90) } });
    await prisma.payment.updateMany({ where: { orderId }, data: { amount: new Prisma.Decimal(90) } });
    await prisma.order.update({ where: { id: orderId }, data: { total: new Prisma.Decimal(90), itemsTotal: new Prisma.Decimal(90) } }); });
  const saleDocumentId = randomUUID();
  const response = await post(company, orderId, { intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest }) as Response;
  const body = await response.json() as Body;
  expect([response.status, body.error.code, body.error.preview.totals.total]).toEqual([409, "ORDER_CHANGED", 90]);
  expect(await row(saleDocumentId)).toBeUndefined();
  expect(await nextNumber(company)).toBe(124);
});

test("issuing with a tax document id that exists in another company answers DOCUMENT_ID_CONFLICT", async () => {
  const mine = await newCompany();
  const other = await newCompany();
  const foreign = await newOrder(other);
  const stolen = await issue(other, foreign);
  const orderId = await newOrder(mine);
  const result = await issue(mine, orderId, { saleDocumentId: stolen.saleDocumentId });
  expect([result.response.status, result.body.error.code]).toEqual([409, "DOCUMENT_ID_CONFLICT"]);
  expect(await nextNumber(mine)).toBe(124);
  expect((await orderLock(orderId)).taxSubmissionLock).toBeNull();
});

test("the card of a queued document requested 24 hours ago is overdue, and a recent one is not", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { saleDocumentId } = await issue(company, orderId);
  expect(await (await readCard(company, orderId) as Response).json()).toMatchObject({ kind: "tax_document", taxDocument: { status: "queued", overdue: false } });
  await admin.query(`UPDATE "SaleDocument" SET "requestedAt" = now() - interval '24 hours' WHERE id = $1`, [saleDocumentId]);
  expect(await (await readCard(company, orderId) as Response).json()).toMatchObject({ kind: "tax_document", taxDocument: { status: "queued", overdue: true } });
});

test("a user of company A gets not found for company B's order, tax document and download", async () => {
  const a = await newCompany();
  const b = await newCompany();
  const orderB = await newOrder(b);
  const issued = await issue(b, orderB);
  expect((await readCard(a, orderB) as Response).status).toBe(404);
  expect((await post(a, orderB, { intent: "preview", kind: "consumer" }) as Response).status).toBe(404);
  expect((await post(a, orderB, { intent: "issue", saleDocumentId: randomUUID(), kind: "consumer", buyer: {}, expectedDigest: "x" }) as Response).status).toBe(404);
  expect((await download(a, orderB, issued.saleDocumentId, "xml")).status).toBe(404);
  expect((await download(a, orderB, issued.saleDocumentId, "pdf")).status).toBe(404);
});

test("a company outside Peru gets an unavailable card and not found elsewhere", async () => {
  const co = await newCompany("CO", false);
  const orderId = await newOrder(co);
  expect(await (await readCard(co, orderId) as Response).json()).toEqual({ kind: "unavailable" });
  expect((await post(co, orderId, { intent: "preview", kind: "consumer" }) as Response).status).toBe(404);
});

test("an invalid buyer answers 400 with its field issues and creates nothing", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { response, body } = await issue(company, orderId, { buyer: { documentType: "national_id", documentNumber: "123", name: "Ana" } });
  expect([response.status, body.error.code, body.error.issues]).toEqual([400, "INVALID_BUYER", [{ field: "documentNumber", rule: "format" }]]);
  expect(await nextNumber(company)).toBe(124);
});

test("the card read of an existing document loads neither the document nor the order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { saleDocumentId } = await issue(company, orderId);
  await settleAsIssued(admin, fake, saleDocumentId);
  // Break everything the cheap read must not touch: it still answers, so it never read (or validated) them.
  await admin.query(`UPDATE "TaxSubmission" SET provider = '{"broken":true}'::jsonb WHERE "saleDocumentId" = $1`, [saleDocumentId]);
  await admin.query(`UPDATE "SaleDocument" SET document = jsonb_build_object('buyer', document->'buyer') WHERE id = $1`, [saleDocumentId]);
  await admin.query(`UPDATE "Order" SET delivery = '{"broken":true}'::jsonb WHERE id = $1`, [orderId]);
  const card = await (await readCard(company, orderId) as Response).json();
  expect(card).toMatchObject({ kind: "tax_document", taxDocument: { status: "issued", series: "B001", buyer: { kind: "anonymous" } } });
});
