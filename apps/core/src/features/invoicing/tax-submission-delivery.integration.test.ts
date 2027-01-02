import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { asSeller, cleanupCompanies, contextOf, newCompany as createCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

/** The background delivery of a queued document: the event handler, the scheduled run, and what a lost verdict or a refused provider leave behind. */
let fake = await startFakeFactpro();
const fakePort = Number(new URL(fake.url).port);
process.env.FACTPRO_API_URL = fake.url;
// A send that never gets an answer ends in a second, not in the production 22 s.
process.env.INVOICING_SEND_TIMEOUT_MS = "800";
const { action: saleDocumentAction } = await import("@core/app/routes/order-sale-documents");
const { loader: fileLoader } = await import("@core/app/routes/order-sale-documents-file");
const { listCompaniesWithDueChecks, deferCheck } = await import("@core/src/features/invoicing/infrastructure/tax-submission-checks-repository");
const { withTenantIsolation } = await import("@core/src/shared/infrastructure/persistance");
const { runTaxSubmissionChecks } = await import("@core/src/features/invoicing/sale-document-composition");
const { orders, publishApplicationEvent } = await import("@core/src/features/orders/composition");
const { createSendTaxSubmissionHandler } = await import("@core/src/features/invoicing/tax-submission-composition");
const sendTaxSubmissionHandler = createSendTaxSubmissionHandler(orders, publishApplicationEvent);

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Delivery tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const never = new AbortController().signal;
// Integration files run in parallel on one database: the runs list only this file's companies.
const mine = new Set<string>();
const newCompany = async () => { const company = await createCompany(); mine.add(company.id); return company; };
/** `only` limits the run to one company, for the tests that count the provider's requests while other tests' documents are still due. */
const run = async (only?: Company) => {
  const result = await runTaxSubmissionChecks(never, {
    // The test process has no event bus: the run's republication (what the bus does in production) runs the handler directly, as its first attempt.
    republishClaimed: async (companyId, submission) => {
      await withTenantIsolation(companyId, () => deferCheck(submission.saleDocumentId, new Date(Date.now() + 300_000)));
      await sendTaxSubmissionHandler({ companyId, saleDocumentId: submission.saleDocumentId } as never, { eventId: "e", occurredAt: new Date().toISOString() }, { signal: never, attempt: 1 });
      return { success: true as const, data: null };
    },
    listCompaniesWithDueChecks: async (now) => {
    const listed = await listCompaniesWithDueChecks(now);
    return listed.success ? { success: true as const, data: listed.data.filter((id) => mine.has(id) && (!only || id === only.id)) } : listed;
  } });
  if (!result?.success) throw new Error("the run failed");
  return result.data;
};
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
/** Issues through the route: the document is stored queued and nothing reaches the provider (the test process has no event bus, so the publication fails like a lost event). */
async function issue(company: Company, orderId: string): Promise<string> {
  const { digest } = await (await post(company, orderId, { intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
  const saleDocumentId = randomUUID();
  const response = await post(company, orderId, { intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest }) as Response;
  expect((await response.json() as { taxDocument: { status: string } }).taxDocument.status).toBe("queued");
  return saleDocumentId;
}
const row = async (id: string) => (await admin.query(`SELECT d.id, d."orderId", d.kind, d.series, d.number, d."requestedAt", d."taxableAmount", d."taxAmount", d."totalAmount", d."pdfSource", s.* FROM "SaleDocument" d LEFT JOIN "TaxSubmission" s ON s."saleDocumentId" = d.id WHERE d.id = $1`, [id])).rows[0];
const orderLock = async (orderId: string) => (await admin.query(`SELECT "taxSubmissionLock" FROM "Order" WHERE id = $1`, [orderId])).rows[0].taxSubmissionLock;
const due = (id: string) => admin.query(`UPDATE "TaxSubmission" SET "nextCheckAt" = now() - interval '1 second', "checkClaimedUntil" = NULL WHERE "saleDocumentId" = $1`, [id]);
const sends = () => fake.requests.filter((request) => request.path === "/api/v2/documentos");
const lookups = () => fake.requests.filter((request) => request.path === "/api/v2/consulta");
const numberOf = (request: { body: unknown }) => { const { serie, numero } = request.body as { serie: string; numero: number | string }; return `${serie}-${numero}`; };
const handle = (company: Company, saleDocumentId: string) => sendTaxSubmissionHandler({ companyId: company.id, saleDocumentId } as never, { eventId: "e", occurredAt: new Date().toISOString() }, { signal: never, attempt: 1 });

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; });
afterAll(async () => { vi.restoreAllMocks(); await cleanupCompanies(); await admin.end(); await fake.close(); });
/** Stops the provider (connections are refused) and starts it again on the same address. */
const providerDown = () => fake.close();
const providerUp = async () => { fake = await startFakeFactpro(fakePort); fake.script.token = sentinel; };
const download = (company: Company, orderId: string, saleDocumentId: string, file: string) => asSeller(company, async () => {
  try { return await fileLoader({ context: contextOf(company), params: { orderId, documentId: saleDocumentId, file }, request: new Request("http://localhost/x") } as unknown as LoaderFunctionArgs); }
  catch (thrown) { if (thrown instanceof Response) return thrown; throw thrown; }
});

test("the created event sends the document and makes it issued", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  expect(sends()).toHaveLength(0);
  expect(await handle(company, id)).toMatchObject({ success: true });
  expect(sends().map(numberOf)).toEqual(["B001-124"]);
  expect(await row(id)).toMatchObject({ status: "issued", checkClaimedUntil: null, pdfSource: "own" });
  expect((await row(id)).lastSentAt).not.toBeNull();
  expect((await row(id)).xmlStoredAt).not.toBeNull();
  expect(await orderLock(orderId)).toEqual({ saleDocumentId: id, status: "issued" });
});

test("the scheduled run publishes the event again for a queued document whose event was lost, and the handler sends it", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  expect(await run()).toMatchObject({ checked: 1, sent: 1 });
  expect(await row(id)).toMatchObject({ status: "issued", checkClaimedUntil: null });
  expect(sends().map(numberOf)).toEqual(["B001-124"]);
  expect(await run()).toMatchObject({ checked: 0 });
});

test("a document of an order cancelled after issuing is still sent", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await admin.query(`UPDATE "Order" SET cancelled = true, "cancelledAt" = now() WHERE id = $1`, [orderId]);
  await run();
  expect(await row(id)).toMatchObject({ status: "issued" });
});

test("a refused token keeps the document queued, and a later run sends it with the same number once the credentials work", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  fake.script.token = "another-token";
  await run();
  const queued = await row(id);
  expect(queued).toMatchObject({ status: "queued", lastSentAt: null, checkClaimedUntil: null, number: "124" });
  expect(new Date(queued.nextCheckAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
  fake.script.token = sentinel;
  await due(id);
  await run();
  expect(await row(id)).toMatchObject({ status: "issued", number: "124" });
  expect(fake.documents.has("B001-124")).toBe(true);
  expect(fake.documents.size).toBe(1);
});

test("a send deadline makes the document unconfirmed and a later lookup finds it without a second send", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  // The provider registers the document but never answers.
  fake.script.documentos = async (body) => { fake.documents.set(numberOf({ body }), body); return { kind: "hang" }; };
  await run();
  const sent = await row(id);
  expect(sent).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  expect(sent.lastSentAt).not.toBeNull();
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
  await due(id);
  await run();
  expect(await row(id)).toMatchObject({ status: "issued" });
  expect(sends()).toHaveLength(1);
  expect(lookups()).toHaveLength(1);
});

test("an identifiable not found resends with the same number only 10 minutes after the last send", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  // The provider never received it: the send is cut and nothing is registered.
  fake.script.documentos = () => ({ kind: "hang" });
  await run();
  expect(await row(id)).toMatchObject({ status: "unconfirmed" });
  // 3 minutes after the last send: not found is not yet identifiable.
  await admin.query(`UPDATE "TaxSubmission" SET "lastSentAt" = now() - interval '3 minutes' WHERE "saleDocumentId" = $1`, [id]);
  await due(id);
  await run();
  expect(await row(id)).toMatchObject({ status: "unconfirmed" });
  expect(sends()).toHaveLength(1);
  // 11 minutes after: the lookup requeues it (due at once), and the same run sends the same number again.
  await admin.query(`UPDATE "TaxSubmission" SET "lastSentAt" = now() - interval '11 minutes' WHERE "saleDocumentId" = $1`, [id]);
  await due(id);
  fake.script.documentos = () => ({ kind: "success" });
  const requeued = vi.spyOn(log, "info");
  await run();
  expect(requeued.mock.calls.some(([fields]) => (fields as { event?: string }).event === "tax_submission_requeued")).toBe(true);
  requeued.mockRestore();
  expect(await row(id)).toMatchObject({ status: "issued", number: "124" });
  expect(sends().map(numberOf)).toEqual(["B001-124", "B001-124"]);
});

test("number already used on a resend leaves it unconfirmed and the lookup issues it", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await admin.query(`UPDATE "TaxSubmission" SET "lastSentAt" = now() - interval '11 minutes' WHERE "saleDocumentId" = $1`, [id]);
  fake.script.documentos = (body) => { fake.documents.set(numberOf({ body }), body); return { kind: "failure", mensaje: "El documento ya existe" }; };
  await run();
  expect(await row(id)).toMatchObject({ status: "unconfirmed" });
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
  await due(id);
  await run();
  expect(await row(id)).toMatchObject({ status: "issued" });
  expect(sends()).toHaveLength(1);
});

test("number already used on the first send rejects it and releases the order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  fake.script.documentos = () => ({ kind: "failure", mensaje: "El documento ya existe" });
  await run();
  expect(await row(id)).toMatchObject({ status: "rejected", rejectionReason: "duplicate_number", nextCheckAt: null });
  expect(await orderLock(orderId)).toBeNull();
});

test("the provider accepts the send while a seller holds the order: the document stays unconfirmed, is not sent again, and the next lookup issues it", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  const holder = new pg.Client({ connectionString: adminUrl });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(`SELECT id FROM "Order" WHERE id = $1 FOR UPDATE`, [orderId]);
    await run();
  } finally {
    await holder.query("ROLLBACK");
    await holder.end();
  }
  const held = await row(id);
  expect(held).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  const wait = new Date(held.nextCheckAt).getTime() - Date.now();
  expect(wait).toBeGreaterThan(50_000);
  expect(wait).toBeLessThanOrEqual(60_000);
  await due(id);
  await run();
  expect(await row(id)).toMatchObject({ status: "issued" });
  expect(await orderLock(orderId)).toEqual({ saleDocumentId: id, status: "issued" });
  expect(sends()).toHaveLength(1);
});

test("a worker that dies after marking the send leaves the document unconfirmed and the next pass looks it up instead of sending", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  // What `markSending` leaves when the process dies before or after the HTTP call: unconfirmed, with its send time, and the provider may have the document.
  await admin.query(`UPDATE "TaxSubmission" SET status = 'unconfirmed', "unconfirmedAt" = now(), "lastSentAt" = now() - interval '1 minute', "nextCheckAt" = now() - interval '1 second' WHERE "saleDocumentId" = $1`, [id]);
  const body = { serie: "B001", numero: "124", items: [{ cantidad: 1, precio_unitario: 89 }], totales: { total_venta: 89 } };
  fake.documents.set("B001-124", body);
  await run();
  expect(await row(id)).toMatchObject({ status: "issued" });
  expect(sends()).toHaveLength(0);
  expect(lookups().map(numberOf)).toEqual(["B001-124"]);
});

test("the handler and the scheduled run never send the same document twice", async () => {
  const company = await newCompany();
  const ids: string[] = [];
  for (let index = 0; index < 4; index++) ids.push(await issue(company, await newOrder(company)));
  fake.script.consultaDelayMs = 0;
  fake.script.documentos = async (body) => { await new Promise((resolve) => setTimeout(resolve, 150)); fake.documents.set(numberOf({ body }), body); return { kind: "success" }; };
  await Promise.all([...ids.map((id) => handle(company, id)), run(), run()]);
  const numbers = sends().map(numberOf);
  expect(new Set(numbers).size).toBe(numbers.length);
  expect(numbers).toHaveLength(4);
  for (const id of ids) expect(await row(id)).toMatchObject({ status: "issued", checkClaimedUntil: null });
});

test("the handler skips a document that is not queued", async () => {
  const company = await newCompany();
  const id = await issue(company, await newOrder(company));
  await handle(company, id);
  fake.requests.length = 0;
  expect(await handle(company, id)).toMatchObject({ success: true });
  expect(fake.requests).toEqual([]);
});

test("a document still without verdict after 24 hours logs the overdue error once across two runs and stays due hourly", async () => {
  const company = await newCompany();
  const id = await issue(company, await newOrder(company));
  await admin.query(`UPDATE "SaleDocument" SET "requestedAt" = now() - interval '24 hours 1 minute' WHERE id = $1`, [id]);
  const errors = vi.spyOn(log, "error");
  fake.script.token = "another-token";
  await run();
  await due(id);
  await run();
  const overdue = errors.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "tax_submission_overdue");
  errors.mockRestore();
  expect(overdue).toHaveLength(1);
  const stored = await row(id);
  expect(stored.overdueLoggedAt).not.toBeNull();
  expect(stored.status).toBe("queued");
  const wait = new Date(stored.nextCheckAt).getTime() - Date.now();
  expect(wait).toBeGreaterThan(55 * 60_000);
  expect(wait).toBeLessThanOrEqual(60 * 60_000);
});

test("the submission route answers at once while the provider does not answer", async () => {
  const company = await newCompany();
  fake.script.documentos = () => ({ kind: "hang" });
  fake.script.consulta = () => ({ kind: "hang" });
  const started = Date.now();
  const id = await issue(company, await newOrder(company));
  expect(Date.now() - started).toBeLessThan(1000);
  expect(await row(id)).toMatchObject({ status: "queued", lastSentAt: null });
  expect(fake.requests.filter((request) => request.path.endsWith("documentos"))).toHaveLength(0);
});

test("a provider down keeps the document queued, fails the attempt as retryable, and a later attempt sends it with the same number", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await providerDown();
  expect(await handle(company, id)).toMatchObject({ success: false, error: { retryable: true } });
  const queued = await row(id);
  expect(queued).toMatchObject({ status: "queued", lastSentAt: null, checkClaimedUntil: null, number: "124" });
  expect(new Date(queued.nextCheckAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
  await providerUp();
  expect(await handle(company, id)).toMatchObject({ success: true });
  expect(await row(id)).toMatchObject({ status: "issued", number: "124" });
  expect(sends().map(numberOf)).toEqual(["B001-124"]);
  expect(fake.documents.size).toBe(1);
});

test("the last attempt that does not reach the provider stops sending: the row has no next check, the notice shows at once and nothing sends it again", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await providerDown();
  const errors = vi.spyOn(log, "error");
  const last = await sendTaxSubmissionHandler({ companyId: company.id, saleDocumentId: id } as never, { eventId: "e", occurredAt: new Date().toISOString() }, { signal: never, attempt: 4 });
  const gaveUp = errors.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "tax_submission_send_given_up");
  errors.mockRestore();
  expect(last).toMatchObject({ success: false, error: { retryable: false } });
  expect(gaveUp).toHaveLength(1);
  expect(await row(id)).toMatchObject({ status: "queued", nextCheckAt: null, checkClaimedUntil: null });
  await providerUp();
  expect(await run(company)).toMatchObject({ checked: 0 });
  expect(sends()).toHaveLength(0);
});

test("XML download and SUNAT checks work on a document sent in the background", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await handle(company, id);
  expect(await row(id)).toMatchObject({ status: "issued", taxAuthorityStatus: "pending" });
  const xmlRequests = () => fake.requests.filter((request) => request.path.endsWith(".xml")).length;
  const before = xmlRequests();
  const xml = await download(company, orderId, id, "xml");
  expect(xml.status).toBe(200);
  expect(xml.headers.get("content-disposition")).toBe('attachment; filename="B001-124.xml"');
  expect(await xml.text()).toContain("B001-124");
  expect(xmlRequests()).toBe(before);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "05", descripcionEstado: "ACEPTADO" });
  await due(id);
  await run(company);
  expect(await row(id)).toMatchObject({ status: "issued", taxAuthorityStatus: "accepted" });
  expect(sends()).toHaveLength(1);
});
