import pg from "pg";

/**
 * Keeps integration files, which share one database, from blocking each other on the "Order" table.
 * DROP TRIGGER on it asks for ACCESS EXCLUSIVE: while a test holds an order lock, that request queues behind the holder
 * and every later read of "Order" queues behind the request. A test that holds the lock while another backend must
 * read the table runs "shared"; a DROP TRIGGER on "Order" runs "exclusive".
 */
export async function withOrderTableGate<T>(mode: "shared" | "exclusive", work: () => Promise<T>): Promise<T> {
  const session = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await session.connect();
  try {
    await session.query(`SELECT ${mode === "shared" ? "pg_advisory_lock_shared" : "pg_advisory_lock"}(hashtext('test:order-table-gate'))`);
    return await work();
  } finally {
    await session.end(); // Ending the session releases the advisory lock.
  }
}
