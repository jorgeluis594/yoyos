import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { ActionFunctionArgs } from "react-router";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

/** The switch «issue on delivery» and what a verdict tells the team, against the real database and a fake provider. */
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { action: saleDocumentAction } = await import("@core/app/routes/order-sale-documents");
const { action: settingsAction } = await import("@core/app/routes/invoicing-settings");
const { applicationEventBus } = await import("@core/src/composition/event-bus");
const { orders, publishApplicationEvent } = await import("@core/src/features/orders/composition");
const { recordTeamNotice } = await import("@core/src/features/automatic-replies/team-notice-composition");
const { createIssueDueDocumentHandler } = await import("@core/src/features/invoicing/due-document-composition");
const { createSendTaxSubmissionHandler } = await import("@core/src/features/invoicing/tax-submission-composition");
const { automaticIssue, runTaxSubmissionChecks, saleDocuments } = await import("@core/src/features/invoicing/sale-document-composition");
const { checkConfiguredTaxDocument } = await import("@core/src/features/invoicing/tax-document-problems-composition");
const { runTaxDocumentCheck } = await import("@core/src/features/invoicing/presentation/tax-documents-command");
const { listCompaniesWithDueChecks } = await import("@core/src/features/invoicing/infrastructure/tax-submission-checks-repository");
const { hashToken, parseTraceReaders } = await import("@core/src/shared/infrastructure/reader-token");

const sendHandler = createSendTaxSubmissionHandler(orders, publishApplicationEvent);
const issueHandler = createIssueDueDocumentHandler(orders, { publish: publishApplicationEvent, recordTeamNotice });
const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Verdict tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const never = new AbortController().signal;
const metadata = () => ({ eventId: randomUUID(), occurredAt: new Date().toISOString() });
const context = { signal: never, attempt: 1 };
let published: { name: string; companyId: string }[] = [];
const noticesPublished = (company: Company) => published.filter((event) => event.name === "team_notice_due" && event.companyId === company.id);

beforeAll(async () => { await admin.connect(); });
beforeEach(() => {
  published = [];
  fake.reset();
  fake.script.token = sentinel;
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => { published.push({ name, companyId: payload.companyId }); return ok(undefined); });
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await cleanupCompanies(); await admin.end(); await fake.close(); });

const access = (company: Company) => ({ companyId: company.id as CompanyId, userId: company.sellerId as UserId });
const seller = (company: Company) => ({ ...access(company), country: company.country });
const switchTo = (company: Company, on: boolean) => asSeller(company, () => automaticIssue.change(seller(company), { on }));
const read = (company: Company) => asSeller(company, () => automaticIssue.read(seller(company)));
const deliver = async (company: Company, orderId: string) => {
  expect(await asSeller(company, () => orders.deliver(orderId as OrderId, access(company)))).toMatchObject({ success: true });
};
const issueDue = (company: Company, orderId: string) => issueHandler({ companyId: company.id as CompanyId, orderId: orderId as OrderId }, metadata(), context);
const send = (company: Company, saleDocumentId: string) => sendHandler({ companyId: company.id, saleDocumentId } as never, metadata(), context);
const documentOf = async (orderId: string) => (await admin.query(`SELECT id, series || '-' || number AS number FROM "SaleDocument" WHERE "orderId" = $1`, [orderId])).rows[0] as { id: string; number: string };
const noticesOf = async (company: Company) => (await admin.query(`SELECT kind, "orderId", "dedupeKey" FROM "TeamNotice" WHERE "companyId" = $1 ORDER BY "dedupeKey"`, [company.id])).rows;
const checkNow = (company: Company, orderId: string, saleDocumentId: string) => asSeller(company, () => saleDocuments.checkTaxSubmission(seller(company), { orderId: orderId as OrderId, saleDocumentId: saleDocumentId as SaleDocumentId }, never));

/** A boleta the seller issues by hand: not sent yet. */
async function issueByHand(company: Company) {
  const orderId = await newOrder(company, { total: 43 });
  const post = (body: unknown) => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId },
    request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
  const { digest } = await (await post({ intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
  const saleDocumentId = randomUUID();
  await post({ intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest });
  return { orderId, saleDocumentId };
}
/** A paid order delivered with the setting on, and the boleta Yoyos issued for it, not sent yet. */
async function issuedByYoyos(company: Company) {
  const orderId = await newOrder(company, { total: 43 });
  await deliver(company, orderId);
  await issueDue(company, orderId);
  return { orderId, saleDocumentId: (await documentOf(orderId)).id };
}

test("without complete fiscal data the setting cannot be switched on and can be switched off", async () => {
  const without = await newCompany("PE", false);
  expect(await read(without)).toMatchObject({ data: { on: false, availability: "profile_incomplete" } });
  expect(await switchTo(without, true)).toMatchObject({ success: false, error: { code: "AUTOMATIC_ISSUE_UNAVAILABLE", reason: "profile_incomplete" } });
  expect(await switchTo(without, false)).toMatchObject({ success: true });

  const company = await newCompany();
  expect(await switchTo(company, true)).toMatchObject({ success: true });
  const since = async () => (await admin.query(`SELECT "automaticIssueSince" FROM "Company" WHERE id = $1`, [company.id])).rows[0].automaticIssueSince as Date | null;
  const first = await since();
  expect(first).toBeInstanceOf(Date);
  expect(await switchTo(company, true)).toMatchObject({ success: true });
  expect(await since()).toEqual(first);

  await admin.query(`UPDATE "FiscalProfile" SET "providerDataSent" = false WHERE "companyId" = $1`, [company.id]);
  expect(await read(company)).toMatchObject({ data: { on: true, availability: "not_active" } });
  expect(await switchTo(company, false)).toMatchObject({ success: true });
  expect(await since()).toBeNull();
  expect(await switchTo(company, true)).toMatchObject({ success: false, error: { reason: "not_active" } });
});

test("the settings action switches it for an administrator and refuses a seller with 403", async () => {
  const company = await newCompany();
  const post = (role: "admin" | "seller") => asSeller(company, () => settingsAction({
    context: { get: () => ({ company: { id: company.id, country: "PE" }, user: { id: company.sellerId }, permissions: permissionsOf(role) }) },
    request: new Request("http://localhost/settings/invoicing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ intent: "automatic_issue", on: true }) }),
  } as unknown as ActionFunctionArgs));
  await expect(post("seller")).rejects.toMatchObject({ init: { status: 403 } });
  expect(await read(company)).toMatchObject({ data: { on: false } });
  expect(await post("admin")).toEqual({ saved: { on: true, availability: "available" } });
});

test("a rejection notifies once, by the verdict or by the delivery, and only with the setting on", async () => {
  const company = await newCompany();
  await switchTo(company, true);
  // Refused as it is sent, before its order is delivered.
  const refused = await issueByHand(company);
  fake.script.documentos = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
  await send(company, refused.saleDocumentId);
  const notice = { kind: "document_rejected", orderId: refused.orderId, dedupeKey: `document_rejected:${refused.saleDocumentId}` };
  expect(await noticesOf(company)).toEqual([notice]);
  expect(noticesPublished(company)).toHaveLength(1);
  await deliver(company, refused.orderId);
  await issueDue(company, refused.orderId);
  expect(await noticesOf(company)).toEqual([notice]);

  // Refused by a later check of an issued one.
  fake.script.documentos = () => ({ kind: "success" });
  const later = await issueByHand(company);
  await send(company, later.saleDocumentId);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
  expect(await checkNow(company, later.orderId, later.saleDocumentId)).toMatchObject({ success: true });
  expect(await noticesOf(company)).toHaveLength(2);

  const off = await newCompany();
  const silent = await issueByHand(off);
  fake.script.documentos = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
  await send(off, silent.saleDocumentId);
  expect((await admin.query(`SELECT status FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [silent.saleDocumentId])).rows[0].status).toBe("rejected");
  expect(await noticesOf(off)).toEqual([]);
});

// The automatic match leaves the request not attended (see the wallet match tests): here the column stands for it.
test("a document issued by an automatic payment asks the seller to send it and one delivered on a screen does not", async () => {
  const company = await newCompany();
  await switchTo(company, true);
  const automatic = await issuedByYoyos(company);
  const attended = await issuedByYoyos(company);
  const handedOver = await issuedByYoyos(company);
  await admin.query(`UPDATE "OrderDocumentRequest" SET attended = false WHERE "orderId" = ANY($1::uuid[])`, [[automatic.orderId, handedOver.orderId]]);
  await admin.query(`UPDATE "SaleDocumentShare" SET "handedOverAt" = now() WHERE "saleDocumentId" = $1`, [handedOver.saleDocumentId]);
  expect(await noticesOf(company)).toEqual([]);
  for (const document of [automatic, attended, handedOver]) await send(company, document.saleDocumentId);
  const notice = { kind: "document_to_send", orderId: automatic.orderId, dedupeKey: `document_to_send:${automatic.saleDocumentId}` };
  expect(await noticesOf(company)).toEqual([notice]);
  expect(noticesPublished(company)).toHaveLength(1);
});

/** Runs `work` while another connection holds an uncommitted notice with the same key, so writing it runs out of time. */
async function whileTheNoticeIsHeld(company: Company, saleDocumentId: string, work: () => Promise<unknown>): Promise<void> {
  const holder = new pg.Client({ connectionString: adminUrl });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    // No order on it: it must not hold the order row the verdict locks.
    await holder.query(`INSERT INTO "TeamNotice" ("companyId", id, kind, data, "dedupeKey") VALUES ($1, $2, 'document_rejected', '{}', $3)`,
      [company.id, randomUUID(), `document_rejected:${saleDocumentId}`]);
    await work();
  } finally {
    await holder.query("ROLLBACK");
    await holder.end();
  }
}

test("a notice that cannot be written does not undo the verdict", async () => {
  const company = await newCompany();
  await switchTo(company, true);
  const verdictOf = async (orderId: string, saleDocumentId: string) => (await admin.query(
    `SELECT s.status, s."rejectionReason", o."taxSubmissionLock" FROM "TaxSubmission" s, "Order" o WHERE s."saleDocumentId" = $1 AND o.id = $2`, [saleDocumentId, orderId])).rows[0];
  const rejected = { status: "rejected", taxSubmissionLock: null };

  // A first send answered as a duplicate has no second chance: a later lookup would find the other document.
  const duplicate = await issueByHand(company);
  fake.script.documentos = () => ({ kind: "failure", mensaje: "El documento ya existe" });
  await whileTheNoticeIsHeld(company, duplicate.saleDocumentId, () => send(company, duplicate.saleDocumentId));
  expect(await verdictOf(duplicate.orderId, duplicate.saleDocumentId)).toMatchObject({ ...rejected, rejectionReason: "duplicate_number" });

  fake.script.documentos = () => ({ kind: "success" });
  const later = await issueByHand(company);
  await send(company, later.saleDocumentId);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
  await whileTheNoticeIsHeld(company, later.saleDocumentId, async () => {
    expect(await checkNow(company, later.orderId, later.saleDocumentId)).toMatchObject({ success: true });
  });
  expect(await verdictOf(later.orderId, later.saleDocumentId)).toMatchObject(rejected);

  expect(await noticesOf(company)).toEqual([]);
  expect(noticesPublished(company)).toEqual([]);
});

test("the check command learns that an accepted document was voided, and the scheduled checks do not look it up", async () => {
  const company = await newCompany();
  await switchTo(company, true);
  const { orderId, saleDocumentId } = await issueByHand(company);
  await send(company, saleDocumentId);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "05", descripcionEstado: "ACEPTADO" });
  expect(await checkNow(company, orderId, saleDocumentId)).toMatchObject({ success: true });
  const { number } = await documentOf(orderId);
  const row = async () => (await admin.query(`SELECT status, "taxAuthorityStatus", "nextCheckAt" FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [saleDocumentId])).rows[0];
  expect(await row()).toEqual({ status: "issued", taxAuthorityStatus: "accepted", nextCheckAt: null });

  fake.script.consulta = () => ({ kind: "success", tipoEstado: "11", descripcionEstado: "ANULADO" });
  const lookups = () => fake.requests.filter((request) => request.path.includes("consulta")).length;
  const before = lookups();
  expect((await runTaxSubmissionChecks(never, { listCompaniesWithDueChecks: async (now) => {
    const listed = await listCompaniesWithDueChecks(now);
    return listed.success ? ok(listed.data.filter((id) => id === company.id)) : listed;
  } }))?.success).toBe(true);
  expect(lookups()).toBe(before);

  const out: string[] = [];
  const command = { readers: parseTraceReaders(`Ana:${hashToken("ana-token")}`), osUser: "jorge", token: async () => "ana-token", print: (text: string) => out.push(text), fail: (text: string) => out.push(text) };
  expect(await runTaxDocumentCheck({ ...command, args: ["--company", company.id, "--document", number], check: checkConfiguredTaxDocument })).toBe(0);
  expect(out.join("")).toBe(`Boleta ${number}: anulada.\n`);
  expect(await row()).toMatchObject({ status: "issued", taxAuthorityStatus: "voided" });
  expect(await noticesOf(company)).toEqual([]);
});
