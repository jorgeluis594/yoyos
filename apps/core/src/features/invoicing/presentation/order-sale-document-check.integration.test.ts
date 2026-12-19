import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { settleAsIssued } from "@core/src/features/invoicing/infrastructure/tax-submission-settle.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs } from "react-router";

// The routes read the invoicing environment once, when they load: point it at the fake the provider first.
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { action: saleDocumentAction } = await import("@core/app/routes/order-sale-documents");
const { action: checkAction } = await import("@core/app/routes/order-sale-documents-check");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
type Body = { error: { code: string }; kind: string; taxDocument: { status: string; number: number; series: string; rejection: { reason: string } | null; taxAuthority: { kind: string } | null; overdue: boolean } };
const request = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId }, request: request(`/orders/${orderId}/sale-documents`, body) } as unknown as ActionFunctionArgs));
const check = (company: Company, orderId: string, body: unknown) => asSeller(company, () => checkAction({ context: contextOf(company), params: { orderId }, request: request(`/orders/${orderId}/sale-documents/check`, body) } as unknown as ActionFunctionArgs));
async function issue(company: Company, orderId: string, overrides: Record<string, unknown> = {}) {
  const type = (overrides.kind as string | undefined) ?? "consumer";
  const { digest } = await (await post(company, orderId, { intent: "preview", kind: type }) as Response).json() as { digest: string };
  const saleDocumentId = randomUUID();
  const response = await post(company, orderId, { intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest, ...overrides }) as Response;
  return { saleDocumentId, response, body: await response.json() as Body };
}
const checked = async (company: Company, orderId: string, saleDocumentId: string) => { const response = await check(company, orderId, { saleDocumentId }) as Response; return { status: response.status, body: await response.json() as Body }; };
const row = async (saleDocumentId: string) => (await admin.query(`SELECT d.id, d."orderId", d.kind, d.series, d.number, d."requestedAt", d."taxableAmount", d."taxAmount", d."totalAmount", d."pdfSource", s.* FROM "SaleDocument" d LEFT JOIN "TaxSubmission" s ON s."saleDocumentId" = d.id WHERE d.id = $1`, [saleDocumentId])).rows[0];
const orderLock = async (orderId: string) => (await admin.query(`SELECT "taxSubmissionLock" FROM "Order" WHERE id = $1`, [orderId])).rows[0].taxSubmissionLock;
/** A document whose send may have reached the provider, as a legacy `pending` one is after the migration: «sin confirmar» and due for a lookup. */
async function makeUnconfirmed(saleDocumentId: string) {
  await admin.query(`UPDATE "TaxSubmission" s SET status = 'unconfirmed', "unconfirmedAt" = now() - interval '10 minutes', "lastSentAt" = d."requestedAt", "nextCheckAt" = now() - interval '1 second' FROM "SaleDocument" d WHERE d.id = s."saleDocumentId" AND s."saleDocumentId" = $1`, [saleDocumentId]);
}
/** The provider accepted the document but its answer never arrived: it exists in the fake, the row is still «sin confirmar». */
const registerAtProvider = async (saleDocumentId: string) => {
  const { rows } = await admin.query(`SELECT series, number, "totalAmount" FROM "SaleDocument" WHERE id = $1`, [saleDocumentId]);
  const { series, number, totalAmount } = rows[0] as { series: string; number: string; totalAmount: string };
  fake.documents.set(`${series}-${number}`, { serie: series, numero: String(number), items: [{ cantidad: 1, precio_unitario: Number(totalAmount) }], totales: { total_venta: Number(totalAmount) } });
};

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; });
afterAll(async () => { await cleanupCompanies(); await admin.end(); await fake.close(); });

test("Comprobar ahora finds an unconfirmed document issued with its XML", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const lost = await issue(company, orderId);
  expect(lost.body.taxDocument).toMatchObject({ status: "queued", number: 124 });
  await makeUnconfirmed(lost.saleDocumentId);
  await registerAtProvider(lost.saleDocumentId);
  const result = await checked(company, orderId, lost.saleDocumentId);
  expect(result).toMatchObject({ status: 200, body: { kind: "tax_document", taxDocument: { status: "issued", number: 124, taxAuthority: { kind: "pending" } } } });
  const stored = await row(lost.saleDocumentId);
  expect(stored).toMatchObject({ status: "issued", checkClaimedUntil: null });
  expect(stored.provider.files.xml).toContain("B001-124.xml");
  expect(stored.xmlStoredAt).not.toBeNull();
  expect((await admin.query(`SELECT count(*)::int AS n FROM "TaxSubmissionXml" WHERE "saleDocumentId" = $1`, [lost.saleDocumentId])).rows[0].n).toBe(1);
  expect(await orderLock(orderId)).toEqual({ saleDocumentId: lost.saleDocumentId, status: "issued" });
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(1);
});

test("Comprobar ahora that cannot reach the provider keeps the tax document unconfirmed", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const lost = await issue(company, orderId);
  await makeUnconfirmed(lost.saleDocumentId);
  fake.script.consulta = () => ({ kind: "status", status: 502 });
  const result = await checked(company, orderId, lost.saleDocumentId);
  expect([result.status, result.body.error.code]).toEqual([503, "CHECK_INCONCLUSIVE"]);
  const stored = await row(lost.saleDocumentId);
  expect(stored).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  expect(new Date(stored.nextCheckAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
});

test("Comprobar ahora on a queued document answers NOTHING_TO_CHECK and looks nothing up", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const queued = await issue(company, orderId);
  const result = await checked(company, orderId, queued.saleDocumentId);
  expect([result.status, result.body.error.code]).toEqual([409, "NOTHING_TO_CHECK"]);
  expect(fake.requests).toEqual([]);
  expect(await row(queued.saleDocumentId)).toMatchObject({ status: "queued", checkClaimedUntil: null });
});

test("the tax authority rejecting an issued factura releases the order, and the order keeps its one document", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const buyer = { taxId: "20100070970", legalName: "Cliente SAC", address: "" };
  const first = await issue(company, orderId, { kind: "business", buyer });
  expect(first.body.taxDocument).toMatchObject({ status: "queued", series: "F001", number: 1 });
  await settleAsIssued(admin, fake, first.saleDocumentId);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO POR SUNAT" });
  const result = await checked(company, orderId, first.saleDocumentId);
  expect(result.body).toMatchObject({ taxDocument: { status: "rejected", rejection: { reason: "tax_authority_rejected", providerMessage: "RECHAZADO POR SUNAT", afterIssue: true } } });
  expect(await orderLock(orderId)).toBeNull();
  expect((await row(first.saleDocumentId)).issuedAt).not.toBeNull();
  const again = await issue(company, orderId, { kind: "business", buyer, expectedDigest: "x" });
  expect([again.response.status, again.body.error.code]).toEqual([409, "ORDER_HAS_TAX_DOCUMENT"]);
});

test("two Comprobar ahora at once look the tax document up once and the other answers CHECK_IN_PROGRESS", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const lost = await issue(company, orderId);
  await makeUnconfirmed(lost.saleDocumentId);
  await registerAtProvider(lost.saleDocumentId);
  fake.script.consultaDelayMs = 300;
  const both = await Promise.all([checked(company, orderId, lost.saleDocumentId), checked(company, orderId, lost.saleDocumentId)]);
  expect(both.map((result) => result.status).sort()).toEqual([200, 409]);
  expect(both.find((result) => result.status === 409)?.body.error.code).toBe("CHECK_IN_PROGRESS");
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(1);
});

test("a rejected tax document needs no check", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const rejected = await issue(company, orderId);
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [rejected.saleDocumentId]);
  const result = await checked(company, orderId, rejected.saleDocumentId);
  expect([result.status, result.body.error.code]).toEqual([409, "NOTHING_TO_CHECK"]);
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(0);
});

test("a user of company A gets not found for company B's tax document, and another order's tax document is not found either", async () => {
  const a = await newCompany();
  const b = await newCompany();
  const orderB = await newOrder(b);
  const issued = await issue(b, orderB);
  expect((await checked(a, orderB, issued.saleDocumentId)).status).toBe(404);
  const otherOrder = await newOrder(b);
  expect((await checked(b, otherOrder, issued.saleDocumentId)).body.error.code).toBe("SALE_DOCUMENT_NOT_FOUND");
  expect((await check(b, orderB, { saleDocumentId: "not-a-uuid" }) as Response).status).toBe(400);
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(0);
});

test("a company outside Peru gets not found for the check", async () => {
  const company = await newCompany("CO", false);
  const orderId = await newOrder(company);
  const response = await check(company, orderId, { saleDocumentId: randomUUID() }) as Response;
  expect([response.status, (await response.json() as Body).error.code]).toEqual([404, "INVOICING_UNAVAILABLE"]);
});
