import pg from "pg";

/** Runs one statement as the migration role, which bypasses row level security and owns the tables. For test setup and cleanup that the app role may not do (it cannot delete stock movements). */
export async function adminSql(text: string, values: readonly unknown[] = []): Promise<void> {
  const url = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!url) throw new Error("Administrative test credentials are required");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try { await client.query(text, [...values]); } finally { await client.end(); }
}

/** Test reset: removes the stock rows and movements of one company, which the app role cannot do for movements. */
export async function resetCompanyStock(companyId: string): Promise<void> {
  await adminSql('DELETE FROM "StockMovement" WHERE "companyId" = $1::uuid', [companyId]);
  await adminSql('DELETE FROM "StockAdjustment" WHERE "companyId" = $1::uuid', [companyId]);
  await adminSql('DELETE FROM "WarehouseStock" WHERE "companyId" = $1::uuid', [companyId]);
}
