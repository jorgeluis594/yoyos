import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { asSeller, cleanupCompanies, contextOf, newCompany as createCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import { problemOf } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { SendTaxSubmissionAlertsDeps, TaxDocumentProblemNotice } from "@core/src/features/invoicing/application/send-tax-submission-alerts";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { ActionFunctionArgs } from "react-router";

/** The alerts of failed boletas and facturas against the real database: the stored submissions are the source, the alert rows the record of what was emailed. */
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
// A send that never gets an answer ends in a second, not in the production 22 s.
process.env.INVOICING_SEND_TIMEOUT_MS = "800";
const { action: saleDocumentAction } = await import("@core/app/routes/order-sale-documents");
const { deferCheck } = await import("@core/src/features/invoicing/infrastructure/tax-submission-checks-repository");
const { listCompaniesWithDueChecks } = await import("@core/src/features/invoicing/infrastructure/tax-submission-checks-repository");
const { findUnrecordedProblems, listCompaniesWithDueAlerts, settleAlert } = await import("@core/src/features/invoicing/infrastructure/tax-submission-alerts-repository");
const { saleDocumentRepository } = await import("@core/src/features/invoicing/infrastructure/sale-document-repository");
const { prisma, withTenantIsolation } = await import("@core/src/shared/infrastructure/persistance");
const { runTaxSubmissionChecks } = await import("@core/src/features/invoicing/sale-document-composition");
const { runTaxSubmissionAlerts } = await import("@core/src/features/invoicing/tax-document-problems-composition");
const { orders, publishApplicationEvent } = await import("@core/src/features/orders/composition");
const { createSendTaxSubmissionHandler } = await import("@core/src/features/invoicing/tax-submission-composition");
const sendHandler = createSendTaxSubmissionHandler(orders, publishApplicationEvent);

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Alert tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const never = new AbortController().signal;
// Integration files run in parallel on one database: every run lists only this file's companies.
const mine = new Set<string>();
const newCompany = async () => { const company = await createCompany(); mine.add(company.id); return company; };

async function issue(company: Company) {
  const orderId = await newOrder(company);
  const post = (body: unknown) => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId },
    request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
  const { digest } = await (await post({ intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
  const saleDocumentId = randomUUID();
  await post({ intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest });
  return { orderId, saleDocumentId };
}
const send = (company: Company, saleDocumentId: string, attempt = 1) => sendHandler({ companyId: company.id, saleDocumentId } as never, { eventId: "e", occurredAt: new Date().toISOString() }, { signal: never, attempt });
const due = (id: string) => admin.query(`UPDATE "TaxSubmission" SET "nextCheckAt" = now() - interval '1 second', "checkClaimedUntil" = NULL WHERE "saleDocumentId" = $1`, [id]);
const check = async () => {
  const result = await runTaxSubmissionChecks(never, {
    republishClaimed: async (companyId, submission) => { await withTenantIsolation(companyId, () => deferCheck(submission.saleDocumentId, new Date(Date.now() + 300_000))); return ok(null); },
    listCompaniesWithDueChecks: async (now) => { const listed = await listCompaniesWithDueChecks(now); return listed.success ? ok(listed.data.filter((id) => mine.has(id))) : listed; },
  });
  expect(result?.success).toBe(true);
};
const sent: Array<{ notice: TaxDocumentProblemNotice; key: string }> = [];
const notifyProblem: SendTaxSubmissionAlertsDeps["notifyProblem"] = async (notice, key) => { if (mine.has(notice.companyId)) sent.push({ notice, key }); return ok(null); };
const alert = async (overrides: Partial<SendTaxSubmissionAlertsDeps> = {}) => {
  const result = await runTaxSubmissionAlerts(never, { notifyProblem, ...overrides,
    listCompaniesWithDueAlerts: async (now) => { const listed = await listCompaniesWithDueAlerts(now); return listed.success ? ok(listed.data.filter((id) => mine.has(id))) : listed; } });
  expect(result.success).toBe(true);
};
const alertRows = async (id: string) => (await admin.query(`SELECT problem, reason, status, attempts, "startedAt" FROM "TaxSubmissionAlert" WHERE "saleDocumentId" = $1 ORDER BY problem`, [id])).rows;
const keysOf = (id: string) => sent.map((entry) => entry.key).filter((key) => key.includes(id));

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; sent.length = 0; });
afterAll(async () => { vi.restoreAllMocks(); await cleanupCompanies(); await admin.end(); await fake.close(); });

test("the problem states in SQL are the ones the domain recognizes", async () => {
  const company = await newCompany();
  const { saleDocumentId } = await issue(company);
  const provider = JSON.stringify({ filename: "f", hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } });
  const past = "2026-12-01T15:00:00Z";
  const next = [null, "2027-01-01T00:00:00Z"];
  const states = [
    ...next.flatMap((nextCheckAt) => [null, "no_response"].flatMap((failureReason) => [
      { status: "queued", nextCheckAt, failureReason }, { status: "unconfirmed", nextCheckAt, failureReason, unconfirmedAt: past }])),
    { status: "rejected", nextCheckAt: null, failureReason: null, rejectedAt: past, rejectionReason: "provider_rejected" },
    ...next.flatMap((nextCheckAt) => ["pending", "accepted", "voided"].flatMap((taxAuthorityStatus) => [null, past].map((xmlStoredAt) => (
      { status: "issued", nextCheckAt, failureReason: null, issuedAt: past, provider, taxAuthorityStatus, xmlStoredAt })))),
  ];
  let problems = 0;
  for (const state of states) {
    const row = { unconfirmedAt: null, rejectedAt: null, rejectionReason: null, issuedAt: null, provider: null, taxAuthorityStatus: null, xmlStoredAt: null, ...state };
    const columns = Object.keys(row);
    await admin.query(`UPDATE "TaxSubmission" SET ${columns.map((column, index) => `"${column}" = $${index + 2}`).join(", ")} WHERE "saleDocumentId" = $1`, [saleDocumentId, ...Object.values(row)]);
    await asSeller(company, async () => {
      const stored = await saleDocumentRepository.findTaxSubmission(saleDocumentId as SaleDocumentId);
      const found = await findUnrecordedProblems(company.id as CompanyId, new Date());
      if (!stored.success || !stored.data || !found.success) throw new Error("the read failed");
      const expected = problemOf(stored.data.submission) !== null;
      if (expected) problems += 1;
      expect(found.data.submissions.length === 1, JSON.stringify(state)).toBe(expected);
    });
    const listed = await listCompaniesWithDueAlerts(new Date());
    expect(listed.success && listed.data.includes(company.id as CompanyId), JSON.stringify(state)).toBe(problemOf((await asSeller(company, async () => {
      const stored = await saleDocumentRepository.findTaxSubmission(saleDocumentId as SaleDocumentId);
      return stored.success && stored.data ? stored.data.submission : null;
    }))!) !== null);
  }
  expect(problems).toBeGreaterThan(5);
  await admin.query(`UPDATE "TaxSubmission" SET status = 'queued', "nextCheckAt" = now() + interval '1 day', "issuedAt" = NULL, "xmlStoredAt" = NULL WHERE "saleDocumentId" = $1`, [saleDocumentId]);
});

test("a send the provider does not answer produces one alert, and twelve inconclusive checks add none", async () => {
  const company = await newCompany();
  const { orderId, saleDocumentId } = await issue(company);
  fake.script.documentos = async () => ({ kind: "hang" });
  await send(company, saleDocumentId);
  await alert();
  const number = (await admin.query(`SELECT number FROM "Order" WHERE id = $1`, [orderId])).rows[0].number;
  expect(sent.map((entry) => entry.notice)).toEqual([expect.objectContaining({ companyName: "TaxSubmissions test", orderNumber: Number(number), series: "B001", number: 124,
    cause: { kind: "unconfirmed", reason: "no_response" } })]);
  for (let pass = 0; pass < 12; pass += 1) { await due(saleDocumentId); await check(); await alert(); }
  expect(keysOf(saleDocumentId)).toEqual([`tax-submission-alert:${saleDocumentId}:unconfirmed`]);
  expect(await alertRows(saleDocumentId)).toEqual([expect.objectContaining({ problem: "unconfirmed", reason: "no_response", status: "sent", attempts: 1 })]);
});

test("a document issued normally never gets an alert row", async () => {
  const company = await newCompany();
  const { saleDocumentId } = await issue(company);
  await alert();
  await send(company, saleDocumentId);
  await alert();
  expect((await admin.query(`SELECT status FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [saleDocumentId])).rows[0].status).toBe("issued");
  expect(await alertRows(saleDocumentId)).toEqual([]);
  expect(sent).toEqual([]);
});

test("an issued document past three days without confirmation is alerted once the check ends, not between the lookup and the XML", async () => {
  const company = await newCompany();
  const { saleDocumentId } = await issue(company);
  await send(company, saleDocumentId);
  await admin.query(`UPDATE "TaxSubmission" SET "issuedAt" = now() - interval '4 days', "taxAuthorityStatus" = 'pending', "nextCheckAt" = NULL, "checkClaimedUntil" = now() + interval '1 minute' WHERE "saleDocumentId" = $1`, [saleDocumentId]);
  await alert();
  expect(await alertRows(saleDocumentId)).toEqual([]);
  await due(saleDocumentId);
  await check();
  expect((await admin.query(`SELECT "nextCheckAt", "checkClaimedUntil" FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [saleDocumentId])).rows[0]).toEqual({ nextCheckAt: null, checkClaimedUntil: null });
  await alert();
  await alert();
  expect(await alertRows(saleDocumentId)).toEqual([expect.objectContaining({ problem: "checks_stopped", reason: "tax_authority_silent", status: "sent" })]);
  expect(keysOf(saleDocumentId)).toHaveLength(1);
});

test("a send given up for a refused access is alerted with that reason and stays queued", async () => {
  const company = await newCompany();
  const { saleDocumentId } = await issue(company);
  fake.script.token = "another-token";
  for (let attempt = 1; attempt <= 4; attempt += 1) await send(company, saleDocumentId, attempt);
  await alert();
  expect(await alertRows(saleDocumentId)).toEqual([expect.objectContaining({ problem: "send_stopped", reason: "access_refused", status: "sent" })]);
  expect((await admin.query(`SELECT status, "nextCheckAt" FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [saleDocumentId])).rows[0]).toEqual({ status: "queued", nextCheckAt: null });
});

test("a crash between the email and its record sends the same idempotency key again", async () => {
  const company = await newCompany();
  const { saleDocumentId } = await issue(company);
  fake.script.token = "another-token";
  for (let attempt = 1; attempt <= 4; attempt += 1) await send(company, saleDocumentId, attempt);
  await alert({ settleAlert: async () => ({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "crashed" } }) });
  expect(await alertRows(saleDocumentId)).toEqual([expect.objectContaining({ status: "pending", attempts: 0 })]);
  await alert({ settleAlert: (pending, next) => withTenantIsolation(pending.companyId, () => settleAlert(pending, next)) });
  await alert();
  expect(keysOf(saleDocumentId)).toEqual([`tax-submission-alert:${saleDocumentId}:send_stopped`, `tax-submission-alert:${saleDocumentId}:send_stopped`]);
  expect(sent[0]!.notice).toEqual(sent[1]!.notice);
});

test("the companies function returns ids only, and alerts of one company are invisible to another", async () => {
  const company = await newCompany();
  const other = await newCompany();
  const { saleDocumentId } = await issue(company);
  fake.script.documentos = async () => ({ kind: "hang" });
  await send(company, saleDocumentId);
  const listed = await admin.query(`SELECT * FROM public.invoicing_companies_with_due_alerts(now())`);
  expect(listed.fields.map((field) => field.name)).toEqual(["invoicing_companies_with_due_alerts"]);
  expect(listed.rows.map((row) => row.invoicing_companies_with_due_alerts)).toContain(company.id);
  await alert();
  expect(await asSeller(company, async () => await prisma.taxSubmissionAlert.count())).toBe(1);
  expect(await asSeller(other, async () => await prisma.taxSubmissionAlert.findMany())).toEqual([]);
});
