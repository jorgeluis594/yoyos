import pg from "pg";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import { accountTables, companyTables, sharedTables, throughParentTables } from "@core/src/features/account-deletion/infrastructure/company-tables";
import { createBusinessEraser } from "@core/src/features/account-deletion/infrastructure/business-eraser";
import { deleteCompanyJobs } from "@core/src/shared/events/infrastructure/company-jobs";
import { seedBusiness, type SeededBusiness } from "@core/tests/support/company-data-seed";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL!;
const admin = new pg.Client({ connectionString: adminUrl });
/** The files that exist in the fake storage. */
const storage = new Set<string>();

beforeAll(async () => {
  expect(adminUrl, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await admin.connect();
});
afterAll(async () => { await admin.end(); });

async function business(name: string): Promise<SeededBusiness> {
  const seeded = await seedBusiness(admin, name);
  for (const key of seeded.storageKeys) storage.add(key);
  return seeded;
}

const eraser = createBusinessEraser(adminUrl, { deleteFile: async (key) => { storage.delete(key); return ok(undefined); }, deleteJobs: deleteCompanyJobs });

const rowsOf = async (table: string, companyId: string) =>
  (await admin.query(`SELECT to_jsonb(t) AS row FROM "${table}" t WHERE "${table === "Company" ? "id" : "companyId"}" = $1 ORDER BY 1`, [companyId])).rows.map((r) => r.row);

/** Everything a business has, plus the catalogs no business owns. */
async function snapshot(companyId: string) {
  const data: Record<string, unknown[]> = {};
  for (const table of ["Company", "user", ...companyTables]) data[table] = await rowsOf(table, companyId);
  for (const table of ["Courier", "DeliveryAgency"]) data[table] = (await admin.query(`SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY 1`)).rows.map((r) => r.row);
  return data;
}

const tablesWithRows = async (companyId: string) => {
  const data = await snapshot(companyId);
  return ["Company", "user", ...companyTables].filter((table) => data[table].length > 0);
};

test("the business of the deletion test has a row in every company table before it is deleted", async () => {
  const seeded = await business("Kira Store");

  expect(await tablesWithRows(seeded.companyId)).toEqual(["Company", "user", ...companyTables]);
});

test("every table is classified, so no new one can be left out of the deletion", async () => {
  const tables = (await admin.query<{ name: string }>(`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'Company')`)).rows.map((row) => row.name);
  const withCompany = (await admin.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE table_schema = 'public' AND column_name = 'companyId' AND table_type = 'BASE TABLE' AND table_name <> 'user'`)).rows.map((row) => row.name);

  expect([...companyTables, ...accountTables, ...sharedTables, ...Object.keys(throughParentTables)].sort()).toEqual(tables.sort());
  expect([...companyTables].sort()).toEqual(withCompany.sort());
});

test("shows what will be deleted without deleting it", async () => {
  const seeded = await business("Kira Store");
  const before = await snapshot(seeded.companyId);

  const preview = await eraser.preview(seeded.companyId);

  expect(preview).toMatchObject({ success: true, data: { name: "Kira Store", files: seeded.storageKeys.length } });
  if (preview.success) expect(preview.data.rows.map((row) => row.table)).toEqual([...companyTables]);
  expect(await snapshot(seeded.companyId)).toEqual(before);
});

test("deletes every row and file of the business and leaves another business and the shared catalogs identical", async () => {
  const deleted = await business("Kira Store");
  const kept = await business("Marta Store");
  const before = await snapshot(kept.companyId);

  expect(await eraser.erase(deleted.companyId)).toEqual(ok(null));

  expect(await tablesWithRows(deleted.companyId)).toEqual([]);
  expect((await admin.query(`SELECT 1 FROM session WHERE "userId" = ANY($1) UNION ALL SELECT 1 FROM account WHERE "userId" = ANY($1)`, [deleted.userIds])).rowCount).toBe(0);
  expect(deleted.storageKeys.filter((key) => storage.has(key))).toEqual([]);
  expect(kept.storageKeys.filter((key) => storage.has(key))).toEqual(kept.storageKeys);
  expect(await snapshot(kept.companyId)).toEqual(before);
});

test("deleting a business deletes its settings, turns and replies", async () => {
  const seeded = await business("Kira Store");
  const replyTables = ["AutomaticReplySettings", "ReplyTurn", "BuyerReply"];
  expect(await tablesWithRows(seeded.companyId)).toEqual(expect.arrayContaining(replyTables));

  expect(await eraser.erase(seeded.companyId)).toEqual(ok(null));

  for (const table of replyTables) expect(await rowsOf(table, seeded.companyId)).toEqual([]);
});

test("deleting a business deletes its takings, notices and counts", async () => {
  const seeded = await business("Kira Store");
  const takingTables = ["OrderTaking", "TeamNotice", "ProviderMessageCount"];
  expect(await tablesWithRows(seeded.companyId)).toEqual(expect.arrayContaining(takingTables));

  expect(await eraser.erase(seeded.companyId)).toEqual(ok(null));

  for (const table of takingTables) expect(await rowsOf(table, seeded.companyId)).toEqual([]);
});

test("deleting a business deletes its linked numbers and number marks", async () => {
  const seeded = await business("Kira Store");
  const numberTables = ["LinkedStoreNumber", "MessagingNumberMark"];
  expect(await tablesWithRows(seeded.companyId)).toEqual(expect.arrayContaining(numberTables));

  expect(await eraser.erase(seeded.companyId)).toEqual(ok(null));

  for (const table of numberTables) expect(await rowsOf(table, seeded.companyId)).toEqual([]);
});

/** Queues one job for each business, runs the work and answers whose jobs are left. */
async function withQueuedJobs(companyIds: readonly string[], work: () => Promise<void>) {
  const queue = `deletion-test-${randomUUID()}`;
  const boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => undefined);
  await boss.start();
  try {
    await boss.createQueue(queue);
    for (const companyId of companyIds) await boss.send(queue, { payload: { companyId } });
    await work();
    return (await admin.query<{ companyId: string }>(`SELECT data->'payload'->>'companyId' AS "companyId" FROM pgboss.job WHERE name = $1`, [queue])).rows.map((row) => row.companyId);
  } finally {
    await boss.deleteQueue(queue);
    await boss.stop();
  }
}

test("deletes the queued jobs of the business and no other's", async () => {
  const deleted = await business("Kira Store");
  const kept = await business("Marta Store");

  const left = await withQueuedJobs([deleted.companyId, kept.companyId], async () => {
    expect(await eraser.erase(deleted.companyId)).toEqual(ok(null));
  });

  expect(left).toEqual([kept.companyId]);
});

test("running it again after a failure halfway finishes the deletion", async () => {
  const seeded = await business("Kira Store");
  const before = await snapshot(seeded.companyId);
  // The files are already gone when the jobs fail.
  const failing = createBusinessEraser(adminUrl, {
    deleteFile: async (key) => { storage.delete(key); return ok(undefined); },
    deleteJobs: async () => err({ message: "queue down" }),
  });

  expect(await failing.erase(seeded.companyId)).toMatchObject({ success: false, error: { code: "DELETION_FAILED" } });
  expect(await snapshot(seeded.companyId)).toEqual(before);
  expect(seeded.storageKeys.filter((key) => storage.has(key))).toEqual([]);

  expect(await eraser.erase(seeded.companyId)).toEqual(ok(null));
  expect(await tablesWithRows(seeded.companyId)).toEqual([]);
});

test("a file that cannot be deleted leaves the database as it was", async () => {
  const seeded = await business("Kira Store");
  const before = await snapshot(seeded.companyId);
  const failing = createBusinessEraser(adminUrl, { deleteFile: async () => err({ message: "storage down" }), deleteJobs: deleteCompanyJobs });

  expect(await failing.erase(seeded.companyId)).toMatchObject({ success: false, error: { code: "DELETION_FAILED" } });
  expect(await snapshot(seeded.companyId)).toEqual(before);
});
