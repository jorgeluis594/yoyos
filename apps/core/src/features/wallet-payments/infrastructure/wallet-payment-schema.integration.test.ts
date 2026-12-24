import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { insertMainPlaces } from "@core/tests/support/main-places-sql";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Schema tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
const companyA = randomUUID();
const companyB = randomUUID();
const bulkCompany = randomUUID();

beforeAll(async () => {
  await admin.connect();
  await app.connect();
  for (const company of [companyA, companyB, bulkCompany])
    await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Wallet payment schema', 'PE')`, [company]);
  await insertMainPlaces(admin, bulkCompany);
});

afterAll(async () => {
  await admin.query(`DELETE FROM "Payment" WHERE "companyId" = $1`, [bulkCompany]);
  await admin.query(`DELETE FROM "Order" WHERE "companyId" = $1`, [bulkCompany]);
  await admin.query(`DELETE FROM "WalletPaymentEvent" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Branch" WHERE "companyId" = $1`, [bulkCompany]);
  await admin.query(`DELETE FROM "Warehouse" WHERE "companyId" = $1`, [bulkCompany]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2, $3)`, [companyA, companyB, bulkCompany]);
  await admin.end();
  await app.end();
});

/** Runs as `core_app` with the tenant of the request, in one transaction that is always rolled back. */
async function asTenant<T>(company: string, run: (query: pg.Client["query"]) => Promise<T>): Promise<T> {
  await app.query("BEGIN");
  try {
    await app.query(`SELECT set_config('app.company_id', $1, true)`, [company]);
    return await run(app.query.bind(app) as pg.Client["query"]);
  } finally {
    await app.query("ROLLBACK");
  }
}
async function failure(run: Promise<unknown>) {
  try { await run; } catch (cause) { return cause as { code?: string; constraint?: string; message: string }; }
  throw new Error("Expected the statement to fail");
}

const available = (id: string, overrides: Record<string, unknown> = {}) => {
  const row = { id, provider: "yape", amount: 25, currency: "PEN", senderName: Buffer.from("sealed"), code: "482",
    occurredAt: new Date(), receivedAt: new Date(), ...overrides };
  const columns = Object.keys(row);
  return { text: `INSERT INTO "WalletPaymentEvent" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
    values: Object.values(row) };
};

test("the company comes from the transaction setting and a row of another company is refused by the policy", async () => {
  await asTenant(companyA, async (query) => {
    await query(available(randomUUID()));
    const rows = await query(`SELECT "companyId" FROM "WalletPaymentEvent"`);
    expect(rows.rows).toEqual([{ companyId: companyA }]);
    const refused = await failure(query(available(randomUUID(), { companyId: companyB })));
    expect(refused.code).toBe("42501");
  });
});

test("a company never sees the read payments of another company", async () => {
  const id = randomUUID();
  await admin.query(available(id, { companyId: companyB }));
  await asTenant(companyA, async (query) => {
    expect((await query(`SELECT id FROM "WalletPaymentEvent" WHERE id = $1`, [id])).rowCount).toBe(0);
  });
  await asTenant(companyB, async (query) => {
    expect((await query(`SELECT id FROM "WalletPaymentEvent" WHERE id = $1`, [id])).rowCount).toBe(1);
  });
});

test("a used row keeps no amount, sender or code, and an available row keeps them", async () => {
  const check = "WalletPaymentEvent_available_data_check";
  await asTenant(companyA, async (query) => {
    await query(`SAVEPOINT one`);
    expect((await failure(query(available(randomUUID(), { consumedAt: new Date() })))).constraint).toBe(check);
    await query(`ROLLBACK TO SAVEPOINT one`);
    expect((await failure(query(available(randomUUID(), { consumedAt: new Date(), amount: null, senderName: null })))).constraint).toBe(check);
    await query(`ROLLBACK TO SAVEPOINT one`);
    expect((await failure(query(available(randomUUID(), { amount: null })))).constraint).toBe(check);
    await query(`ROLLBACK TO SAVEPOINT one`);
    expect((await failure(query(available(randomUUID(), { amount: 0 })))).constraint).toBe(check);
    await query(`ROLLBACK TO SAVEPOINT one`);
    expect((await failure(query(available(randomUUID(), { senderName: null })))).constraint).toBe(check);
    await query(`ROLLBACK TO SAVEPOINT one`);
    await query(available(randomUUID(), { consumedAt: new Date(), amount: null, senderName: null, code: null }));
  });
});

test("a repeated id is refused and the expired companies function returns only company ids", async () => {
  const id = randomUUID();
  await admin.query(available(id, { companyId: companyA, occurredAt: new Date(Date.now() - 2 * 3_600_000) }));
  try {
    await asTenant(companyB, async (query) => {
      expect((await failure(query(available(id)))).code).toBe("23505");
    });
    const found = await app.query(`SELECT public.companies_with_expired_wallet_payments($1) AS id`, [new Date(Date.now() - 3_600_000)]);
    expect(found.rows.map((row) => row.id)).toContain(companyA);
    expect(Object.keys(found.rows[0] ?? { id: 1 })).toEqual(["id"]);
  } finally {
    await admin.query(`DELETE FROM "WalletPaymentEvent" WHERE id = $1`, [id]);
  }
});

test("the reported payments of a company with many confirmed payments are read through Payment_companyId_reported_idx", async () => {
  const orderId = randomUUID();
  await admin.query(`INSERT INTO "Order" (id, "companyId", "branchId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES ($1, $2, $2, 1001, 'PEN', 10, 10, now(), true)`, [orderId, bulkCompany]);
  await admin.query(`INSERT INTO "Payment" (id, "companyId", "orderId", status, amount, currency, method, "walletProvider", data)
    SELECT gen_random_uuid(), $1, $2, 'confirmed', 10, 'PEN', 'digital_wallet', 'yape', '{}'::jsonb FROM generate_series(1, 10000)`, [bulkCompany, orderId]);
  await admin.query(`INSERT INTO "Payment" (id, "companyId", "orderId", status, currency, data)
    SELECT gen_random_uuid(), $1, $2, 'reported', 'PEN', '{}'::jsonb FROM generate_series(1, 2)`, [bulkCompany, orderId]);
  await admin.query(`ANALYZE "Payment"`);
  const plan = await asTenant(bulkCompany, async (query) =>
    (await query(`EXPLAIN (FORMAT JSON) SELECT id FROM "Payment" WHERE "companyId" = $1 AND status = 'reported'`, [bulkCompany])).rows[0]["QUERY PLAN"]);
  expect(JSON.stringify(plan)).toContain("Payment_companyId_reported_idx");
});
