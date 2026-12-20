import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

const { action: saleDocumentAction, loader: cardLoader } = await import("@core/app/routes/order-sale-documents");
const { action } = await import("@core/app/routes/order-sales-note");
const { loader: fileLoader } = await import("@core/app/routes/order-sale-documents-file");
const { saleDocuments } = await import("@core/src/features/invoicing/sale-document-composition");
const { listCompaniesWithDueChecks } = await import("@core/src/features/invoicing/infrastructure/tax-submission-checks-repository");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
type Json = { error?: { code: string; message: string; preview?: { total: number; series: string } }; salesNote?: { id: string; series: string; number: number }; [key: string]: unknown };

const postNote = (company: Company, orderId: string, body: unknown) => asSeller(company, () => action({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/sales-note`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
const postTax = (company: Company, orderId: string, body: unknown) => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
const readCard = async (company: Company, orderId: string) => (await asSeller(company, () => cardLoader({ context: contextOf(company), params: { orderId }, request: new Request("http://localhost/x") } as unknown as LoaderFunctionArgs)) as Response);
const download = (company: Company, orderId: string, documentId: string, file: string) => asSeller(company, async () => {
  try { return await fileLoader({ context: contextOf(company), params: { orderId, documentId, file }, request: new Request("http://localhost/x") } as unknown as LoaderFunctionArgs); }
  catch (thrown) { if (thrown instanceof Response) return thrown; throw thrown; }
});
const previewNote = async (company: Company, orderId: string) => await (await postNote(company, orderId, { intent: "preview" }) as Response).json() as { digest: string; series: string; total: number };
async function issueNote(company: Company, orderId: string, overrides: Record<string, unknown> = {}) {
  // A repeat of the same dialog attempt carries the digest of its own preview: the order already has the note, so it is not previewed again.
  const digest = (overrides.expectedDigest as string | undefined) ?? (await previewNote(company, orderId)).digest;
  const documentId = (overrides.documentId as string | undefined) ?? randomUUID();
  const response = await postNote(company, orderId, { intent: "issue", documentId, customerName: "Carla Ríos", expectedDigest: digest, ...overrides }) as Response;
  return { documentId, response, body: await response.json() as Json, digest };
}
const noteCount = async (orderId: string) => Number((await admin.query(`SELECT count(*) FROM "SaleDocument" WHERE "orderId" = $1 AND kind = 'sales_note'`, [orderId])).rows[0].count);
const seriesRow = async (company: Company) => (await admin.query(`SELECT series, "nextNumber" FROM "DocumentSeries" WHERE "companyId" = $1 AND kind = 'sales_note'`, [company.id])).rows[0] as { series: string; nextNumber: string } | undefined;

beforeAll(async () => { await admin.connect(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); });

test("issues the first sales note of a company without a fiscal profile as NV01-1 with the company name and creates the series lazily", async () => {
  const company = await newCompany("PE", false);
  const orderId = await newOrder(company);
  expect(await seriesRow(company)).toBeUndefined();
  expect(await previewNote(company, orderId)).toMatchObject({ series: "NV01", total: 89 });
  expect(await seriesRow(company)).toBeUndefined();
  const { documentId, response, body } = await issueNote(company, orderId);
  expect(response.status).toBe(200);
  expect(body).toEqual({ salesNote: { id: documentId, series: "NV01", number: 1 } });
  expect(await seriesRow(company)).toMatchObject({ series: "NV01", nextNumber: "2" });
  const stored = (await admin.query(`SELECT document, "taxableAmount", "taxAmount", "totalAmount", "pdfSource" FROM "SaleDocument" WHERE id = $1`, [documentId])).rows[0];
  expect(stored).toMatchObject({ taxableAmount: null, taxAmount: null, pdfSource: "own", document: { issuer: { kind: "company", name: "TaxSubmissions test" }, customerName: "Carla Ríos", total: { amount: 89 } } });
});

test("a sales note has no submission, never sets the order's submission lock and never appears in the due checks", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { documentId } = await issueNote(company, orderId);
  expect(Number((await admin.query(`SELECT count(*) FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [documentId])).rows[0].count)).toBe(0);
  expect((await admin.query(`SELECT "taxSubmissionLock" FROM "Order" WHERE id = $1`, [orderId])).rows[0].taxSubmissionLock).toBeNull();
  const due = await listCompaniesWithDueChecks(new Date(Date.now() + 86_400_000));
  expect(due.success && due.data).not.toContain(company.id);
});

test("two simultaneous sales notes on one order give one note and ORDER_HAS_SALES_NOTE without taking a number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { digest } = await previewNote(company, orderId);
  const attempts = await Promise.all([randomUUID(), randomUUID()].map(async (documentId) => {
    const response = await postNote(company, orderId, { intent: "issue", documentId, customerName: "", expectedDigest: digest }) as Response;
    return { status: response.status, body: await response.json() as Json };
  }));
  expect(attempts.map((attempt) => attempt.status).sort()).toEqual([200, 409]);
  expect(attempts.find((attempt) => attempt.status === 409)?.body.error?.code).toBe("ORDER_HAS_SALES_NOTE");
  expect(await noteCount(orderId)).toBe(1);
  expect(await seriesRow(company)).toMatchObject({ nextNumber: "2" });
  const next = await issueNote(company, await newOrder(company));
  expect(next.body.salesNote?.number).toBe(2);
});

test("repeating the same dialog attempt returns the stored note and never takes another number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const first = await issueNote(company, orderId);
  const again = await issueNote(company, orderId, { documentId: first.documentId, customerName: "Otra persona", expectedDigest: first.digest });
  expect(again.body).toEqual(first.body);
  expect(await seriesRow(company)).toMatchObject({ nextNumber: "2" });
});

test("a boleta can be issued on an order that has a sales note, and a sales note is then refused", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const note = await issueNote(company, orderId);
  const preview = await (await postTax(company, orderId, { intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
  const issued = await postTax(company, orderId, { intent: "issue", saleDocumentId: randomUUID(), kind: "consumer", buyer: {}, expectedDigest: preview.digest }) as Response;
  expect(issued.status).toBe(200);
  expect(await issued.json()).toMatchObject({ kind: "tax_document", taxDocument: { series: "B001", number: 124 }, salesNote: { id: note.documentId, series: "NV01", number: 1 } });
  const refused = await postNote(company, orderId, { intent: "preview" }) as Response;
  expect(refused.status).toBe(409);
  expect((await refused.json() as Json).error?.code).toBe("ORDER_HAS_SALES_NOTE");
});

test("a sales note is refused on an order with a boleta, with the order's reason and without a number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const preview = await (await postTax(company, orderId, { intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
  await postTax(company, orderId, { intent: "issue", saleDocumentId: randomUUID(), kind: "consumer", buyer: {}, expectedDigest: preview.digest });
  const refused = await postNote(company, orderId, { intent: "issue", documentId: randomUUID(), customerName: "", expectedDigest: "x" }) as Response;
  expect(refused.status).toBe(409);
  expect((await refused.json() as Json).error?.code).toBe("ORDER_HAS_TAX_DOCUMENT");
  expect(await seriesRow(company)).toBeUndefined();
  const cancelled = await newOrder(company, { cancelled: true });
  expect(((await (await postNote(company, cancelled, { intent: "preview" }) as Response).json()) as Json).error?.code).toBe("ORDER_CANCELLED");
});

test("a changed order answers ORDER_CHANGED with the fresh preview and takes no number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { digest } = await previewNote(company, orderId);
  await admin.query(`UPDATE "Order" SET total = 99, "itemsTotal" = 99 WHERE id = $1`, [orderId]);
  await admin.query(`UPDATE "OrderItem" SET "unitPrice" = 99, subtotal = 99 WHERE "orderId" = $1`, [orderId]);
  const response = await postNote(company, orderId, { intent: "issue", documentId: randomUUID(), customerName: "", expectedDigest: digest }) as Response;
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: "ORDER_CHANGED", preview: { total: 99, series: "NV01" } } });
  expect(await seriesRow(company)).toBeUndefined();
});

test("issuing a sales note answers the note and its PDF downloads with the same bytes after the order and the company name change", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { documentId } = await issueNote(company, orderId, { customerName: "Carla Ríos" });
  const drawn = async () => download(company, orderId, documentId, "pdf");
  const first = await drawn();
  expect(first.status).toBe(200);
  expect(first.headers.get("content-type")).toBe("application/pdf");
  expect(first.headers.get("content-disposition")).toBe('attachment; filename="NV01-1.pdf"');
  expect(first.headers.get("cache-control")).toBe("no-store");
  const before = Buffer.from(await first.arrayBuffer());
  expect(before.subarray(0, 5).toString()).toBe("%PDF-");
  await admin.query(`UPDATE "Company" SET name = 'Otro nombre SAC' WHERE id = $1`, [company.id]);
  await admin.query(`UPDATE "FiscalProfile" SET "legalName" = 'Otra Razón SAC', address = 'Jr. Nuevo 1' WHERE "companyId" = $1`, [company.id]);
  await admin.query(`UPDATE "Order" SET total = 120, "itemsTotal" = 120 WHERE id = $1`, [orderId]);
  await admin.query(`UPDATE "OrderItem" SET "productName" = 'Otro producto', "unitPrice" = 120, subtotal = 120 WHERE "orderId" = $1`, [orderId]);
  expect(Buffer.compare(before, Buffer.from(await (await drawn()).arrayBuffer()))).toBe(0);
});

test("the sales note prints on a cancelled order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { documentId } = await issueNote(company, orderId);
  await admin.query(`UPDATE "Order" SET cancelled = true, "cancelledAt" = now() WHERE id = $1`, [orderId]);
  expect((await download(company, orderId, documentId, "pdf")).status).toBe(200);
});

test("the download route answers not found for a sales note of another company or another order, and for its XML", async () => {
  const company = await newCompany();
  const other = await newCompany();
  const orderId = await newOrder(company);
  const { documentId } = await issueNote(company, orderId);
  expect((await download(other, orderId, documentId, "pdf")).status).toBe(404);
  expect((await download(company, await newOrder(company), documentId, "pdf")).status).toBe(404);
  expect((await download(company, orderId, documentId, "xml")).status).toBe(404);
  expect((await download(company, orderId, randomUUID(), "pdf")).status).toBe(404);
});

test("the card route answers open with the sales note when the order has no boleta or factura, and a company without a profile has profileComplete false", async () => {
  const company = await newCompany("PE", false);
  const orderId = await newOrder(company);
  expect(await (await readCard(company, orderId)).json()).toEqual({ kind: "open", profileComplete: false, salesNote: null, blocking: null });
  const { documentId } = await issueNote(company, orderId);
  expect(await (await readCard(company, orderId)).json()).toEqual({ kind: "open", profileComplete: false, salesNote: { id: documentId, series: "NV01", number: 1 }, blocking: null });
  const read = await asSeller(company, () => saleDocuments.readSaleDocumentCard({ companyId: company.id, userId: company.sellerId, country: "PE" }, orderId as never));
  expect(read.success && read.data.kind).toBe("open");
});

test("a sales note of another company's order, a company outside Peru and a malformed request are refused", async () => {
  const a = await newCompany();
  const b = await newCompany();
  const co = await newCompany("CO", false);
  const orderB = await newOrder(b);
  expect((await postNote(a, orderB, { intent: "preview" }) as Response).status).toBe(404);
  expect((await postNote(a, orderB, { intent: "issue", documentId: randomUUID(), customerName: "", expectedDigest: "x" }) as Response).status).toBe(404);
  expect((await postNote(co, await newOrder(co), { intent: "preview" }) as Response).status).toBe(404);
  expect((await postNote(a, orderB, { intent: "issue", documentId: "no", customerName: "", expectedDigest: "x" }) as Response).status).toBe(400);
  const long = await postNote(b, orderB, { intent: "issue", documentId: randomUUID(), customerName: "a".repeat(201), expectedDigest: "x" }) as Response;
  expect(long.status).toBe(400);
  expect(((await long.json()) as Json).error?.code).toBe("INVALID_CUSTOMER");
});
