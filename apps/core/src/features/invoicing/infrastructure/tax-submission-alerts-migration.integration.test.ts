import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_add_tax_submission_alerts"));
const migrate = (url: string, names: readonly string[]) => {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
};
const requestedAt = new Date("2026-12-01T15:00:00Z");
const later = new Date("2026-12-02T15:00:00Z");

test("the migration marks existing problems as skipped and gives doubts a reason", async () => {
  expect(target).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `tax_submission_alerts_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  try {
    migrate(url.toString(), migrations.slice(0, target));
    const company = randomUUID();
    await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [company]);
    // The company's main branch shares its id, as the order rows below name it.
    await db.query(`INSERT INTO "Warehouse" (id, "companyId", name, "nameKey") VALUES ($1, $1, 'Principal', 'principal')`, [company]);
    await db.query(`INSERT INTO "Branch" (id, "companyId", name, "nameKey", "warehouseId", "isMain") VALUES ($1, $1, 'Principal', 'principal', $1, true)`, [company]);
    let number = 1100;
    const seed = async (submission: Record<string, unknown>) => {
      const id = randomUUID();
      const order = randomUUID();
      number += 1;
      await db.query(`INSERT INTO "Order" (id, "companyId", "branchId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $2, $3, 'PEN', 89, 89, now(), true)`, [order, company, number]);
      await db.query(`INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
        VALUES ($1, $2, $3, 'consumer', 'B001', $4, $5, 75.42, 13.58, 89, 'PEN', '{}', 'own')`, [id, company, order, number, requestedAt]);
      const row = { saleDocumentId: id, companyId: company, ...submission };
      const columns = Object.keys(row);
      await db.query(`INSERT INTO "TaxSubmission" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`, Object.values(row));
      return id;
    };
    const ids = {
      unconfirmed: await seed({ status: "unconfirmed", unconfirmedAt: later, nextCheckAt: later }),
      rejectedLater: await seed({ status: "rejected", rejectedAt: later, issuedAt: requestedAt, rejectionReason: "tax_authority_rejected" }),
      legacyRejected: await seed({ status: "rejected", rejectedAt: later, rejectionReason: "not_registered" }),
      stoppedChecks: await seed({ status: "issued", issuedAt: requestedAt, taxAuthorityStatus: "pending" }),
      stoppedSend: await seed({ status: "queued" }),
      issued: await seed({ status: "issued", issuedAt: requestedAt, taxAuthorityStatus: "accepted", xmlStoredAt: requestedAt }),
      queued: await seed({ status: "queued", nextCheckAt: later }),
    };
    migrate(url.toString(), [migrations[target]!]);
    const rows = (await db.query(`SELECT "saleDocumentId", problem, reason, status, attempts, "startedAt" FROM "TaxSubmissionAlert"`)).rows;
    const byId = Object.fromEntries(rows.map(({ saleDocumentId, ...row }) => [saleDocumentId as string, row]));
    const skipped = (problem: string, reason: string, startedAt: Date) => ({ problem, reason, startedAt, status: "skipped", attempts: 0 });
    expect(byId).toEqual({
      [ids.unconfirmed]: skipped("unconfirmed", "not_recorded", later),
      [ids.rejectedLater]: skipped("rejected", "tax_authority_rejected_after_issue", later),
      [ids.legacyRejected]: skipped("rejected", "provider_rejected", later),
      [ids.stoppedChecks]: skipped("checks_stopped", "tax_authority_silent_and_xml_missing", new Date("2026-12-04T15:00:00Z")),
      [ids.stoppedSend]: skipped("send_stopped", "not_recorded", requestedAt),
    });
    expect((await db.query(`SELECT "saleDocumentId" FROM "TaxSubmission" WHERE "failureReason" IS NOT NULL`)).rows).toEqual([{ saleDocumentId: ids.unconfirmed }]);
    expect((await db.query(`SELECT * FROM public.invoicing_companies_with_due_alerts(now())`)).rows).toEqual([]);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
