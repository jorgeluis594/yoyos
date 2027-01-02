import { randomUUID } from "node:crypto";
import pg from "pg";
import type { LoaderFunctionArgs } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { asSeller, cleanupCompanies, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";

/** The document in the order and its public link, against the real database and a fake provider. */
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { app } = await import("@core/src/app");
const { loader: sharedLoader } = await import("@core/app/routes/shared-document");
const { applicationEventBus } = await import("@core/src/composition/event-bus");
const { sharedDocuments } = await import("@core/src/features/invoicing/sale-document-composition");
const { orders, publishApplicationEvent } = await import("@core/src/features/orders/composition");
const { recordTeamNotice } = await import("@core/src/features/automatic-replies/team-notice-composition");
const { createIssueDueDocumentHandler } = await import("@core/src/features/invoicing/due-document-composition");
const { createSendTaxSubmissionHandler } = await import("@core/src/features/invoicing/tax-submission-composition");
const { systemPrisma } = await import("@core/src/shared/infrastructure/persistance");
const { log } = await import("@core/src/shared/infrastructure/logger");

const issueHandler = createIssueDueDocumentHandler(orders, { publish: publishApplicationEvent, recordTeamNotice });
const sendHandler = createSendTaxSubmissionHandler(orders, publishApplicationEvent);
const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Shared document tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const context = { signal: new AbortController().signal, attempt: 1 };
const metadata = () => ({ eventId: randomUUID(), occurredAt: new Date().toISOString() });
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Shared document server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const users: string[] = [];

beforeAll(async () => { await admin.connect(); });
beforeEach(() => {
  fake.reset();
  fake.script.token = sentinel;
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => ok(undefined));
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  for (const userId of users) await systemPrisma.user.delete({ where: { id: userId } });
  await cleanupCompanies();
  await admin.end();
  await fake.close();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

/** A signed-in person of the company. */
async function person(company: Company, role: "admin" | "seller" | "warehouse_keeper") {
  const email = `shared-document-${randomUUID()}@example.test`;
  const password = "test-password-123";
  const json = { origin, "content-type": "application/json" };
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: role, email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  users.push(userId);
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId: company.id, companyRole: role } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  return login.headers.get("set-cookie")?.split(";")[0] ?? "";
}

const read = async (orderId: string, cookie: string) => fetch(`${base}/api/orders/${orderId}/tax-document`, { headers: { cookie } });
const handOver = async (orderId: string, cookie: string) => fetch(`${base}/api/orders/${orderId}/tax-document/handed-over`, { method: "POST", headers: { cookie, origin } });
const opened = async (shareId: string) => await sharedLoader({ params: { shareId }, request: new Request(`http://localhost/documents/${shareId}`),
  context: { get: () => "203.0.113.7" } } as unknown as LoaderFunctionArgs);
const shareOf = async (orderId: string) => (await admin.query(`SELECT s.id, s."saleDocumentId" FROM "SaleDocumentShare" s JOIN "SaleDocument" d ON d.id = s."saleDocumentId" WHERE d."orderId" = $1`, [orderId])).rows[0] as { id: string; saleDocumentId: string };

const buyer = { name: "Carla Rojas", phone: "+51987654321", number: "12345678" };
/** A paid order with its buyer, delivered with the setting on, and the boleta Yoyos issued for it. */
async function issuedByYoyos(company: Company, options: Readonly<{ phone?: string | null }> = {}) {
  await asSeller(company, () => orders.automaticIssue.saveSince(new Date()));
  const orderId = await newOrder(company, { total: 43 });
  await admin.query(`UPDATE "Order" SET billing = $2 WHERE id = $1`, [orderId, { documentType: "national_id", number: buyer.number, name: buyer.name, address: null }]);
  await admin.query(`INSERT INTO "OrderBuyer" ("orderId", "companyId", name, phone) VALUES ($1, $2, $3, $4)`,
    [orderId, company.id, buyer.name, options.phone === undefined ? buyer.phone : options.phone]);
  expect(await asSeller(company, () => orders.deliver(orderId as OrderId, { companyId: company.id as CompanyId, userId: company.sellerId as UserId }))).toMatchObject({ success: true });
  await issueHandler({ companyId: company.id as CompanyId, orderId: orderId as OrderId }, metadata(), context);
  return { orderId, ...await shareOf(orderId) };
}
const send = (company: Company, saleDocumentId: string) => sendHandler({ companyId: company.id, saleDocumentId } as never, metadata(), context);

test("the shared link opens the PDF without a session and answers 410 once rejected or voided", async () => {
  const company = await newCompany();
  const document = await issuedByYoyos(company);
  const response = await opened(document.id);
  expect(response.status).toBe(200);
  expect(Object.fromEntries(response.headers)).toMatchObject({ "content-type": "application/pdf", "content-disposition": 'inline; filename="B001-124.pdf"',
    "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });
  expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");

  await send(company, document.saleDocumentId);
  await admin.query(`UPDATE "TaxSubmission" SET "taxAuthorityStatus" = 'voided' WHERE "saleDocumentId" = $1`, [document.saleDocumentId]);
  const voided = await opened(document.id);
  expect(voided.status).toBe(410);
  expect(await voided.text()).toContain("Esta boleta ya no es válida. Escríbele a la tienda.");

  const refused = await issuedByYoyos(company);
  fake.script.documentos = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
  await send(company, refused.saleDocumentId);
  expect((await opened(refused.id)).status).toBe(410);
  // A document that is no longer valid has no button.
  const cookie = await person(company, "seller");
  expect(await (await read(refused.orderId, cookie)).json()).toMatchObject({ document: { status: "rejected" }, send: null });
  expect(await (await read(document.orderId, cookie)).json()).toMatchObject({ document: { voided: true }, send: null });
});

test("an id of a document does not open the shared link", async () => {
  const company = await newCompany();
  const document = await issuedByYoyos(company);
  for (const id of [document.saleDocumentId, document.orderId, randomUUID(), "not-an-id"]) {
    const response = await opened(id);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
});

test("an unexpected failure answers 500 with the privacy headers and does not log the link", async () => {
  const id = randomUUID();
  const written: unknown[] = [];
  vi.spyOn(log, "error").mockImplementation((...args: unknown[]) => { written.push(args); });
  vi.spyOn(sharedDocuments, "open").mockRejectedValue(new Error(`no document ${id}`));
  const response = await opened(id);
  expect(response.status).toBe(500);
  expect(Object.fromEntries(response.headers)).toMatchObject({ "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });
  expect(await response.text()).toContain("No pudimos abrir tu documento. Inténtalo de nuevo.");
  expect(written).not.toHaveLength(0);
  expect(JSON.stringify(written)).not.toContain(id);
});

test("opening WhatsApp removes the line for every user", async () => {
  const company = await newCompany();
  const document = await issuedByYoyos(company);
  const [seller, administrator, keeper] = [await person(company, "seller"), await person(company, "admin"), await person(company, "warehouse_keeper")];
  const before = await (await read(document.orderId, seller)).json() as { send: { line: string; sendUrl: string } };
  expect(before).toMatchObject({ version: 1, document: { kind: "consumer", number: "B001-124", status: "queued", voided: false }, send: { line: "to_send", at: null }, notIssued: null, preparing: false });
  const url = new URL(before.send.sendUrl);
  expect(url.pathname).toBe("/51987654321");
  expect(url.searchParams.get("text")).toContain(`Aquí está la boleta B001-124 de tu pedido #`);
  expect(url.searchParams.get("text")).toContain(new URL(`/documents/${document.id}`, origin).toString());

  expect((await read(document.orderId, keeper)).status).toBe(403);
  expect((await handOver(document.orderId, keeper)).status).toBe(403);
  expect((await handOver(document.orderId, seller)).status).toBe(204);
  expect((await handOver(document.orderId, seller)).status).toBe(204);
  expect(await (await read(document.orderId, administrator)).json()).toMatchObject({ send: { line: null, sendUrl: before.send.sendUrl } });

  const other = await newCompany();
  const stranger = await person(other, "admin");
  expect((await read(document.orderId, stranger)).status).toBe(404);
  expect((await handOver(document.orderId, stranger)).status).toBe(404);
  const manual = await newOrder(company, { total: 43 });
  expect((await handOver(manual, seller)).status).toBe(404);
  expect(await (await read(manual, seller)).json()).toEqual({ version: 1, document: null, send: null, notIssued: null, preparing: false });
});

test("without any number there is no button, and a document that did not go out says why until it exists", async () => {
  const company = await newCompany();
  const seller = await person(company, "seller");
  const silent = await issuedByYoyos(company, { phone: null });
  expect(await (await read(silent.orderId, seller)).json()).toMatchObject({ send: { line: "no_phone", sendUrl: null } });

  const over = await newOrder(company, { total: 700.1 });
  expect(await asSeller(company, () => orders.deliver(over as OrderId, { companyId: company.id as CompanyId, userId: company.sellerId as UserId }))).toMatchObject({ success: true });
  expect(await (await read(over, seller)).json()).toMatchObject({ preparing: true, document: null });
  await issueHandler({ companyId: company.id as CompanyId, orderId: over as OrderId }, metadata(), context);
  expect(await (await read(over, seller)).json()).toMatchObject({ preparing: false, notIssued: { kind: "consumer", reason: "buyer_document_missing" } });
});

test("no log of issuing or of the link carries the buyer's data or the link", async () => {
  const written: unknown[] = [];
  for (const level of ["debug", "info", "warn", "error"] as const) vi.spyOn(log, level).mockImplementation((...args: unknown[]) => { written.push(args); });
  const company = await newCompany();
  const seller = await person(company, "seller");
  const document = await issuedByYoyos(company);
  await send(company, document.saleDocumentId);
  await read(document.orderId, seller);
  await handOver(document.orderId, seller);
  expect((await opened(document.id)).status).toBe(200);
  const logged = JSON.stringify(written, (_key, value) => value instanceof Error ? { message: value.message, stack: value.stack } : value);
  expect(logged).toContain("shared_document_opened");
  for (const secret of [document.id, buyer.name, buyer.phone.slice(1), buyer.number, "/documents/"]) expect(logged).not.toContain(secret);
});
