import { randomUUID } from "node:crypto";
import pg from "pg";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/receipt-db.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

// The routes read the invoicing environment once, when they load: point it at the fake the provider first.
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
process.env.INVOICING_SEND_TIMEOUT_MS = "700";
const { action, loader } = await import("@core/app/routes/order-receipt");
const { loader: fileLoader } = await import("@core/app/routes/order-receipt-file");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
type Body = { error: { code: string; message: string; issues?: unknown; preview: { totals: { total: number } } }; receipt: { number: number; status: string }; [key: string]: unknown };
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => action({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/receipt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
const readCard = (company: Company, orderId: string) => asSeller(company, () => loader({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/receipt`) } as unknown as LoaderFunctionArgs));
const download = (company: Company, orderId: string, receiptId: string, file: string) => asSeller(company, async () => {
  try { return await fileLoader({ context: contextOf(company), params: { orderId, receiptId, file }, request: new Request("http://localhost/x") } as unknown as LoaderFunctionArgs); }
  catch (thrown) { if (thrown instanceof Response) return thrown; throw thrown; }
});
const preview = async (company: Company, orderId: string, receiptKind = "consumer") => (await post(company, orderId, { intent: "preview", receiptKind }) as Response).json() as Promise<{ digest: string }>;
async function issue(company: Company, orderId: string, overrides: Record<string, unknown> = {}) {
  const { digest } = await preview(company, orderId, (overrides.receiptKind as string | undefined) ?? "consumer");
  const receiptId = (overrides.receiptId as string | undefined) ?? randomUUID();
  const response = await post(company, orderId, { intent: "issue", receiptId, receiptKind: "consumer", buyer: {}, expectedDigest: digest, ...overrides }) as Response;
  return { receiptId, response, body: await response.json() as Body };
}
const row = async (receiptId: string) => (await admin.query(`SELECT * FROM "ElectronicReceipt" WHERE id = $1`, [receiptId])).rows[0];
const orderLock = async (orderId: string) => (await admin.query(`SELECT "receiptLock", total FROM "Order" WHERE id = $1`, [orderId])).rows[0];
const nextNumber = async (company: Company, type = "consumer") => Number((await admin.query(`SELECT "nextNumber" FROM "ReceiptSeries" WHERE "companyId" = $1 AND "receiptKind" = $2`, [company.id, type])).rows[0].nextNumber);

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; });
afterAll(async () => { await cleanupCompanies(); await admin.end(); await fake.close(); });

test("issues a boleta for a paid order of S/ 89.00, stores its XML and the order is locked", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { receiptId, response, body } = await issue(company, orderId);
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ kind: "attempt", receipt: { status: "issued", series: "B001", number: 124, totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: { kind: "pending" } } });
  const stored = await row(receiptId);
  expect(stored).toMatchObject({ status: "issued", series: "B001", amountsCheck: "matches", taxAuthorityStatus: "pending", taxAuthorityCode: "01" });
  expect(Number(stored.number)).toBe(124);
  expect([Number(stored.taxableAmount), Number(stored.taxAmount), Number(stored.totalAmount)]).toEqual([75.42, 13.58, 89]);
  expect(stored.provider).toMatchObject({ hash: "hash-B001-124", qr: "qr-B001-124", files: { pdf: expect.stringContaining("B001-124.pdf") } });
  expect(stored.document.issuer).toEqual({ taxId: "20601234567", legalName: "Kira Store SAC", establishmentCode: "0000" });
  expect(stored.xmlStoredAt).not.toBeNull();
  expect((await admin.query(`SELECT content FROM "ElectronicReceiptXml" WHERE "receiptId" = $1`, [receiptId])).rows[0].content).toContain("B001-124");
  expect(await orderLock(orderId)).toMatchObject({ receiptLock: { receiptId, status: "issued" }, total: "89.00" });
  expect(fake.requests[0]?.authorization).toBe(`Bearer ${sentinel}`);
  expect(JSON.stringify(body)).not.toMatch(/hash-B001|qr-B001|files\/|amountsCheck/);
});

test("when the XML carries a base one cent different, the stored base and IGV are the XML's and the total is unchanged", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.xml = { kind: "xml", taxableDelta: 1 };
  const { receiptId } = await issue(company, orderId);
  const stored = await row(receiptId);
  expect(stored.amountsCheck).toBe("tax_adjusted");
  expect([Number(stored.taxableAmount), Number(stored.taxAmount), Number(stored.totalAmount)]).toEqual([75.43, 13.57, 89]);
});

test("Descargar XML serves the stored copy after the provider's XML link stops answering, and the PDF streams from the provider without exposing links", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { receiptId } = await issue(company, orderId);
  fake.script.xml = "missing";
  const xml = await download(company, orderId, receiptId, "xml");
  expect(xml.status).toBe(200);
  expect(xml.headers.get("content-disposition")).toBe('attachment; filename="B001-124.xml"');
  expect(await xml.text()).toContain("B001-124");
  const pdf = await download(company, orderId, receiptId, "pdf");
  expect(pdf.status).toBe(200);
  expect(pdf.headers.get("content-disposition")).toBe('attachment; filename="B001-124.pdf"');
  expect(pdf.headers.get("cache-control")).toBe("no-store");
  expect(await pdf.text()).toContain("%PDF-1.4 fake B001-124");
  expect((await download(company, orderId, receiptId, "zip")).status).toBe(404);
});

test("the XML fetched on demand when the first fetch failed is stored once and Descargar XML serves it", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.xml = "missing";
  const { receiptId, body } = await issue(company, orderId);
  expect(body).toMatchObject({ receipt: { status: "issued" } });
  const stored = await row(receiptId);
  expect(stored.xmlStoredAt).toBeNull();
  expect(new Date(stored.nextCheckAt).getTime() - new Date(stored.issuedAt).getTime()).toBe(5 * 60_000);
  fake.script.xml = "ok";
  expect((await download(company, orderId, receiptId, "xml")).status).toBe(200);
  expect((await row(receiptId)).xmlStoredAt).not.toBeNull();
});

test("issues a boleta for an order with S/ 50.00 of S/ 89.00 confirmed: payments do not block", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { paid: 50 });
  expect((await post(company, orderId, { intent: "preview", receiptKind: "consumer" }) as Response).status).toBe(200);
  const { receiptId, response, body } = await issue(company, orderId);
  expect(response.status).toBe(200);
  expect(body).toMatchObject({ kind: "attempt", receipt: { status: "issued", totals: { total: 89 } } });
  expect(await orderLock(orderId)).toMatchObject({ receiptLock: { receiptId, status: "issued" } });
  expect(fake.requests.length).toBeGreaterThan(0);
});

test("issues for an order with undefined delivery", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { delivery: false });
  const { response, body } = await issue(company, orderId);
  expect([response.status, body]).toMatchObject([200, { kind: "attempt", receipt: { status: "issued", totals: { total: 89 } } }]);
});

test("receipt has no delivery line and assistants report zero delivery charge for a delivery without price", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { delivery: "unpriced" });
  const { response, body } = await issue(company, orderId);
  expect([response.status, body]).toMatchObject([200, { kind: "attempt", receipt: { status: "issued", totals: { total: 89 } } }]);
  expect(JSON.stringify(body)).not.toMatch(/Entrega|env[ií]o/i);
});

test("issues for a cancelled order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { cancelled: true });
  const { response, body } = await issue(company, orderId);
  expect([response.status, body]).toMatchObject([200, { kind: "attempt", receipt: { status: "issued" } }]);
});

test("refuses to issue without a complete fiscal profile and creates nothing", async () => {
  const company = await newCompany("PE", false);
  const orderId = await newOrder(company);
  const { response, body } = await issue(company, orderId, { expectedDigest: "x" });
  expect([response.status, body.error.code]).toEqual([409, "PROFILE_INCOMPLETE"]);
  expect((await admin.query(`SELECT count(*)::int AS n FROM "ElectronicReceipt" WHERE "companyId" = $1`, [company.id])).rows[0].n).toBe(0);
  expect(fake.requests).toHaveLength(0);
});

test("a refused token keeps no attempt and the next issue uses B001-124", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.token = "another-token";
  const refused = await issue(company, orderId);
  expect([refused.response.status, refused.body.error.code]).toEqual([422, "TOKEN_REFUSED"]);
  expect(await row(refused.receiptId)).toBeUndefined();
  expect(await nextNumber(company)).toBe(124);
  expect((await orderLock(orderId)).receiptLock).toBeNull();
  fake.script.token = sentinel;
  expect((await issue(company, orderId)).body).toMatchObject({ receipt: { number: 124, status: "issued" } });
});

test("a profile whose new series is not created at the provider refuses with TOKEN_REFUSED and keeps B001-124", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  await admin.query(`UPDATE "ReceiptSeries" SET "providerCreated" = false WHERE "companyId" = $1 AND "receiptKind" = 'consumer'`, [company.id]);
  const refused = await issue(company, orderId);
  expect([refused.response.status, refused.body.error.code]).toEqual([422, "TOKEN_REFUSED"]);
  expect(await row(refused.receiptId)).toBeUndefined();
  expect(await nextNumber(company)).toBe(124);
  expect((await orderLock(orderId)).receiptLock).toBeNull();
  expect(fake.requests).toEqual([]);
  await admin.query(`UPDATE "ReceiptSeries" SET "providerCreated" = true WHERE "companyId" = $1`, [company.id]);
  expect((await issue(company, orderId)).body).toMatchObject({ receipt: { number: 124, status: "issued" } });
});

test("a provider answer lost at the deadline leaves B001-125 unconfirmed, the order locked and a second issue refused", async () => {
  const company = await newCompany();
  await newOrder(company);
  const first = await newOrder(company);
  expect((await issue(company, first)).body.receipt.number).toBe(124);
  const orderId = await newOrder(company);
  fake.script.documentos = () => ({ kind: "hang" });
  const started = Date.now();
  const lost = await issue(company, orderId);
  expect(Date.now() - started).toBeLessThan(28_000);
  expect(lost.body).toMatchObject({ kind: "attempt", receipt: { status: "unconfirmed", number: 125, checksStopped: false } });
  const stored = await row(lost.receiptId);
  expect(new Date(stored.nextCheckAt).getTime() - new Date(stored.unconfirmedAt).getTime()).toBe(5 * 60_000);
  expect((await orderLock(orderId)).receiptLock).toEqual({ receiptId: lost.receiptId, status: "in_doubt" });
  const again = await issue(company, orderId, { expectedDigest: "x" });
  expect([again.response.status, again.body.error.code]).toEqual([409, "RECEIPT_ALREADY_LIVE"]);
  expect((await (await readCard(company, orderId) as Response).json())).toMatchObject({ kind: "attempt", receipt: { status: "unconfirmed" } });
});

test("two issues of different orders started together get B001-124 and B001-125", async () => {
  const company = await newCompany();
  const [a, b] = await Promise.all([newOrder(company), newOrder(company)]);
  const [first, second] = await Promise.all([issue(company, a), issue(company, b)]);
  expect([first.body.receipt.number, second.body.receipt.number].sort()).toEqual([124, 125]);
  expect(await nextNumber(company)).toBe(126);
});

test("changing the order's total between preview and issue answers ORDER_CHANGED with the new preview and stores nothing", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { digest } = await preview(company, orderId);
  await asSeller(company, async () => { await prisma.orderItem.updateMany({ where: { orderId }, data: { unitPrice: new Prisma.Decimal(90), subtotal: new Prisma.Decimal(90) } });
    await prisma.payment.updateMany({ where: { orderId }, data: { amount: new Prisma.Decimal(90) } });
    await prisma.order.update({ where: { id: orderId }, data: { total: new Prisma.Decimal(90), itemsTotal: new Prisma.Decimal(90) } }); });
  const receiptId = randomUUID();
  const response = await post(company, orderId, { intent: "issue", receiptId, receiptKind: "consumer", buyer: {}, expectedDigest: digest }) as Response;
  const body = await response.json() as Body;
  expect([response.status, body.error.code, body.error.preview.totals.total]).toEqual([409, "ORDER_CHANGED", 90]);
  expect(await row(receiptId)).toBeUndefined();
  expect(await nextNumber(company)).toBe(124);
});

test("a factura rejected for its RUC stores the message and issuing again uses F001-2", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.documentos = () => ({ kind: "failure", mensaje: "El RUC del cliente no existe" });
  const buyer = { taxId: "20100070970", legalName: "Cliente SAC", address: "" };
  const rejected = await issue(company, orderId, { receiptKind: "business", buyer });
  expect(rejected.body).toMatchObject({ receipt: { status: "rejected", rejection: { reason: "provider_rejected", providerMessage: "El RUC del cliente no existe" } }, canIssueAgain: true });
  expect((await orderLock(orderId)).receiptLock).toBeNull();
  fake.script.documentos = () => ({ kind: "success" });
  const again = await issue(company, orderId, { receiptKind: "business", buyer });
  expect(again.body).toMatchObject({ receipt: { status: "issued", series: "F001", number: 2 } });
});

test("a Tx2 that cannot take the order lock leaves the receipt pending and answers inside 28 seconds", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const holder = new pg.Client({ connectionString: adminUrl });
  await holder.connect();
  try {
    fake.script.documentos = async () => {
      await holder.query("BEGIN");
      await holder.query(`SELECT id FROM "Order" WHERE id = $1 FOR UPDATE`, [orderId]);
      return { kind: "success" };
    };
    const started = Date.now();
    const result = await issue(company, orderId);
    expect(Date.now() - started).toBeLessThan(28_000);
    expect(result.body).toMatchObject({ receipt: { status: "pending", number: 124 } });
    expect((await row(result.receiptId)).status).toBe("pending");
    expect((await orderLock(orderId)).receiptLock).toMatchObject({ status: "in_doubt" });
  } finally { await holder.query("ROLLBACK").catch(() => undefined); await holder.end(); }
});

test("issuing with a receipt id that exists in another company answers RECEIPT_ID_CONFLICT", async () => {
  const mine = await newCompany();
  const other = await newCompany();
  const foreign = await newOrder(other);
  const stolen = await issue(other, foreign);
  const orderId = await newOrder(mine);
  const result = await issue(mine, orderId, { receiptId: stolen.receiptId });
  expect([result.response.status, result.body.error.code]).toEqual([409, "RECEIPT_ID_CONFLICT"]);
  expect(await nextNumber(mine)).toBe(124);
  expect((await orderLock(orderId)).receiptLock).toBeNull();
});

test("a user of company A gets not found for company B's order, receipt and download", async () => {
  const a = await newCompany();
  const b = await newCompany();
  const orderB = await newOrder(b);
  const issued = await issue(b, orderB);
  expect((await readCard(a, orderB) as Response).status).toBe(404);
  expect((await post(a, orderB, { intent: "preview", receiptKind: "consumer" }) as Response).status).toBe(404);
  expect((await post(a, orderB, { intent: "issue", receiptId: randomUUID(), receiptKind: "consumer", buyer: {}, expectedDigest: "x" }) as Response).status).toBe(404);
  expect((await download(a, orderB, issued.receiptId, "xml")).status).toBe(404);
  expect((await download(a, orderB, issued.receiptId, "pdf")).status).toBe(404);
});

test("a company outside Peru gets an unavailable card and not found elsewhere", async () => {
  const co = await newCompany("CO", false);
  const orderId = await newOrder(co);
  expect(await (await readCard(co, orderId) as Response).json()).toEqual({ kind: "unavailable" });
  expect((await post(co, orderId, { intent: "preview", receiptKind: "consumer" }) as Response).status).toBe(404);
});

test("an invalid buyer answers 400 with its field issues and creates nothing", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { response, body } = await issue(company, orderId, { buyer: { documentType: "national_id", documentNumber: "123", name: "Ana" } });
  expect([response.status, body.error.code, body.error.issues]).toEqual([400, "INVALID_BUYER", [{ field: "documentNumber", rule: "format" }]]);
  expect(await nextNumber(company)).toBe(124);
});

test("the card read of a live receipt loads neither the document nor the order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const { receiptId } = await issue(company, orderId);
  // Break everything the cheap read must not touch: it still answers, so it never read (or validated) them.
  await admin.query(`UPDATE "ElectronicReceipt" SET provider = '{"broken":true}'::jsonb, document = jsonb_build_object('buyer', document->'buyer') WHERE id = $1`, [receiptId]);
  await admin.query(`UPDATE "Order" SET delivery = '{"broken":true}'::jsonb WHERE id = $1`, [orderId]);
  const card = await (await readCard(company, orderId) as Response).json();
  expect(card).toMatchObject({ kind: "attempt", receipt: { status: "issued", series: "B001", buyer: { kind: "anonymous" } }, blocking: null });
});
