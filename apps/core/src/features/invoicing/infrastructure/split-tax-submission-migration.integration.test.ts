import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_split_tax_submission"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

const requestedAt = new Date("2026-12-01T15:00:00Z");
const document = (kind: string, series: string, number: number) => ({ kind, series, number, issuedOn: "2026-12-01", issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" },
  buyer: { kind: "anonymous" }, lines: [], totals: { taxable: { amount: 75.42, currency: "PEN" }, tax: { amount: 13.58, currency: "PEN" }, total: { amount: 89, currency: "PEN" } }, currency: "PEN", payment: "cash" });
const provider = { filename: "20601234567-03-B001-124", hash: "hash", qr: "qr", amountInWords: "OCHENTA Y NUEVE", files: { pdf: "https://files.test/124.pdf", xml: "https://files.test/124.xml", cdr: null } };

/** Applies every migration before the split and seeds production-like rows as the administrator: issued with XML, rejected, unconfirmed and due, and a legacy order with two attempts. */
async function seededDatabase() {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `split_tax_submission_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  migrate(url.toString(), migrations.slice(0, target));
  const company = randomUUID();
  await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [company]);
  const orders = { issued: randomUUID(), rejected: randomUUID(), unconfirmed: randomUUID(), legacy: randomUUID(), plain: randomUUID() };
  for (const [index, order] of Object.values(orders).entries()) {
    await db.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $3, 'PEN', 89, 89, now(), true)`, [order, company, 3000 + index]);
  }
  const ids = { issued: randomUUID(), rejected: randomUUID(), unconfirmed: randomUUID(), legacyRejected: randomUUID(), legacyLive: randomUUID() };
  const insert = async (id: string, orderId: string, kind: string, series: string, number: number, status: string, extra: Record<string, unknown> = {}) => {
    const row = { id, companyId: company, orderId, kind, series, number, status, requestedAt, taxableAmount: 75.42, taxAmount: 13.58, totalAmount: 89, currency: "PEN", pdfSource: "own",
      document: JSON.stringify(document(kind, series, number)), ...extra };
    const columns = Object.keys(row);
    await db.query(`INSERT INTO "SaleDocument" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, position) => `$${position + 1}`).join(", ")})`, Object.values(row));
  };
  await insert(ids.issued, orders.issued, "consumer", "B001", 124, "issued", { issuedAt: requestedAt, lastSentAt: requestedAt, provider: JSON.stringify(provider), taxAuthorityStatus: "accepted", taxAuthorityCode: "05",
    taxAuthorityDescription: "ACEPTADO", xmlStoredAt: requestedAt, amountsCheck: "tax_adjusted", overdueLoggedAt: requestedAt, checkClaimedUntil: new Date("2026-12-01T15:01:00Z") });
  await insert(ids.rejected, orders.rejected, "business", "F001", 37, "rejected", { rejectedAt: requestedAt, rejectionReason: "provider_rejected", providerMessage: "RUC no habido", lastSentAt: requestedAt });
  await insert(ids.unconfirmed, orders.unconfirmed, "consumer", "B001", 125, "unconfirmed", { unconfirmedAt: requestedAt, nextCheckAt: new Date("2026-12-01T15:05:00Z"), lastSentAt: requestedAt });
  await insert(ids.legacyRejected, orders.legacy, "consumer", "B001", 100, "rejected", { rejectedAt: requestedAt, rejectionReason: "provider_rejected", pdfSource: "provider" });
  await insert(ids.legacyLive, orders.legacy, "consumer", "B001", 101, "issued", { issuedAt: requestedAt, provider: JSON.stringify(provider), taxAuthorityStatus: "pending", pdfSource: "provider" });
  await db.query(`INSERT INTO "TaxSubmissionXml" ("companyId", "saleDocumentId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, $2, '<xml/>', 'abc', 6, $3)`, [company, ids.issued, requestedAt]);
  await db.query(`UPDATE "Order" SET "taxSubmissionLock" = $2 WHERE id = $1`, [orders.unconfirmed, { saleDocumentId: ids.unconfirmed, status: "in_doubt" }]);
  const close = async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); };
  return { db, url: url.toString(), company, ids, orders, close };
}

test("the split migration copies every document's delivery state, provider record, tax authority answer and schedule into its submission", async () => {
  expect(target).toBeGreaterThan(0);
  const { db, url, company, ids, close } = await seededDatabase();
  try {
    const before = Object.fromEntries((await db.query(`SELECT * FROM "SaleDocument"`)).rows.map((row: Record<string, unknown>) => [row.id, row])) as Record<string, Record<string, unknown>>;
    migrate(url, [migrations[target]!]);
    const submissions = Object.fromEntries((await db.query(`SELECT * FROM "TaxSubmission"`)).rows.map((row: Record<string, unknown>) => [row.saleDocumentId, row])) as Record<string, Record<string, unknown>>;
    expect(Object.keys(submissions).sort()).toEqual(Object.values(ids).sort());
    const moved = ["companyId", "status", "issuedAt", "unconfirmedAt", "rejectedAt", "amountsCheck", "provider", "taxAuthorityStatus", "taxAuthorityCode", "taxAuthorityDescription", "rejectionReason",
      "providerMessage", "nextCheckAt", "checkClaimedUntil", "xmlStoredAt", "lastSentAt", "overdueLoggedAt"];
    for (const id of Object.values(ids)) for (const column of moved) expect(submissions[id]![column], `${id} ${column}`).toEqual(before[id]![column]);
    expect(submissions[ids.issued]).toMatchObject({ status: "issued", provider, taxAuthorityStatus: "accepted", taxAuthorityCode: "05", amountsCheck: "tax_adjusted", xmlStoredAt: requestedAt });
    expect(submissions[ids.rejected]).toMatchObject({ status: "rejected", rejectionReason: "provider_rejected", providerMessage: "RUC no habido" });
    expect(submissions[ids.unconfirmed]).toMatchObject({ status: "unconfirmed", nextCheckAt: new Date("2026-12-01T15:05:00Z") });
    // The document keeps only its own data; every document is still there with its values.
    const columns = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'SaleDocument'`)).rows.map((row) => row.column_name as string);
    expect(columns.sort()).toEqual(["companyId", "currency", "document", "id", "kind", "number", "orderId", "pdfSource", "requestedAt", "series", "taxAmount", "taxableAmount", "totalAmount"]);
    const documents = (await db.query(`SELECT id, kind, series, number, "totalAmount", "pdfSource" FROM "SaleDocument" ORDER BY number`)).rows;
    expect(documents).toHaveLength(5);
    expect(documents.find((row) => row.id === ids.issued)).toMatchObject({ kind: "consumer", series: "B001", number: "124", totalAmount: "89.00", pdfSource: "own" });
    // The due unconfirmed submission is still listed for the scheduled check.
    expect((await db.query(`SELECT * FROM public.invoicing_companies_with_due_checks($1)`, [new Date("2026-12-02T00:00:00Z")])).rows).toEqual([{ invoicing_companies_with_due_checks: company }]);
    expect((await db.query(`SELECT * FROM public.invoicing_companies_with_due_checks($1)`, [new Date("2026-12-01T00:00:00Z")])).rows).toEqual([]);
  } finally { await close(); }
});

test("after the split migration the XML rows belong to their submissions and every boleta and factura keeps its XML, document and order lock", async () => {
  const { db, url, ids, orders, close } = await seededDatabase();
  try {
    migrate(url, [migrations[target]!]);
    expect((await db.query(`SELECT x."saleDocumentId", x.content, s.status FROM "TaxSubmissionXml" x JOIN "TaxSubmission" s ON s."companyId" = x."companyId" AND s."saleDocumentId" = x."saleDocumentId"`)).rows)
      .toEqual([{ saleDocumentId: ids.issued, content: "<xml/>", status: "issued" }]);
    expect((await db.query(`SELECT confrelid::regclass::text AS target FROM pg_constraint WHERE conname = 'TaxSubmissionXml_companyId_saleDocumentId_fkey'`)).rows).toEqual([{ target: '"TaxSubmission"' }]);
    expect((await db.query(`SELECT "taxSubmissionLock" FROM "Order" WHERE id = $1`, [orders.unconfirmed])).rows).toEqual([{ taxSubmissionLock: { saleDocumentId: ids.unconfirmed, status: "in_doubt" } }]);
    // A document that has a submission cannot be deleted from under it, and the submission is isolated like the document.
    await expect(db.query(`DELETE FROM "SaleDocument" WHERE id = $1`, [ids.issued])).rejects.toThrow(/TaxSubmission_companyId_saleDocumentId_fkey/);
    expect((await db.query(`SELECT c.relrowsecurity, c.relforcerowsecurity FROM pg_class c WHERE c.relname = 'TaxSubmission'`)).rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  } finally { await close(); }
});

test("the database refuses a second own-PDF boleta or factura for the same order and accepts an order with a legacy rejected attempt and its live document", async () => {
  const { db, url, company, ids, orders, close } = await seededDatabase();
  try {
    migrate(url, [migrations[target]!]);
    expect((await db.query(`SELECT count(*)::int AS n FROM "SaleDocument" WHERE "orderId" = $1`, [orders.legacy])).rows[0].n).toBe(2);
    expect(ids.legacyRejected).not.toBe(ids.legacyLive);
    const insert = (orderId: string, number: number, pdfSource: string) => db.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
      VALUES ($1, $2, $3, 'consumer', 'B001', $4, now(), 75.42, 13.58, 89, 'PEN', '{}', $5)`, [randomUUID(), company, orderId, number, pdfSource]);
    // The rejected own-PDF boleta still counts: the order already has its document.
    await expect(insert(orders.issued, 200, "own")).rejects.toThrow(/SaleDocument_tax_order_key/);
    await expect(insert(orders.rejected, 201, "own")).rejects.toThrow(/SaleDocument_tax_order_key/);
    await insert(orders.plain, 202, "own");
    await expect(insert(orders.plain, 203, "own")).rejects.toThrow(/SaleDocument_tax_order_key/);
    await insert(orders.legacy, 204, "provider");
  } finally { await close(); }
});

test("the split migration aborts when the migration role does not bypass row level security", async () => {
  const { db, url, close } = await seededDatabase();
  try {
    const appUrl = new URL(url);
    appUrl.username = "core_app";
    appUrl.password = "core_app_local";
    let stderr = "";
    try { migrate(appUrl.toString(), [migrations[target]!]); } catch (cause) { stderr = String((cause as { stderr?: Buffer }).stderr ?? cause); }
    expect(stderr).toMatch(/must bypass row level security/);
    // Nothing changed: the tables are as after the rename.
    expect((await db.query(`SELECT to_regclass('public."TaxSubmission"') AS name`)).rows).toEqual([{ name: null }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'SaleDocument' AND column_name = 'status'`)).rows[0].n).toBe(1);
  } finally { await close(); }
});

test("the split migration copies only boletas and facturas when sales notes already exist", async () => {
  const { db, url, company, ids, close } = await seededDatabase();
  try {
    // A development database where the sales note migration ran first: the kind and amounts rules allow the sales note.
    await db.query(`ALTER TABLE "SaleDocument" DROP CONSTRAINT "SaleDocument_kind_check", DROP CONSTRAINT "SaleDocument_amounts_check"`);
    const order = randomUUID();
    await db.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, 3999, 'PEN', 89, 89, now(), true)`, [order, company]);
    const note = randomUUID();
    await db.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, status, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
      VALUES ($1, $2, $3, 'sales_note', 'NV01', 1, 'queued', now(), 0, 0, 89, 'PEN', '{}', 'own')`, [note, company, order]);
    migrate(url, [migrations[target]!]);
    const copied = (await db.query(`SELECT "saleDocumentId" FROM "TaxSubmission"`)).rows.map((row) => row.saleDocumentId as string).sort();
    expect(copied).toEqual(Object.values(ids).sort());
    expect(copied).not.toContain(note);
    expect((await db.query(`SELECT kind FROM "SaleDocument" WHERE id = $1`, [note])).rows).toEqual([{ kind: "sales_note" }]);
  } finally { await close(); }
});
