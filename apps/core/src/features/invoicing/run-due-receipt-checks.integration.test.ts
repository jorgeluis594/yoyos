import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { asSeller, cleanupCompanies, contextOf, newCompany as createCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/receipt-db.integration";
import { settleAsIssued } from "@core/src/features/invoicing/infrastructure/receipt-settle.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs } from "react-router";

// The wiring reads the invoicing environment once, when it loads: point it at the fake the provider first.
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
const { action: receiptAction } = await import("@core/app/routes/order-receipt");
const { listCompaniesWithDueChecks } = await import("@core/src/features/invoicing/infrastructure/receipt-checks-repository");
const { runReceiptChecks } = await import("@core/src/features/invoicing/receipt-composition");

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Job tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const never = new AbortController().signal;
// Integration files run in parallel on one database: the runs list only this file's companies, so another file's due receipts never count here.
const mine = new Set<string>();
const newCompany = async (...args: Parameters<typeof createCompany>) => { const company = await createCompany(...args); mine.add(company.id); return company; };
const run = async (overrides: Parameters<typeof runReceiptChecks>[1] = {}, signal = never) => {
  const result = await runReceiptChecks(signal, { listCompaniesWithDueChecks: async (now) => {
    const listed = await listCompaniesWithDueChecks(now);
    return listed.success ? { success: true as const, data: listed.data.filter((id) => mine.has(id)) } : listed;
  }, ...overrides });
  if (!result?.success) throw new Error("the run failed");
  return result.data;
};
const post = (company: Company, orderId: string, body: unknown) => asSeller(company, () => receiptAction({ context: contextOf(company), params: { orderId },
  request: new Request(`http://localhost/orders/${orderId}/receipt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
async function issue(company: Company, orderId: string): Promise<string> {
  const { digest } = await (await post(company, orderId, { intent: "preview", receiptKind: "consumer" }) as Response).json() as { digest: string };
  const receiptId = randomUUID();
  const response = await post(company, orderId, { intent: "issue", receiptId, receiptKind: "consumer", buyer: {}, expectedDigest: digest }) as Response;
  expect((await response.json() as { receipt: { status: string } }).receipt.status).toBe("queued");
  await settleAsIssued(admin, fake, receiptId);
  return receiptId;
}
/** A document that stays `queued`: nothing sends it in this task, so a run only moves its next due time. */
async function issueQueued(company: Company, orderId: string): Promise<string> {
  const id = await issue(company, orderId);
  await admin.query(`UPDATE "ElectronicReceipt" SET status = 'queued', "issuedAt" = NULL, provider = NULL, "taxAuthorityStatus" = NULL, "taxAuthorityCode" = NULL, "taxAuthorityDescription" = NULL, "lastSentAt" = NULL, "pdfSource" = 'own', "nextCheckAt" = now() - interval '1 second' WHERE id = $1`, [id]);
  await admin.query(`UPDATE "Order" SET "receiptLock" = $2 WHERE id = $1`, [orderId, { receiptId: id, status: "in_doubt" }]);
  return id;
}
const row = async (id: string) => (await admin.query(`SELECT * FROM "ElectronicReceipt" WHERE id = $1`, [id])).rows[0];
const orderLock = async (orderId: string) => (await admin.query(`SELECT "receiptLock" FROM "Order" WHERE id = $1`, [orderId])).rows[0].receiptLock;
const consultas = () => fake.requests.filter((request) => request.path === "/api/v2/consulta");
const keyOf = (request: { body: unknown }) => { const { serie, numero } = request.body as { serie: string; numero: number }; return `${serie}-${numero}`; };

/** Puts an issued receipt back in the state a crash after the provider's answer leaves: `unconfirmed` and due, with no provider record and no XML. */
async function makeUnconfirmed(id: string, orderId: string) {
  await admin.query(`DELETE FROM "ElectronicReceiptXml" WHERE "receiptId" = $1`, [id]);
  await admin.query(`UPDATE "ElectronicReceipt" SET status = 'unconfirmed', "issuedAt" = NULL, provider = NULL, "taxAuthorityStatus" = NULL, "taxAuthorityCode" = NULL, "taxAuthorityDescription" = NULL, "xmlStoredAt" = NULL, "amountsCheck" = NULL,
    "unconfirmedAt" = now() - interval '10 minutes', "requestedAt" = now() - interval '20 minutes', "lastSentAt" = now() - interval '20 minutes', "nextCheckAt" = now() - interval '1 second' WHERE id = $1`, [id]);
  await admin.query(`UPDATE "Order" SET "receiptLock" = $2 WHERE id = $1`, [orderId, { receiptId: id, status: "in_doubt" }]);
}

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; });
afterAll(async () => { await cleanupCompanies(); await admin.end(); await fake.close(); });

test("the scheduled check resolves an unconfirmed receipt the provider has and stores its XML", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await makeUnconfirmed(id, orderId);
  const output = await run();
  expect(output).toMatchObject({ checked: 1, resolved: 1, budgetExhausted: false });
  expect(await row(id)).toMatchObject({ status: "issued", checkClaimedUntil: null });
  expect((await row(id)).xmlStoredAt).not.toBeNull();
  expect(await orderLock(orderId)).toEqual({ receiptId: id, status: "issued" });
});

test("an unconfirmed receipt the provider does not answer for stays unconfirmed, due again in 5 minutes, and keeps its order frozen", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await makeUnconfirmed(id, orderId);
  fake.script.consulta = () => ({ kind: "status", status: 502 });
  const output = await run();
  expect(output).toMatchObject({ checked: 1, inconclusive: 1 });
  const stored = await row(id);
  expect(stored).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  expect(new Date(stored.nextCheckAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
});

test("a queued document that is due is claimed and deferred to its next delivery time without calling the provider", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issueQueued(company, orderId);
  fake.requests.length = 0;
  const output = await run();
  expect(output).toMatchObject({ checked: 1, inconclusive: 0 });
  expect(fake.requests).toEqual([]);
  const stored = await row(id);
  expect(stored).toMatchObject({ status: "queued", checkClaimedUntil: null });
  expect(new Date(stored.nextCheckAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
  expect(await run()).toMatchObject({ checked: 0 });
});

test("the scheduled check stores the XML of an issued receipt whose first fetch failed", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.xml = "missing";
  const id = await issue(company, orderId);
  expect((await row(id)).xmlStoredAt).toBeNull();
  await admin.query(`UPDATE "ElectronicReceipt" SET "nextCheckAt" = now() - interval '1 second' WHERE id = $1`, [id]);
  fake.script.xml = "ok";
  await run();
  const stored = await row(id);
  expect(stored.xmlStoredAt).not.toBeNull();
  expect(stored).toMatchObject({ checkClaimedUntil: null, amountsCheck: "matches", status: "issued" });
  expect((await admin.query(`SELECT count(*)::int AS n FROM "ElectronicReceiptXml" WHERE "receiptId" = $1`, [id])).rows[0].n).toBe(1);
});

test("a receipt whose XML copy exists without xmlStoredAt is fetched once per due time", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  fake.script.xml = "missing";
  const id = await issue(company, orderId);
  await admin.query(`INSERT INTO "ElectronicReceiptXml" ("companyId", "receiptId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, $2, '<Invoice/>', $3, 10, now())`, [company.id, id, "a".repeat(64)]);
  await admin.query(`UPDATE "ElectronicReceipt" SET "nextCheckAt" = now() - interval '1 second' WHERE id = $1`, [id]);
  fake.script.xml = "ok";
  fake.requests.length = 0;
  const output = await run();
  const xmlRequests = () => fake.requests.filter((request) => request.path.endsWith(".xml"));
  expect(output.checked).toBe(1);
  expect(xmlRequests()).toHaveLength(1);
  const stored = await row(id);
  expect(new Date(stored.nextCheckAt).getTime()).toBeGreaterThan(Date.now());
  expect(stored.checkClaimedUntil).toBeNull();
  expect(await run()).toMatchObject({ checked: 0 });
  expect(xmlRequests()).toHaveLength(1);
});

test("an issued factura that the tax authority rejects in a later check releases the order", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await admin.query(`UPDATE "ElectronicReceipt" SET "nextCheckAt" = now() - interval '1 second' WHERE id = $1`, [id]);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO" });
  await run();
  expect(await row(id)).toMatchObject({ status: "rejected", rejectionReason: "tax_authority_rejected", nextCheckAt: null });
  expect(await orderLock(orderId)).toBeNull();
});

test("after 24 hours of inconclusive lookups the receipt is still looked up, hourly, with no end", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await makeUnconfirmed(id, orderId);
  await admin.query(`UPDATE "ElectronicReceipt" SET "requestedAt" = now() - interval '24 hours 1 minute' WHERE id = $1`, [id]);
  fake.script.consulta = () => ({ kind: "status", status: 503 });
  await run();
  const stored = await row(id);
  expect(stored).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  const wait = new Date(stored.nextCheckAt).getTime() - Date.now();
  expect(wait).toBeGreaterThan(55 * 60_000);
  expect(wait).toBeLessThanOrEqual(60 * 60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
});

test("a run stops at its budget and the next run continues; two overlapping runs look up each receipt once", async () => {
  const company = await newCompany();
  const ids: string[] = [];
  for (let index = 0; index < 10; index++) {
    const orderId = await newOrder(company);
    const id = await issue(company, orderId);
    await makeUnconfirmed(id, orderId);
    ids.push(id);
  }
  fake.script.consultaDelayMs = 250;
  // The production budget scaled down by 45: the cutoff stops new checks, the hard end caps the ones started.
  const budget = { startCutoffMs: 1000, hardEndMs: 1500, perCompanyPerRound: 5, sendTimeoutMs: 22_000 };
  const first = run({ budget });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const second = run({ budget });
  const [one, two] = await Promise.all([first, second]);
  expect(one.checked + two.checked).toBeLessThan(10);
  expect([one.budgetExhausted, two.budgetExhausted]).toContain(true);
  expect(Math.max(one.durationMs, two.durationMs)).toBeLessThan(1500 + 500);
  const afterBoth = consultas().map(keyOf);
  expect(new Set(afterBoth).size).toBe(afterBoth.length);
  // The next run finishes what is left: every receipt was looked up exactly once.
  fake.script.consultaDelayMs = 0;
  await run();
  const all = consultas().map(keyOf);
  expect(all).toHaveLength(10);
  expect(new Set(all).size).toBe(10);
  for (const id of ids) expect(await row(id)).toMatchObject({ status: "issued", checkClaimedUntil: null });
});

test("a scheduled check skips an order a seller holds and retries a minute later without waiting", async () => {
  const company = await newCompany();
  const orderId = await newOrder(company);
  const id = await issue(company, orderId);
  await makeUnconfirmed(id, orderId);
  const holder = new pg.Client({ connectionString: adminUrl });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(`SELECT id FROM "Order" WHERE id = $1 FOR UPDATE`, [orderId]);
    const started = Date.now();
    const output = await run();
    expect(Date.now() - started).toBeLessThan(900);
    expect(output).toMatchObject({ checked: 1, deferredLocked: 1 });
  } finally {
    await holder.query("ROLLBACK");
    await holder.end();
  }
  const stored = await row(id);
  expect(stored).toMatchObject({ status: "unconfirmed", checkClaimedUntil: null });
  const wait = new Date(stored.nextCheckAt).getTime() - Date.now();
  expect(wait).toBeGreaterThan(50_000);
  expect(wait).toBeLessThanOrEqual(60_000);
  expect(await orderLock(orderId)).toMatchObject({ status: "in_doubt" });
});

test("a company whose receipts are checked last in one run goes first in a later run", async () => {
  const a = await newCompany();
  const b = await newCompany();
  const bFiller = await newOrder(b);
  await issue(b, bFiller);
  const [orderA, orderB] = [await newOrder(a), await newOrder(b)];
  const idA = await issue(a, orderA);
  const idB = await issue(b, orderB);
  const due = async () => { for (const [id, orderId] of [[idA, orderA], [idB, orderB]] as const) await makeUnconfirmed(id, orderId); };
  // Both documents exist in the provider (registered by the issues above); only the order of the lookups is under test.
  const orderOf = async (sequence: number) => { fake.requests.length = 0; await due(); await run({ passSequence: () => sequence }); return consultas().map(keyOf); };
  const zero = await orderOf(0);
  const one = await orderOf(1);
  expect([...zero].sort()).toEqual(["B001-124", "B001-125"]);
  expect(zero).toHaveLength(2);
  expect(one).toEqual([...zero].reverse());
});
