import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_sale_document_with_sales_note"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

/** Applies every migration before M3 and seeds a production-like company: a fiscal profile, both tax series and a boleta. */
test("the sales note migration keeps the boletas, facturas and tax series, and then accepts a sales note and a series without a fiscal profile", async () => {
  expect(target).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `sales_note_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  try {
    migrate(url.toString(), migrations.slice(0, target));
    const [company, bare, order, boleta] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const id of [company, bare]) await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [id]);
    await db.query(`INSERT INTO "FiscalProfile" ("companyId", "taxId", "legalName", address, "districtCode", "establishmentCode", "updatedAt", "updatedBy")
      VALUES ($1, '20601234567', 'Kira Store SAC', 'Av. Larco 123', '150122', '0000', now(), 'seller')`, [company]);
    await db.query(`INSERT INTO "DocumentSeries" ("companyId", kind, series, "nextNumber", "providerCreated") VALUES ($1, 'consumer', 'B001', 126, true), ($1, 'business', 'F001', 38, false)`, [company]);
    await db.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, 2000, 'PEN', 89, 89, now(), true)`, [order, company]);
    const columns = new Set((await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'SaleDocument'`)).rows.map((row) => row.column_name));
    const row: Record<string, unknown> = { id: boleta, companyId: company, orderId: order, kind: "consumer", series: "B001", number: 125, status: "queued", requestedAt: new Date("2026-12-01T15:00:00Z"),
      taxableAmount: 75.42, taxAmount: 13.58, totalAmount: 89, currency: "PEN", pdfSource: "own", document: "{}", nextCheckAt: new Date("2026-12-01T15:00:00Z") };
    const present = Object.keys(row).filter((column) => columns.has(column));
    await db.query(`INSERT INTO "SaleDocument" (${present.map((column) => `"${column}"`).join(", ")}) VALUES (${present.map((_, position) => `$${position + 1}`).join(", ")})`, present.map((column) => row[column]));

    migrate(url.toString(), [migrations[target]!]);

    expect((await db.query(`SELECT kind, series, "nextNumber"::int AS next, "providerCreated" FROM "DocumentSeries" WHERE "companyId" = $1 ORDER BY kind`, [company])).rows)
      .toEqual([{ kind: "business", series: "F001", next: 38, providerCreated: false }, { kind: "consumer", series: "B001", next: 126, providerCreated: true }]);
    expect((await db.query(`SELECT kind, series, number::int AS number, "taxableAmount"::float AS taxable, "taxAmount"::float AS tax, "totalAmount"::float AS total FROM "SaleDocument" WHERE id = $1`, [boleta])).rows)
      .toEqual([{ kind: "consumer", series: "B001", number: 125, taxable: 75.42, tax: 13.58, total: 89 }]);
    // No sales note series row is created for anyone.
    expect((await db.query(`SELECT count(*)::int AS notes FROM "DocumentSeries" WHERE kind = 'sales_note'`)).rows).toEqual([{ notes: 0 }]);
    // A company without a fiscal profile now has a series, and a sales note stores with no tax amounts.
    await db.query(`INSERT INTO "DocumentSeries" ("companyId", kind, series, "nextNumber") VALUES ($1, 'sales_note', 'NV01', 1)`, [bare]);
    const noteOrder = randomUUID();
    await db.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, 2001, 'PEN', 89, 89, now(), true)`, [noteOrder, bare]);
    await db.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, "requestedAt", "totalAmount", currency, document, "pdfSource"${columns.has("status") ? ", status, \"rejectedAt\", \"rejectionReason\"" : ""})
      VALUES ($1, $2, $3, 'sales_note', 'NV01', 1, now(), 89, 'PEN', '{}', 'provider'${columns.has("status") ? ", 'rejected', now(), 'provider_rejected'" : ""})`, [randomUUID(), bare, noteOrder]);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
