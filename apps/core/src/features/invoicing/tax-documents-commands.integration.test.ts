import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { ActionFunctionArgs } from "react-router";

/** The server commands that list and check failed documents, against the real database and a fake provider. */
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { action: saleDocumentAction } = await import("@core/app/routes/order-sale-documents");
const { action: checkAction } = await import("@core/app/routes/order-sale-documents-check");
const { deferCheck, listCompaniesWithDueChecks } = await import("@core/src/features/invoicing/infrastructure/tax-submission-checks-repository");
const { withTenantIsolation } = await import("@core/src/shared/infrastructure/persistance");
const { log } = await import("@core/src/shared/infrastructure/logger");
const { hashToken, parseTraceReaders } = await import("@core/src/shared/infrastructure/reader-token");
const { runTaxSubmissionChecks } = await import("@core/src/features/invoicing/sale-document-composition");
const { listConfiguredTaxDocumentProblems, checkConfiguredTaxDocument } = await import("@core/src/features/invoicing/tax-document-problems-composition");
const { runTaxDocumentCheck, runTaxDocumentsReport } = await import("@core/src/features/invoicing/presentation/tax-documents-command");
const { orders, publishApplicationEvent } = await import("@core/src/features/orders/composition");
const { createSendTaxSubmissionHandler } = await import("@core/src/features/invoicing/tax-submission-composition");
const sendHandler = createSendTaxSubmissionHandler(orders, publishApplicationEvent);

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Command tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const never = new AbortController().signal;
const readers = parseTraceReaders(`Ana:${hashToken("ana-token")}`);
// Integration files run in parallel on one database: every scheduled run lists only this file's companies.
const mine = new Set<string>();
const createCompany = async () => { const company = await newCompany(); mine.add(company.id); return company; };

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
/** A send given up because the provider refused the company's access. */
async function giveUp(company: Company, saleDocumentId: string) {
  fake.script.token = "another-token";
  for (let attempt = 1; attempt <= 4; attempt += 1) await send(company, saleDocumentId, attempt);
  fake.script.token = sentinel;
}
/** An issued document past the three days: confirmation still pending and no check scheduled. */
async function stopChecks(company: Company, saleDocumentId: string) {
  await send(company, saleDocumentId);
  await admin.query(`UPDATE "TaxSubmission" SET "issuedAt" = now() - interval '4 days', "taxAuthorityStatus" = 'pending', "nextCheckAt" = NULL, "checkClaimedUntil" = NULL WHERE "saleDocumentId" = $1`, [saleDocumentId]);
}
const runScheduled = async () => {
  const result = await runTaxSubmissionChecks(never, {
    republishClaimed: async (companyId, submission) => { await withTenantIsolation(companyId, () => deferCheck(submission.saleDocumentId, new Date(Date.now() + 300_000))); return ok(null); },
    listCompaniesWithDueChecks: async (now) => { const listed = await listCompaniesWithDueChecks(now); return listed.success ? ok(listed.data.filter((id) => mine.has(id))) : listed; },
  });
  expect(result?.success).toBe(true);
};

const rowOf = async (id: string) => (await admin.query(`SELECT status, "nextCheckAt", "checkClaimedUntil", "lastCheckedAt", "unconfirmedAt", "lastSentAt" FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [id])).rows[0];
const numberOf = async (id: string) => (await admin.query(`SELECT series || '-' || number AS document FROM "SaleDocument" WHERE id = $1`, [id])).rows[0].document as string;

function operator() {
  const out: string[] = [];
  return { out, command: { readers, osUser: "jorge", token: async () => "ana-token", print: (text: string) => out.push(text), fail: (text: string) => out.push(text) } };
}
const report = async (args: readonly string[]) => {
  const world = operator();
  expect(await runTaxDocumentsReport({ ...world.command, args, report: listConfiguredTaxDocumentProblems })).toBe(0);
  return world.out.join("");
};
const check = async (company: Company, document: string) => {
  const world = operator();
  expect(await runTaxDocumentCheck({ ...world.command, args: ["--company", company.id, "--document", document], check: checkConfiguredTaxDocument })).toBe(0);
  return world.out.join("");
};

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; });
afterAll(async () => { vi.restoreAllMocks(); await cleanupCompanies(); await admin.end(); await fake.close(); });

test("the report lists problems of two companies, latest first, with the provider's text and the last and next check", async () => {
  const first = await createCompany();
  const second = await createCompany();
  const doubted = (await issue(first)).saleDocumentId;
  fake.script.documentos = () => ({ kind: "hang" });
  fake.script.consulta = () => ({ kind: "status", status: 502 });
  process.env.INVOICING_SEND_TIMEOUT_MS = "800";
  await admin.query(`UPDATE "TaxSubmission" SET status = 'unconfirmed', "failureReason" = 'no_response', "lastSentAt" = now() - interval '2 hours', "unconfirmedAt" = now() - interval '2 hours', "nextCheckAt" = now() - interval '1 second' WHERE "saleDocumentId" = $1`, [doubted]);
  await runScheduled();
  const rejected = (await issue(second)).saleDocumentId;
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now() - interval '1 hour', "rejectionReason" = 'provider_rejected', "providerMessage" = 'RUC del cliente no válido', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [rejected]);
  const old = (await issue(second)).saleDocumentId;
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now() - interval '40 days', "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [old]);

  const listed = await listConfiguredTaxDocumentProblems({ companyId: null, problem: null, rejectedSince: null });
  if (!listed.success) throw new Error("list failed");
  const ours = listed.data.entries.filter((entry) => entry.companyId === first.id || entry.companyId === second.id);
  expect(ours.map((entry) => entry.saleDocumentId)).toEqual([rejected, doubted]);
  expect(ours[0]).toMatchObject({ providerText: "RUC del cliente no válido", lastCheckedAt: null, cause: { kind: "rejected" } });
  expect(ours[1]).toMatchObject({ lastCheckedAt: expect.any(Date), nextCheckAt: expect.any(Date), cause: { kind: "unconfirmed" } });

  expect(await report(["--company", second.id])).toContain("Detalle: RUC del cliente no válido");
  expect((await report(["--company", second.id])).match(/^Documento:/gm)).toHaveLength(1);
  const earlier = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  expect((await report(["--company", second.id, "--since", earlier])).match(/^Documento:/gm)).toHaveLength(2);
  expect(await report(["--company", second.id, "--problem", "send-stopped"])).toBe("Ninguna con estos filtros.\n");
});

test("checking a document with stopped checks finds it accepted and it leaves the list", async () => {
  const company = await createCompany();
  const { saleDocumentId } = await issue(company);
  await stopChecks(company, saleDocumentId);
  expect(await report(["--company", company.id, "--problem", "checks-stopped"])).toContain("Comprobaciones detenidas");
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "05", descripcionEstado: "ACEPTADO" });
  const document = await numberOf(saleDocumentId);
  expect(await check(company, document)).toBe(`Boleta ${document}: emitida.\n`);
  expect((await rowOf(saleDocumentId)).lastCheckedAt).not.toBeNull();
  expect(await report(["--company", company.id])).toBe("Ninguna con estos filtros.\n");
});

test("checking a stopped send writes nothing, and no later run sends it", async () => {
  const company = await createCompany();
  const { saleDocumentId } = await issue(company);
  await giveUp(company, saleDocumentId);
  const before = await rowOf(saleDocumentId);
  expect(before).toMatchObject({ status: "queued", nextCheckAt: null });
  const calls = fake.requests.length;
  expect(await check(company, await numberOf(saleDocumentId))).toBe("Yoyos ya no envía este documento. Resuélvelo en Factpro.\n");
  await runScheduled();
  expect(await rowOf(saleDocumentId)).toEqual(before);
  expect(fake.requests).toHaveLength(calls);
  expect(await report(["--company", company.id])).toContain("Envío detenido");
});

test("Comprobar ahora on a given-up document no longer schedules it again", async () => {
  const company = await createCompany();
  const { orderId, saleDocumentId } = await issue(company);
  await giveUp(company, saleDocumentId);
  const calls = fake.requests.length;
  const response = await asSeller(company, () => checkAction({ context: contextOf(company), params: { orderId },
    request: new Request(`http://localhost/orders/${orderId}/sale-documents/check`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ saleDocumentId }) }) } as unknown as ActionFunctionArgs));
  expect((response as Response).status).toBeGreaterThanOrEqual(400);
  expect(await rowOf(saleDocumentId)).toMatchObject({ status: "queued", nextCheckAt: null, checkClaimedUntil: null });
  await runScheduled();
  expect(fake.requests).toHaveLength(calls);
});

test("a document number of another company does not exist for this one", async () => {
  const company = await createCompany();
  const other = await createCompany();
  const { saleDocumentId } = await issue(company);
  expect(await check(other, await numberOf(saleDocumentId))).toBe("No existe ese documento en esa empresa.\n");
  expect(await checkConfiguredTaxDocument({ companyId: randomUUID() as CompanyId, series: "B001" as never, number: 124 as never })).toMatchObject({ success: false, error: { code: "DOCUMENT_NOT_FOUND" } });
});

test("each query logs the reader and never the provider's text or the token", async () => {
  const company = await createCompany();
  const { saleDocumentId } = await issue(company);
  await admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "providerMessage" = 'texto-del-proveedor', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [saleDocumentId]);
  const lines: unknown[] = [];
  const spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(log, level).mockImplementation((...args: unknown[]) => { lines.push(args); }));
  expect(await report(["--company", company.id])).toContain("texto-del-proveedor");
  expect(await check(company, await numberOf(saleDocumentId))).toBe("Este documento no se puede comprobar.\n");
  spies.forEach((spy) => spy.mockRestore());
  const logged = JSON.stringify(lines);
  expect(logged).toContain('"event":"tax_documents_reported","reader":"Ana"');
  expect(logged).toContain('"event":"tax_document_checked","reader":"Ana"');
  expect(logged).not.toContain("texto-del-proveedor");
  expect(logged).not.toContain("ana-token");
  expect(logged).not.toContain(sentinel);
});
