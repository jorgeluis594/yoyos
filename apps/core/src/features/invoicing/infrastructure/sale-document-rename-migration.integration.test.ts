import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";
import { documentFromJson } from "@core/src/features/invoicing/infrastructure/sale-document-rows";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_rename_receipts_to_sale_documents"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

const document = (kind: string, series: string, number: number) => ({ receiptKind: kind, series, number, issuedOn: "2026-12-01", issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" },
  buyer: { kind: "anonymous" }, lines: [], totals: { taxable: { amount: 75.42, currency: "PEN" }, tax: { amount: 13.58, currency: "PEN" }, total: { amount: 89, currency: "PEN" } }, currency: "PEN", payment: "cash" });

/** Applies every migration before the rename and seeds production-like rows as the administrator: issued with XML, rejected, unconfirmed and due, both series, order locks. */
async function seededDatabase() {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `sale_document_rename_${randomUUID().replaceAll("-", "")}`;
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
  await db.query(`INSERT INTO "FiscalProfile" ("companyId", "taxId", "legalName", address, "districtCode", "establishmentCode", "updatedAt", "updatedBy")
    VALUES ($1, '20601234567', 'Kira Store SAC', 'Av. Larco 123', '150122', '0000', now(), $2)`, [company, "seller"]);
  await db.query(`INSERT INTO "ReceiptSeries" ("companyId", "receiptKind", series, "nextNumber") VALUES ($1, 'consumer', 'B001', 126), ($1, 'business', 'F001', 38)`, [company]);
  const ids = { issued: randomUUID(), rejected: randomUUID(), unconfirmed: randomUUID() };
  const orders = { issued: randomUUID(), rejected: randomUUID(), unconfirmed: randomUUID(), plain: randomUUID() };
  const requestedAt = new Date("2026-12-01T15:00:00Z");
  for (const [index, order] of Object.values(orders).entries()) {
    await db.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $3, 'PEN', 89, 89, now(), true)`, [order, company, 2000 + index]);
  }
  const insert = async (id: string, orderId: string, kind: string, series: string, number: number, status: string, extra: Record<string, unknown> = {}) => {
    const row = { id, companyId: company, orderId, receiptKind: kind, series, number, status, requestedAt, taxableAmount: 75.42, taxAmount: 13.58, totalAmount: 89, currency: "PEN", pdfSource: "own",
      document: JSON.stringify(document(kind, series, number)), ...extra };
    const columns = Object.keys(row);
    await db.query(`INSERT INTO "ElectronicReceipt" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, position) => `$${position + 1}`).join(", ")})`, Object.values(row));
  };
  const provider = JSON.stringify({ filename: "f", hash: "h", qr: "q", amountInWords: null, files: { pdf: null, xml: null, cdr: null } });
  await insert(ids.issued, orders.issued, "consumer", "B001", 124, "issued", { issuedAt: requestedAt, provider, taxAuthorityStatus: "accepted", taxAuthorityCode: "05", xmlStoredAt: requestedAt, amountsCheck: "matches", lastSentAt: requestedAt });
  await insert(ids.rejected, orders.rejected, "business", "F001", 37, "rejected", { rejectedAt: requestedAt, rejectionReason: "provider_rejected", providerMessage: "no" });
  await insert(ids.unconfirmed, orders.unconfirmed, "consumer", "B001", 125, "unconfirmed", { unconfirmedAt: requestedAt, nextCheckAt: new Date("2026-12-01T15:05:00Z"), lastSentAt: requestedAt });
  await db.query(`INSERT INTO "ElectronicReceiptXml" ("companyId", "receiptId", content, sha256, "byteSize", "fetchedAt") VALUES ($1, $2, '<xml/>', 'abc', 6, $3)`, [company, ids.issued, requestedAt]);
  await db.query(`UPDATE "Order" SET "receiptLock" = $2 WHERE id = $1`, [orders.unconfirmed, { receiptId: ids.unconfirmed, status: "in_doubt" }]);
  await db.query(`UPDATE "Order" SET "receiptLock" = $2 WHERE id = $1`, [orders.issued, { receiptId: ids.issued, status: "issued" }]);
  const close = async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); };
  return { db, url: url.toString(), company, ids, orders, close };
}

test("the rename migration keeps every boleta, factura, series and XML row with its values and the order's submission lock", async () => {
  expect(target).toBeGreaterThan(0);
  const { db, url, company, ids, orders, close } = await seededDatabase();
  try {
    migrate(url, [migrations[target]!]);
    const rows = Object.fromEntries((await db.query(`SELECT * FROM "SaleDocument"`)).rows.map((row: Record<string, unknown>) => [row.id, row])) as Record<string, Record<string, unknown>>;
    expect(Object.keys(rows)).toHaveLength(3);
    expect(rows[ids.issued]).toMatchObject({ kind: "consumer", series: "B001", number: "124", status: "issued", taxAuthorityStatus: "accepted", xmlStoredAt: new Date("2026-12-01T15:00:00Z"), pdfSource: "own" });
    expect(rows[ids.rejected]).toMatchObject({ kind: "business", series: "F001", number: "37", status: "rejected", rejectionReason: "provider_rejected" });
    expect(rows[ids.unconfirmed]).toMatchObject({ status: "unconfirmed", nextCheckAt: new Date("2026-12-01T15:05:00Z") });
    expect((await db.query(`SELECT "saleDocumentId", content FROM "TaxSubmissionXml"`)).rows).toEqual([{ saleDocumentId: ids.issued, content: "<xml/>" }]);
    expect((await db.query(`SELECT kind, series, "nextNumber" FROM "DocumentSeries" ORDER BY kind`)).rows).toEqual([{ kind: "business", series: "F001", nextNumber: "38" }, { kind: "consumer", series: "B001", nextNumber: "126" }]);
    // The frozen snapshot moves its top-level key with the column, so every stored document still parses.
    for (const row of Object.values(rows)) {
      expect(row.document).not.toHaveProperty("receiptKind");
      expect(row.document).toMatchObject({ kind: row.kind });
      expect(documentFromJson(row.document)).toMatchObject({ success: true });
    }
    const lock = async (order: string) => (await db.query(`SELECT "taxSubmissionLock" FROM "Order" WHERE id = $1`, [order])).rows[0].taxSubmissionLock;
    expect(await lock(orders.unconfirmed)).toEqual({ saleDocumentId: ids.unconfirmed, status: "in_doubt" });
    expect(await lock(orders.issued)).toEqual({ saleDocumentId: ids.issued, status: "issued" });
    expect(await lock(orders.plain)).toBeNull();
    expect((await db.query(`SELECT count(*)::int AS n FROM "Order" WHERE "taxSubmissionLock" ? 'receiptId'`)).rows[0].n).toBe(0);
    // The renamed tables keep their rules: one document per order for the documents Yoyos prints, and the series remain valid.
    await expect(db.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, status, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
      VALUES ($1, $2, $3, 'consumer', 'B001', 200, 'queued', now(), 75.42, 13.58, 89, 'PEN', '{}', 'own')`, [randomUUID(), company, orders.issued])).rejects.toThrow(/SaleDocument_(live|own)_order_key/);
    await expect(db.query(`UPDATE "DocumentSeries" SET kind = 'other'`)).rejects.toThrow(/DocumentSeries_kind_check/);
  } finally { await close(); }
});

test("after the rename migration the due-checks company listing reads the renamed table and no invoicing table, policy, index, constraint or function names the old tables", async () => {
  const { db, url, company, close } = await seededDatabase();
  try {
    migrate(url, [migrations[target]!]);
    // The unconfirmed document is due: the listing names its company, through the function the cron calls.
    expect((await db.query(`SELECT * FROM public.invoicing_companies_with_due_checks($1)`, [new Date("2026-12-02T00:00:00Z")])).rows).toEqual([{ invoicing_companies_with_due_checks: company }]);
    expect((await db.query(`SELECT * FROM public.invoicing_companies_with_due_checks($1)`, [new Date("2026-12-01T00:00:00Z")])).rows).toEqual([]);
    const tables = ["SaleDocument", "TaxSubmissionXml", "DocumentSeries"];
    const names = [
      ...(await db.query(`SELECT conname AS name FROM pg_constraint WHERE conrelid = ANY($1::regclass[])`, [tables.map((table) => `public."${table}"`)])).rows,
      ...(await db.query(`SELECT indexname AS name, indexdef AS body FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($1)`, [tables])).rows,
      ...(await db.query(`SELECT policyname AS name, coalesce(qual, '') || coalesce(with_check, '') AS body FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY($1)`, [tables])).rows,
      ...(await db.query(`SELECT proname AS name, pg_get_functiondef(oid) AS body FROM pg_proc WHERE proname = 'invoicing_companies_with_due_checks'`)).rows,
    ] as Array<{ name: string; body?: string }>;
    expect(names.length).toBeGreaterThan(30);
    for (const entry of names) expect(`${entry.name} ${entry.body ?? ""}`, entry.name).not.toMatch(/ElectronicReceipt|ReceiptSeries|receipt/i);
    expect((await db.query(`SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY($1) ORDER BY policyname`, [tables])).rows.map((row) => row.policyname))
      .toEqual(["document_series_company_isolation", "sale_document_company_isolation", "tax_submission_xml_company_isolation"]);
    expect((await db.query(`SELECT has_function_privilege('core_app', 'public.invoicing_companies_with_due_checks(timestamptz)', 'EXECUTE') AS granted, has_function_privilege('public', 'public.invoicing_companies_with_due_checks(timestamptz)', 'EXECUTE') AS open`)).rows[0])
      .toEqual({ granted: true, open: false });
  } finally { await close(); }
});
