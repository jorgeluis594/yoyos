import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_receipt_own_pdf_and_delivery"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

const document = (series: string, number: number) => ({ receiptKind: "consumer", series, number, issuedOn: "2026-12-01", issuer: { taxId: "20601234567", legalName: "Kira Store SAC", establishmentCode: "0000" },
  buyer: { kind: "anonymous" }, lines: [], totals: { taxable: { amount: 75.42, currency: "PEN" }, tax: { amount: 13.58, currency: "PEN" }, total: { amount: 89, currency: "PEN" } }, currency: "PEN", payment: "cash" });

/** Production holds issued receipts: the migration converts them in place. */
test("migration turns pending receipts into unconfirmed due receipts, marks old receipts as provider PDF and backfills the frozen issuer", async () => {
  expect(target).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `receipt_own_pdf_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.connect();
    migrate(url.toString(), migrations.slice(0, target));
    const [withTrade, withoutTrade] = [randomUUID(), randomUUID()];
    for (const [company, tradeName] of [[withTrade, "Kira Store"], [withoutTrade, null]] as const) {
      await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [company]);
      await db.query(`INSERT INTO "FiscalProfile" ("companyId", "taxId", "legalName", "tradeName", address, "districtCode", "establishmentCode", "updatedAt", "updatedBy")
        VALUES ($1, '20601234567', 'Kira Store SAC', $2::text, 'Av. Larco 123', '150122', '0000', now(), $3)`, [company, tradeName, company]);
    }
    const ids = { pending: randomUUID(), stopped: randomUUID(), issued: randomUUID(), rejected: randomUUID(), other: randomUUID() };
    const requestedAt = new Date("2026-12-01T15:00:00Z");
    const insert = async (id: string, company: string, number: number, status: string, extra: Record<string, unknown> = {}) => {
      const order = randomUUID();
      await db.query(`INSERT INTO "Order" (id, "companyId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $3, 'PEN', 89, 89, now(), true)`, [order, company, 1000 + number]);
      const row = { id, companyId: company, orderId: order, receiptKind: "consumer", series: "B001", number, status, requestedAt, taxableAmount: 75.42, taxAmount: 13.58, totalAmount: 89, currency: "PEN",
        document: JSON.stringify(document("B001", number)), ...extra };
      const columns = Object.keys(row);
      await db.query(`INSERT INTO "ElectronicReceipt" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`, Object.values(row));
    };
    const provider = JSON.stringify({ filename: "f", hash: "h", qr: "q", amountInWords: null, files: { pdf: "https://files.test/p.pdf", xml: null, cdr: null } });
    await insert(ids.pending, withTrade, 1, "pending", { nextCheckAt: new Date(requestedAt.getTime() + 60_000) });
    await insert(ids.stopped, withTrade, 2, "unconfirmed", { unconfirmedAt: requestedAt, nextCheckAt: null });
    await insert(ids.issued, withTrade, 3, "issued", { issuedAt: requestedAt, provider, taxAuthorityStatus: "accepted", taxAuthorityCode: "05", nextCheckAt: null });
    await insert(ids.rejected, withoutTrade, 4, "rejected", { rejectedAt: requestedAt, rejectionReason: "provider_rejected" });

    migrate(url.toString(), [migrations[target]!]);

    const rows = Object.fromEntries((await db.query(`SELECT * FROM "ElectronicReceipt"`)).rows.map((row: Record<string, any>) => [row.id, row])) as Record<string, Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const before = Date.now();
    expect(rows[ids.pending]).toMatchObject({ status: "unconfirmed", pdfSource: "provider", lastSentAt: requestedAt });
    expect(rows[ids.pending].unconfirmedAt).not.toBeNull();
    expect(rows[ids.pending].nextCheckAt.getTime()).toBeLessThanOrEqual(before);
    expect(rows[ids.stopped]).toMatchObject({ status: "unconfirmed", pdfSource: "provider", lastSentAt: requestedAt });
    expect(rows[ids.stopped].nextCheckAt.getTime()).toBeLessThanOrEqual(before);
    expect(rows[ids.issued]).toMatchObject({ status: "issued", pdfSource: "provider", lastSentAt: requestedAt, nextCheckAt: null });
    expect(rows[ids.rejected]).toMatchObject({ status: "rejected", pdfSource: "provider", lastSentAt: requestedAt });
    for (const row of Object.values(rows)) expect(row.overdueLoggedAt).toBeNull();
    // Nothing is deleted and the frozen issuer gains what the printed document needs.
    expect(Object.keys(rows)).toHaveLength(4);
    expect(rows[ids.issued].document.issuer).toEqual({ taxId: "20601234567", legalName: "Kira Store SAC", establishmentCode: "0000", tradeName: "Kira Store", address: "Av. Larco 123" });
    expect(rows[ids.rejected].document.issuer).toMatchObject({ tradeName: null, address: "Av. Larco 123" });
    // The migrated table accepts a queued row, refuses a pending one, and limits only `own` documents to one per order.
    const order = rows[ids.issued].orderId as string;
    await expect(db.query(`UPDATE "ElectronicReceipt" SET status = 'pending' WHERE id = $1`, [ids.rejected])).rejects.toThrow(/ElectronicReceipt_(status|issuedAt)_check/);
    await expect(db.query(`INSERT INTO "ElectronicReceipt" (id, "companyId", "orderId", "receiptKind", series, number, status, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
      VALUES ($1, $2, $3, 'consumer', 'B001', 9, 'queued', now(), 75.42, 13.58, 89, 'PEN', '{}', 'own')`, [randomUUID(), withTrade, order])).rejects.toThrow(/ElectronicReceipt_live_order_key/);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
