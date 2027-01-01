import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { ActionFunctionArgs } from "react-router";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { createConfiguredOrder, orders, publishApplicationEvent } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import { createIssueDueDocumentHandler, createRecoverDueDocumentsJob } from "@core/src/features/invoicing/due-document-composition";
import type { IssueDueDocumentDeps } from "@core/src/features/invoicing/application/issue-due-document";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";

/** Automatic issue of the boleta or factura of a delivered and paid order, from the delivery to the document, without the provider. */
const { action: saleDocumentAction } = await import("@core/app/routes/order-sale-documents");
const { action: salesNoteAction } = await import("@core/app/routes/order-sales-note");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Automatic issue tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const context = { signal: new AbortController().signal, attempt: 1 };
const metadata = () => ({ eventId: randomUUID(), occurredAt: new Date().toISOString() });

/** What the worker would run: the events published after a commit wait here until `pump` hands them to the handler. */
let queue: { name: string; payload: { companyId: string; orderId?: string; noticeId?: string; saleDocumentId?: string } }[] = [];
let losePublications = false;
const handler = (overrides: Partial<IssueDueDocumentDeps> = {}) => createIssueDueDocumentHandler(orders, { publish: publishApplicationEvent, recordTeamNotice }, overrides);
const run = (company: Company, orderId: string, overrides: Partial<IssueDueDocumentDeps> = {}) =>
  handler(overrides)({ companyId: company.id as CompanyId, orderId: orderId as OrderId }, metadata(), context);
const dueEvents = () => queue.filter((event) => event.name === "order_document_due");
async function pump(overrides: Partial<IssueDueDocumentDeps> = {}) {
  const pending = dueEvents();
  queue = queue.filter((event) => event.name !== "order_document_due");
  for (const event of pending) await handler(overrides)(event.payload as never, metadata(), context);
}
const published = (name: string, company: Company) => queue.filter((event) => event.name === name && event.payload.companyId === company.id);

beforeAll(async () => { await admin.connect(); });
beforeEach(() => {
  queue = [];
  losePublications = false;
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => {
    if (!losePublications) queue.push({ name, payload } as never);
    return ok(undefined);
  });
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); });

const on = (company: Company) => asSeller(company, () => orders.automaticIssue.saveSince(new Date()));
const off = (company: Company) => asSeller(company, () => orders.automaticIssue.saveSince(null));
const enabled = async (country = "PE", withProfile = true) => { const company = await newCompany(country, withProfile); await on(company); return company; };
const access = (company: Company) => ({ companyId: company.id as CompanyId, userId: company.sellerId as UserId });
const deliver = async (company: Company, orderId: string) => {
  const delivered = await asSeller(company, () => orders.deliver(orderId as OrderId, access(company)));
  expect(delivered, JSON.stringify(delivered)).toMatchObject({ success: true });
};
const pay = (company: Company, orderId: string, amount: number, paymentId = randomUUID()) => asSeller(company, () => orders.registerPayment({ orderId: orderId as OrderId,
  paymentId: paymentId as PaymentId, amount: { amount, currency: "PEN" }, choice: { kind: "catalog", method: "bank_transfer" }, deductStockIfPartial: false }, access(company)));
const voidFirstPayment = async (company: Company, orderId: string) => {
  const { rows } = await admin.query(`SELECT id FROM "Payment" WHERE "orderId" = $1 AND status = 'confirmed' ORDER BY id LIMIT 1`, [orderId]);
  expect(await asSeller(company, () => orders.voidPayment({ orderId: orderId as OrderId, paymentId: rows[0].id }, access(company)))).toMatchObject({ success: true });
};
const billing = (orderId: string, value: Record<string, unknown>) => admin.query(`UPDATE "Order" SET billing = $2 WHERE id = $1`, [orderId, { address: null, ...value }]);
const dni = { documentType: "national_id", number: "12345678", name: "Carla Rojas" };
const requestOf = async (orderId: string) => (await admin.query(`SELECT id, state, reason, kind, attended, "dueAt", "firstFailedAt" FROM "OrderDocumentRequest" WHERE "orderId" = $1`, [orderId])).rows[0];
const documentsOf = async (orderId: string) => (await admin.query(`SELECT id, kind, series, number, document FROM "SaleDocument" WHERE "orderId" = $1`, [orderId])).rows;
const sharesOf = async (company: Company) => (await admin.query(`SELECT "saleDocumentId" FROM "SaleDocumentShare" WHERE "companyId" = $1`, [company.id])).rows;
const noticesOf = async (company: Company) => (await admin.query(`SELECT kind, data, "orderId", "dedupeKey" FROM "TeamNotice" WHERE "companyId" = $1`, [company.id])).rows;
const completedAt = async (orderId: string) => (await admin.query(`SELECT "completedAt" FROM "Order" WHERE id = $1`, [orderId])).rows[0].completedAt;
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
async function issueByHand(company: Company, orderId: string) {
  const { digest } = await (await post(company, orderId, { intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
  return { saleDocumentId: randomUUID(), send: async function () { return post(company, orderId, { intent: "issue", saleDocumentId: this.saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest }) as Promise<Response>; } };
}

test("with the setting off a delivered and paid order leaves no request, notice or document", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  await pump();
  expect(await requestOf(orderId)).toBeUndefined();
  expect(await documentsOf(orderId)).toEqual([]);
  expect(await noticesOf(company)).toEqual([]);
  expect(dueEvents()).toEqual([]);
});

test("a delivered and paid order with a DNI gets one boleta with that DNI and its share, however often the event arrives", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  await billing(orderId, dni);
  await deliver(company, orderId);
  const request = await requestOf(orderId);
  expect(request).toMatchObject({ state: "due", attended: true });
  await pump();
  const documents = await documentsOf(orderId);
  expect(documents).toMatchObject([{ id: request.id, kind: "consumer", series: "B001", number: "124", document: { buyer: { kind: "person", document: { number: "12345678" } } } }]);
  expect(await requestOf(orderId)).toMatchObject({ state: "issued", dueAt: null });
  expect(await sharesOf(company)).toEqual([{ saleDocumentId: request.id }]);
  expect(published("tax_submission_queued", company)).toHaveLength(1);
  await run(company, orderId);
  await run(company, orderId);
  expect(await documentsOf(orderId)).toHaveLength(1);
});

test("without billing data S/ 700.00 goes to Clientes Varios and S/ 700.10 is not issued, with one notice", async () => {
  const company = await enabled();
  const [under, over, named] = [await newOrder(company, { total: 700 }), await newOrder(company, { total: 700.1 }), await newOrder(company, { total: 700.1 })];
  await billing(named, dni);
  for (const orderId of [under, over, named]) await deliver(company, orderId);
  await pump();
  await run(company, over);
  expect(await documentsOf(under)).toMatchObject([{ document: { buyer: { kind: "anonymous" } } }]);
  expect(await documentsOf(over)).toEqual([]);
  expect(await requestOf(over)).toMatchObject({ state: "not_issued", reason: "buyer_document_missing", kind: "consumer" });
  expect(await documentsOf(named)).toHaveLength(1);
  expect(await noticesOf(company)).toMatchObject([{ kind: "document_not_issued", orderId: over, dedupeKey: `document_not_issued:${over}`, data: { reason: "buyer_document_missing", kind: "consumer" } }]);
  expect(published("team_notice_due", company)).toHaveLength(1);
});

test("a RUC with its razón social gets a factura, and a factura asked without them never becomes a boleta", async () => {
  const company = await enabled();
  const [ruc, asked] = [await newOrder(company, { total: 43 }), await newOrder(company, { total: 43 })];
  await billing(ruc, { documentType: "tax_id", number: "20601234567", name: "Comercial Kira SAC" });
  await billing(asked, dni);
  await admin.query(`UPDATE "Order" SET "invoiceRequestedAt" = now() WHERE id = $1`, [asked]);
  await deliver(company, ruc);
  await deliver(company, asked);
  await pump();
  expect(await documentsOf(ruc)).toMatchObject([{ kind: "business", series: "F001", number: "1" }]);
  expect(await documentsOf(asked)).toEqual([]);
  expect(await requestOf(asked)).toMatchObject({ state: "not_issued", reason: "business_data_missing", kind: "business" });
});

test("a business that cannot issue gets the notice with that reason", async () => {
  const company = await enabled("PE", false);
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  await pump();
  expect(await requestOf(orderId)).toMatchObject({ state: "not_issued", reason: "invoicing_unavailable" });
  expect(await noticesOf(company)).toHaveLength(1);
});

test("every path that delivers or completes an order leaves its request", async () => {
  const company = await enabled();
  const shipped = await newOrder(company, { total: 43 });
  expect(await asSeller(company, () => orders.ship(shipped as OrderId, access(company)))).toMatchObject({ success: true });
  expect(await requestOf(shipped)).toBeUndefined();
  expect(await asSeller(company, () => orders.updateShipping({ orderId: shipped as OrderId, status: "delivered" }, access(company)))).toMatchObject({ success: true });
  expect(await requestOf(shipped), "the shipping edit").toMatchObject({ state: "due", attended: true });

  const delivered = await newOrder(company, { total: 43 });
  await deliver(company, delivered);
  expect(await requestOf(delivered), "deliver").toMatchObject({ state: "due", attended: true });

  const paidLater = await newOrder(company, { total: 43, paid: 20 });
  await deliver(company, paidLater);
  expect(await requestOf(paidLater)).toMatchObject({ state: "waiting", attended: true });
  expect(await pay(company, paidLater, 23)).toMatchObject({ success: true });
  expect(await requestOf(paidLater), "registerPayment").toMatchObject({ state: "due", attended: true });

  const sale = (id: string) => ({ id: id as OrderId, place: { kind: "main" as const }, pricing: "regular" as const, items: [{ variantId: company.variantId as VariantId, quantity: 1 as PositiveInteger }] as const });
  const immediate = randomUUID();
  expect(await asSeller(company, () => orders.registerImmediateSale(sale(immediate), access(company)))).toMatchObject({ success: true });
  expect(await requestOf(immediate), "registerImmediateSale").toMatchObject({ state: "due", attended: true });

  const created = randomUUID();
  const result = await asSeller(company, () => createConfiguredOrder({ ...sale(created), deliverImmediately: true,
    payments: [{ paymentId: randomUUID() as PaymentId, amount: { amount: 89, currency: "PEN" }, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }] }, access(company) as never));
  expect(result, JSON.stringify(result)).toMatchObject({ success: true });
  expect(await requestOf(created), "the new sale").toMatchObject({ state: "due", attended: true });
});

test("an order delivered before switching on and paid later issues nothing", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company, { total: 43, paid: 20 });
  await deliver(company, orderId);
  await on(company);
  expect(await pay(company, orderId, 23)).toMatchObject({ success: true });
  await pump();
  expect(await requestOf(orderId)).toBeUndefined();
  expect(await documentsOf(orderId)).toEqual([]);
});

test("a payment that completes the order with the setting off skips the request", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43, paid: 20 });
  await deliver(company, orderId);
  await off(company);
  await pay(company, orderId, 23);
  expect(await requestOf(orderId)).toMatchObject({ state: "skipped", dueAt: null });
});

test("delivery and last payment at the same time issue one document with one number", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43, paid: 20 });
  const [, paid] = await Promise.all([deliver(company, orderId), pay(company, orderId, 23)]);
  expect(paid).toMatchObject({ success: true });
  expect(await requestOf(orderId)).toMatchObject({ state: "due" });
  await pump();
  await Promise.all([run(company, orderId), run(company, orderId)]);
  expect(await documentsOf(orderId)).toMatchObject([{ number: "124" }]);
});

test("manual and automatic issue at the same time leave one document", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  const manual = await issueByHand(company, orderId);
  await deliver(company, orderId);
  await Promise.all([manual.send(), pump()]);
  expect(await documentsOf(orderId)).toHaveLength(1);
  expect(["issued", "skipped"]).toContain((await requestOf(orderId)).state);
});

test("a crash after the delivery is recovered by the minute job", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  losePublications = true;
  await deliver(company, orderId);
  losePublications = false;
  expect(dueEvents()).toEqual([]);
  const job = createRecoverDueDocumentsJob(orders, (payload) => publishApplicationEvent("order_document_due", payload));
  expect(await job({ signal: context.signal } as never)).toMatchObject({ success: true });
  expect(published("order_document_due", company).map((event) => event.payload.orderId)).toEqual([orderId]);
  queue = published("order_document_due", company);
  await pump();
  expect(await documentsOf(orderId)).toHaveLength(1);
});

test("issuing that keeps failing ends after ten minutes with its reason and one notice", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  const errors = vi.spyOn(log, "error");
  const failing = { insertShare: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) };
  const start = Date.now();
  const at = (seconds: number) => ({ ...failing, clock: () => new Date(start + seconds * 1000) });
  await run(company, orderId, at(0));
  // Everything was rolled back: no document and no number taken.
  expect(await documentsOf(orderId)).toEqual([]);
  expect(await requestOf(orderId)).toMatchObject({ state: "due", firstFailedAt: new Date(start), dueAt: new Date(start + 60_000) });
  await run(company, orderId, at(599));
  expect(await requestOf(orderId)).toMatchObject({ state: "due", firstFailedAt: new Date(start) });
  await run(company, orderId, at(600));
  await run(company, orderId, at(660));
  expect(await requestOf(orderId)).toMatchObject({ state: "not_issued", reason: "failed", kind: "consumer" });
  expect(await noticesOf(company)).toMatchObject([{ kind: "document_not_issued", data: { reason: "failed" } }]);
  expect(await completedAt(orderId)).not.toBeNull();
  expect(errors).toHaveBeenCalledWith(expect.objectContaining({ event: "automatic_issue_failed", stage: "share", gaveUp: true }), "automatic_issue_failed");
});

test("a worker that was off for an hour still issues", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  await admin.query(`UPDATE "OrderDocumentRequest" SET "dueAt" = now() - interval '1 hour' WHERE "orderId" = $1`, [orderId]);
  await run(company, orderId);
  expect(await documentsOf(orderId)).toHaveLength(1);
});

test("switching off before the number issues nothing", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  // On at the first read, off when asked again just before the number.
  await run(company, orderId, { lockAutomaticIssueSetting: async () => ok(null) });
  expect(await requestOf(orderId)).toMatchObject({ state: "skipped" });
  expect(await documentsOf(orderId)).toEqual([]);
  expect((await admin.query(`SELECT "nextNumber" FROM "DocumentSeries" WHERE "companyId" = $1 AND kind = 'consumer'`, [company.id])).rows[0].nextNumber).toBe("124");
});

test("a payment voided before the issue waits for the next one", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  await voidFirstPayment(company, orderId);
  // Voiding neither completes the request nor changes it.
  expect(await requestOf(orderId)).toMatchObject({ state: "due" });
  await pump();
  expect(await requestOf(orderId)).toMatchObject({ state: "waiting", dueAt: null });
  expect(await documentsOf(orderId)).toEqual([]);
  expect(await pay(company, orderId, 43)).toMatchObject({ success: true });
  await pump();
  expect(await documentsOf(orderId)).toHaveLength(1);
  await voidFirstPayment(company, orderId);
  expect(await requestOf(orderId)).toMatchObject({ state: "issued" });
});

test("an order with a rejected document gets a notice and no other document", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  const manual = await issueByHand(company, orderId);
  await manual.send();
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [manual.saleDocumentId]);
  await deliver(company, orderId);
  await pump();
  expect(await requestOf(orderId)).toMatchObject({ state: "skipped" });
  expect(await documentsOf(orderId)).toHaveLength(1);
  expect(await noticesOf(company)).toMatchObject([{ kind: "document_rejected", data: { saleDocumentId: manual.saleDocumentId }, dedupeKey: `document_rejected:${manual.saleDocumentId}` }]);
});

test("an issued manual document gets neither notice nor share", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  await (await issueByHand(company, orderId)).send();
  await deliver(company, orderId);
  await pump();
  expect(await requestOf(orderId)).toMatchObject({ state: "skipped" });
  expect(await noticesOf(company)).toEqual([]);
  expect(await sharesOf(company)).toEqual([]);
});

test("an order with a nota de venta still gets its boleta", async () => {
  const company = await enabled();
  const orderId = await newOrder(company, { total: 43 });
  const note = async (body: unknown) => await asSeller(company, () => salesNoteAction({ context: contextOf(company), params: { orderId },
    request: new Request(`http://localhost/orders/${orderId}/sales-note`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs)) as Response;
  const { digest } = await (await note({ intent: "preview" })).json() as { digest: string };
  expect((await note({ intent: "issue", documentId: randomUUID(), customerName: "", expectedDigest: digest })).status).toBe(200);
  await deliver(company, orderId);
  await pump();
  expect(await requestOf(orderId)).toMatchObject({ state: "issued" });
  expect((await documentsOf(orderId)).map((document) => document.kind).sort()).toEqual(["consumer", "sales_note"]);
});

test("with company A's context, requests and shares of B are not visible, and B's share still names its document", async () => {
  const [a, b] = [await enabled(), await enabled()];
  const orderId = await newOrder(b, { total: 43 });
  await deliver(b, orderId);
  await pump();
  expect(await asSeller(a, async () => [await prisma.orderDocumentRequest.count(), await prisma.saleDocumentShare.count()])).toEqual([0, 0]);
  expect(await asSeller(a, () => orders.documentRequests.findDocumentRequest(orderId as OrderId))).toEqual(ok(null));
  const share = (await admin.query(`SELECT id, "saleDocumentId" FROM "SaleDocumentShare" WHERE "companyId" = $1`, [b.id])).rows[0];
  const found = await withTenantIsolation(a.id, async () => await prisma.$queryRaw<unknown[]>`SELECT "companyId", "saleDocumentId" FROM public.sale_document_of_share(${share.id}::uuid)`);
  expect(found).toEqual([{ companyId: b.id, saleDocumentId: share.saleDocumentId }]);
});
