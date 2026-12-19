import pg from "pg";

/** Runs one statement as the migration role, which bypasses row level security and owns the tables. For test setup and cleanup that the app role may not do (it cannot delete stock movements). */
export async function adminSql(text: string, values: readonly unknown[] = []): Promise<void> {
  const url = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!url) throw new Error("Administrative test credentials are required");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try { await client.query(text, [...values]); } finally { await client.end(); }
}
