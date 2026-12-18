import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/receipt-db.integration";
import { settleAsIssued } from "@core/src/features/invoicing/infrastructure/receipt-settle.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs } from "react-router";

// The routes read the invoicing environment once, when they load: point it at the fake the provider first.
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { action: receiptAction } = await import("@core/app/routes/order-receipt");
const { action: checkAction } = await import("@core/app/routes/order-receipt-check");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
type Body = { error: { code: string }; kind: string; receipt: { status: string; number: number; series: string; rejection: { reason: string } | null; taxAuthority: { kind: string } | null; overdue: boolean } };
const request = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => receiptAction({ context: contextOf(company), params: { orderId }, request: request(`/orders/${orderId}/receipt`, body) } as unknown as ActionFunctionArgs));
const check = (company: Company, orderId: string, body: unknown) => asSeller(company, () => checkAction({ context: contextOf(company), params: { orderId }, request: request(`/orders/${orderId}/receipt/check`, body) } as unknown as ActionFunctionArgs));
async function issue(company: Company, orderId: string, overrides: Record<string, unknown> = {}) {
  const type = (overrides.receiptKind as string | undefined) ?? "consumer";
  const { digest } = await (await post(company, orderId, { intent: "preview", receiptKind: type }) as Response).json() as { digest: string };
  const receiptId = randomUUID();
  const response = await post(company, orderId, { intent: "issue", receiptId, receiptKind: "consumer", buyer: {}, expectedDigest: digest, ...overrides }) as Response;
  return { receiptId, response, body: await response.json() as Body };
}
const checked = async (company: Company, orderId: string, receiptId: string) => { const response = await check(company, orderId, { receiptId }) as Response; return { status: response.status, body: await response.json() as Body }; };
const row = async (receiptId: string) => (await admin.query(`SELECT * FROM "ElectronicReceipt" WHERE id = $1`, [receiptId])).rows[0];
const orderLock = async (orderId: string) => (await admin.query(`SELECT "receiptLock" FROM "Order" WHERE id = $1`, [orderId])).rows[0].receiptLock;
/** A document whose send may have reached the provider, as a legacy `pending` one is after the migration: «sin confirmar» and due for a lookup. */
async function makeUnconfirmed(receiptId: string) {
  await admin.query(`UPDATE "ElectronicReceipt" SET status = 'unconfirmed', "unconfirmedAt" = now() - interval '10 minutes', "lastSentAt" = "requestedAt", "nextCheckAt" = now() - interval '1 second' WHERE id = $1`, [receiptId]);
}
/** The provider accepted the document but its answer never arrived: it exists in the fake, the row is still «sin confirmar». */
const registerAtProvider = async (receiptId: string) => {
  const { rows } = await admin.query(`SELECT series, number, "totalAmount" FROM "ElectronicReceipt" WHERE id = $1`, [receiptId]);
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
  expect(lost.body.receipt).toMatchObject({ status: "queued", number: 124 });
  await makeUnconfirmed(lost.receiptId);
  await registerAtProvider(lost.receiptId);
  const result = await checked(company, orderId, lost.receiptId);
  expect(result).toMatchObject({ status: 200, body: { kind: "receipt", receipt: { status: "issued", number: 124, taxAuthority: { kind: "pending" } } } });
  const stored = await row(lost.receiptId);
  expect(stored).toMatchObject({ status: "issued", checkClaimedUntil: null });
  expect(stored.provider.files.xml).toContain("B001-124.xml");
  expect(stored.xmlStoredAt).not.toBeNull();
  expect((await admin.query(`SELECT count(*)::int AS n FROM "ElectronicReceiptXml" WHERE "receiptId" = $1`, [lost.receiptId])).rows[0].n).toBe(1);
  expect(await orderLock(orderId)).toEqual({ receiptId: lost.receiptId, status: "issued" });
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(1);
});

test("Comprobar ahora that cannot reach the provider keeps the receipt unconfirmed", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const lost = await issue(company, orderId);
  await makeUnconfirmed(lost.receiptId);
  fake.script.consulta = () => ({ kind: "status", status: 502 });
  const result = await checked(company, orderId, lost.receiptId);
  expect([result.status, result.body.error.code]).toEqual([503, "CHECK_INCONCLUSIVE"]);
  const stored = await row(lost.receiptId);
  expect(stored).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  expect(new Date(stored.nextCheckAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
});

test("Comprobar ahora on a queued document answers NOTHING_TO_CHECK and looks nothing up", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const queued = await issue(company, orderId);
  const result = await checked(company, orderId, queued.receiptId);
  expect([result.status, result.body.error.code]).toEqual([409, "NOTHING_TO_CHECK"]);
  expect(fake.requests).toEqual([]);
  expect(await row(queued.receiptId)).toMatchObject({ status: "queued", checkClaimedUntil: null });
});

test("the tax authority rejecting an issued factura releases the order, and the order keeps its one document", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const buyer = { taxId: "20100070970", legalName: "Cliente SAC", address: "" };
  const first = await issue(company, orderId, { receiptKind: "business", buyer });
  expect(first.body.receipt).toMatchObject({ status: "queued", series: "F001", number: 1 });
  await settleAsIssued(admin, fake, first.receiptId);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO POR SUNAT" });
  const result = await checked(company, orderId, first.receiptId);
  expect(result.body).toMatchObject({ receipt: { status: "rejected", rejection: { reason: "tax_authority_rejected", providerMessage: "RECHAZADO POR SUNAT", afterIssue: true } } });
  expect(await orderLock(orderId)).toBeNull();
  expect((await row(first.receiptId)).issuedAt).not.toBeNull();
  const again = await issue(company, orderId, { receiptKind: "business", buyer, expectedDigest: "x" });
  expect([again.response.status, again.body.error.code]).toEqual([409, "ORDER_HAS_RECEIPT"]);
});

test("two Comprobar ahora at once look the receipt up once and the other answers CHECK_IN_PROGRESS", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const lost = await issue(company, orderId);
  await makeUnconfirmed(lost.receiptId);
  await registerAtProvider(lost.receiptId);
  fake.script.consultaDelayMs = 300;
  const both = await Promise.all([checked(company, orderId, lost.receiptId), checked(company, orderId, lost.receiptId)]);
  expect(both.map((result) => result.status).sort()).toEqual([200, 409]);
  expect(both.find((result) => result.status === 409)?.body.error.code).toBe("CHECK_IN_PROGRESS");
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(1);
});

test("a rejected receipt needs no check", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const rejected = await issue(company, orderId);
  await admin.query(`UPDATE "ElectronicReceipt" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE id = $1`, [rejected.receiptId]);
  const result = await checked(company, orderId, rejected.receiptId);
  expect([result.status, result.body.error.code]).toEqual([409, "NOTHING_TO_CHECK"]);
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(0);
});

test("a user of company A gets not found for company B's receipt, and another order's receipt is not found either", async () => {
  const a = await newCompany();
  const b = await newCompany();
  const orderB = await newOrder(b);
  const issued = await issue(b, orderB);
  expect((await checked(a, orderB, issued.receiptId)).status).toBe(404);
  const otherOrder = await newOrder(b);
  expect((await checked(b, otherOrder, issued.receiptId)).body.error.code).toBe("RECEIPT_NOT_FOUND");
  expect((await check(b, orderB, { receiptId: "not-a-uuid" }) as Response).status).toBe(400);
  expect(fake.requests.filter((request) => request.path === "/api/v2/consulta")).toHaveLength(0);
});

test("a company outside Peru gets not found for the check", async () => {
  const company = await newCompany("CO", false);
  const orderId = await newOrder(company);
  const response = await check(company, orderId, { receiptId: randomUUID() }) as Response;
  expect([response.status, (await response.json() as Body).error.code]).toEqual([404, "INVOICING_UNAVAILABLE"]);
});
