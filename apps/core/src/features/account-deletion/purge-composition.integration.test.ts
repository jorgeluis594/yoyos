import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { protectedCompanyTables, accountTables, companyTables, sharedTables, throughParentTables, type CompanyTable } from "@core/src/features/account-deletion/infrastructure/company-tables";
import { deleteRows, listMarkedCompanies } from "@core/src/features/account-deletion/infrastructure/company-purge-repository";
import { isCompanyOpen } from "@core/src/features/account-deletion/infrastructure/company-status";
import { runDeleteMarkedCompanies, runOverdueDeletionAlert } from "@core/src/features/account-deletion/purge-composition";
import { runTaxSubmissionChecks } from "@core/src/features/invoicing/sale-document-composition";
import { listCompaniesWithDueChecks } from "@core/src/features/invoicing/infrastructure/tax-submission-checks-repository";
import type { EventSubscription } from "@core/src/shared/events/application/contracts";
import { createPgBossProvider } from "@core/src/shared/events/infrastructure/pg-boss-provider";
import { log } from "@core/src/shared/infrastructure/logger";
import { companyImages } from "@core/src/shared/images";
import { systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { markForDeletion, seedBusiness, type SeededBusiness } from "@core/tests/support/company-data-seed";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL!;
const admin = new pg.Client({ connectionString: adminUrl });
/** The files that exist in the fake storage. */
const storage = new Set<string>();

beforeAll(async () => { await admin.connect(); });
afterAll(async () => { await admin.end(); });

async function business(name: string): Promise<SeededBusiness> {
  const seeded = await seedBusiness(admin, name);
  for (const key of seeded.storageKeys) storage.add(key);
  return seeded;
}

/** Only the named companies, so a run never touches what other test files mark. */
const run = (ids: readonly string[], overrides: Parameters<typeof runDeleteMarkedCompanies>[1] = {}) => runDeleteMarkedCompanies(new AbortController().signal, {
  listMarkedCompanies: async () => {
    const listed = await listMarkedCompanies();
    return listed.success ? ok(listed.data.filter((company) => ids.includes(company.companyId))) : listed;
  },
  deleteFile: async (key) => { storage.delete(key); return ok(undefined); },
  ...overrides,
});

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

test("deletes every row and file of the business and leaves another business and the shared catalogs identical", async () => {
  const deleted = await business("Kira Store");
  const kept = await business("Marta Store");
  await markForDeletion(admin, deleted.companyId);
  const before = await snapshot(kept.companyId);
  const info = vi.spyOn(log, "info");

  const result = await run([deleted.companyId, kept.companyId]);

  expect(result).toEqual(ok({ companies: 1, finished: 1, failed: 0 }));
  expect(await tablesWithRows(deleted.companyId)).toEqual([]);
  expect((await admin.query(`SELECT 1 FROM session WHERE "userId" = ANY($1) UNION ALL SELECT 1 FROM account WHERE "userId" = ANY($1)`, [deleted.userIds])).rowCount).toBe(0);
  expect(deleted.storageKeys.filter((key) => storage.has(key))).toEqual([]);
  expect(kept.storageKeys.filter((key) => storage.has(key))).toEqual(kept.storageKeys);
  expect(await snapshot(kept.companyId)).toEqual(before);
  expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "company_deletion_progress", companyId: deleted.companyId, finished: true }), expect.any(String));
  info.mockRestore();
});

test("resumes after failing in the middle and ends the same", async () => {
  const seeded = await business("Kira Store");
  await markForDeletion(admin, seeded.companyId);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);

  const stopped = await run([seeded.companyId], {
    deleteRows: async (companyId, table, limit) => table === "Product"
      ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) : deleteRows(companyId, table as CompanyTable, limit),
  });

  expect(stopped).toEqual(ok({ companies: 1, finished: 0, failed: 1 }));
  expect(await rowsOf("Order", seeded.companyId)).toEqual([]);
  expect(await rowsOf("Company", seeded.companyId)).toHaveLength(1);
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "company_deletion_failed", stage: "records", table: "Product" }), expect.any(String));
  error.mockRestore();

  expect(await run([seeded.companyId])).toEqual(ok({ companies: 1, finished: 1, failed: 0 }));
  expect(await tablesWithRows(seeded.companyId)).toEqual([]);
});

test("a run whose files cannot be deleted keeps their rows for the next one", async () => {
  const seeded = await business("Kira Store");
  await markForDeletion(admin, seeded.companyId);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);

  expect(await run([seeded.companyId], { deleteFile: async () => err({ code: "IMAGE_STORAGE_UNAVAILABLE", message: "down" }) }))
    .toEqual(ok({ companies: 1, finished: 0, failed: 1 }));
  expect(await rowsOf("Image", seeded.companyId)).toHaveLength(seeded.storageKeys.length);
  expect(await rowsOf("Order", seeded.companyId)).toHaveLength(2);
  error.mockRestore();

  expect(await run([seeded.companyId])).toEqual(ok({ companies: 1, finished: 1, failed: 0 }));
  expect(seeded.storageKeys.filter((key) => storage.has(key))).toEqual([]);
});

test("a failed image read logs its cause", async () => {
  const seeded = await business("Kira Store");
  await markForDeletion(admin, seeded.companyId);
  const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const read = vi.spyOn(companyImages, "readAfter").mockImplementation(() => Promise.reject(new Error("down")) as never);

  expect(await run([seeded.companyId])).toEqual(ok({ companies: 1, finished: 0, failed: 1 }));
  expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "company_deletion_statement_failed", err: expect.objectContaining({ message: "down" }) }), expect.any(String));
  read.mockRestore();
  warn.mockRestore();
  error.mockRestore();
  await run([seeded.companyId]);
});

type Catalog = Readonly<{ tables: readonly { name: string; hasCompanyId: boolean }[]; references: readonly { child: string; parent: string }[] }>;

async function readCatalog(): Promise<Catalog> {
  const tables = await admin.query(`SELECT c.relname AS name, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped) AS "hasCompanyId"
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'`);
  const references = await admin.query(`SELECT child.relname AS child, parent.relname AS parent FROM pg_constraint k
    JOIN pg_class child ON child.oid = k.conrelid JOIN pg_class parent ON parent.oid = k.confrelid
    WHERE k.contype = 'f' AND child.relnamespace = 'public'::regnamespace`);
  return { tables: tables.rows, references: references.rows };
}

function classificationProblems({ tables, references }: Catalog): string[] {
  const listed: readonly string[] = companyTables;
  const throughParent = Object.keys(throughParentTables);
  const classes = ["Company", ...listed, ...accountTables, ...sharedTables, ...throughParent];
  const problems: string[] = [];
  for (const { name, hasCompanyId } of tables) {
    const times = classes.filter((table) => table === name).length;
    if (times === 0) problems.push(`${name} is in no class`);
    if (times > 1) problems.push(`${name} is in two classes`);
    // `user` goes with the company in the last step.
    if (hasCompanyId && !listed.includes(name) && name !== "user") problems.push(`${name} has companyId and is not listed`);
  }
  // Company data: everything listed, and whatever references it. `user` is the boundary: what hangs from a person is the account's.
  const companyData = new Set<string>(["Company", ...listed]);
  for (let grew = true; grew;) {
    grew = false;
    for (const { child, parent } of references) {
      if (child !== "user" && companyData.has(parent) && !companyData.has(child)) { companyData.add(child); grew = true; }
    }
  }
  for (const table of companyData) {
    if (table !== "Company" && !listed.includes(table) && !throughParent.includes(table)) problems.push(`${table} holds company data and is not through_parent`);
  }
  for (const { child, parent } of references) {
    const [first, second] = [listed.indexOf(child), listed.indexOf(parent)];
    if (first >= 0 && second >= 0 && child !== parent && first > second) problems.push(`${child} must be deleted before ${parent}`);
  }
  return problems;
}

test("every table of the database is classified, also those without a company that hang from company data, and the order respects their references", async () => {
  expect(classificationProblems(await readCatalog())).toEqual([]);
  expect(protectedCompanyTables.every((table) => companyTables.includes(table))).toBe(true);

  const withNewTable = async (ddl: string) => {
    await admin.query("BEGIN");
    try {
      await admin.query(ddl);
      return classificationProblems(await readCatalog());
    } finally { await admin.query("ROLLBACK"); }
  };
  expect(await withNewTable(`CREATE TABLE "NewThing" (id uuid PRIMARY KEY, "companyId" uuid)`)).toEqual(expect.arrayContaining(["NewThing has companyId and is not listed"]));
  expect(await withNewTable(`CREATE TABLE "NewThing" ("orderId" uuid REFERENCES "Order" (id))`)).toEqual(expect.arrayContaining(["NewThing holds company data and is not through_parent"]));
  expect(await withNewTable(`CREATE TABLE "NewThing" (id uuid PRIMARY KEY)`)).toEqual(["NewThing is in no class"]);
});

test("the protected records function refuses a company that is not marked", async () => {
  const seeded = await business("Kira Store");

  const call = withTenantIsolation(seeded.companyId, () => systemPrisma.$queryRaw`SELECT public.delete_marked_company_records(${seeded.companyId}::uuid, 500)`);

  await expect(call).rejects.toThrow("not marked");
  expect(await deleteRows(seeded.companyId, "StockMovement", 500)).toMatchObject({ success: false });
  expect(await rowsOf("StockMovement", seeded.companyId)).toHaveLength(1);
  // core_app still cannot delete these itself.
  await expect(withTenantIsolation(seeded.companyId, () => systemPrisma.$executeRaw`DELETE FROM "StockMovement"`)).rejects.toThrow("permission denied");

  await markForDeletion(admin, seeded.companyId);
  expect(await deleteRows(seeded.companyId, "StockMovement", 2)).toEqual(ok(2));
  expect(await deleteRows(seeded.companyId, "StockMovement", 500)).toEqual(ok(1));
});

test("the lists of companies for background work leave out the ones being deleted", async () => {
  const deleted = await business("Kira Store");
  const kept = await business("Marta Store");
  for (const { companyId } of [deleted, kept]) {
    await admin.query(`UPDATE "Order" SET "stockDeducted" = false WHERE "companyId" = $1 AND NOT "fromCatalog"`, [companyId]);
    await admin.query(`UPDATE "Payment" SET status = 'confirmed', method = 'cash' WHERE "companyId" = $1`, [companyId]);
  }
  await markForDeletion(admin, deleted.companyId);
  const lists = [
    "list_companies_with_expired_catalog_orders(now())", "companies_with_expired_message_traces(now())", "companies_with_expired_wallet_payments(now())",
    "companies_with_expired_screenshot_cases(now())", "list_companies_with_overdue_stock_deductions()", "invoicing_companies_with_due_checks(now())",
    "invoicing_companies_with_due_alerts(now())", "list_connected_social_accounts(now())",
  ];

  for (const list of lists) {
    const column = list.startsWith("list_connected") ? `"companyId"` : list.split("(")[0];
    const ids = (await systemPrisma.$queryRawUnsafe<{ id: string }[]>(`SELECT ${column} AS id FROM public.${list}`)).map((row) => row.id);
    expect(ids, list).toContain(kept.companyId);
    expect(ids, list).not.toContain(deleted.companyId);
  }
  // Leaves nothing due for the jobs of other test files.
  await markForDeletion(admin, kept.companyId);
  expect(await run([deleted.companyId, kept.companyId])).toMatchObject({ success: true, data: { finished: 2 } });
});

test("a pending tax submission of a deleted business is neither sent nor checked", async () => {
  const deleted = await business("Kira Store");
  const kept = await business("Marta Store");
  await markForDeletion(admin, deleted.companyId);
  const visited: string[] = [];

  await runTaxSubmissionChecks(new AbortController().signal, {
    listCompaniesWithDueChecks: async (now) => {
      const listed = await listCompaniesWithDueChecks(now);
      return listed.success ? ok(listed.data.filter((id) => id === deleted.companyId || id === kept.companyId)) : listed;
    },
    republishClaimed: async (companyId) => { visited.push(companyId); return ok(undefined) as never; },
    checkClaimed: async (companyId) => { visited.push(companyId); return ok(undefined) as never; },
  });

  expect(visited).toContain(kept.companyId);
  expect(visited).not.toContain(deleted.companyId);
  await markForDeletion(admin, kept.companyId);
  await run([deleted.companyId, kept.companyId]);
});

test("alerts only about companies marked for days, with their ids", async () => {
  const old = await business("Kira Store");
  const recent = await business("Marta Store");
  const day = 24 * 60 * 60 * 1000;
  await markForDeletion(admin, old.companyId, new Date(Date.now() - 4 * day));
  await markForDeletion(admin, recent.companyId, new Date(Date.now() - day));
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const notify = vi.fn(async () => ok(null));

  await runOverdueDeletionAlert({ notify, listMarkedCompanies: async () => {
    const listed = await listMarkedCompanies();
    return listed.success ? ok(listed.data.filter((company) => [old.companyId, recent.companyId].includes(company.companyId))) : listed;
  } });

  expect(notify).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ companyId: old.companyId })], expect.any(String));
  error.mockRestore();
  await run([old.companyId, recent.companyId]);
});

type Events = { "test.done": { value: string } };
const parsePayload = (input: unknown) => ok(input as { companyId: string; value: string });
const metadata = () => ({ eventId: randomUUID(), occurredAt: new Date().toISOString() });
const noRetry = { retries: 0, retryDelaySeconds: 0, exponentialBackoff: false, concurrency: 1 };

async function dropQueues(names: readonly string[]) {
  await admin.query("DELETE FROM pgboss.job WHERE name = ANY($1)", [names]);
  await admin.query("DELETE FROM pgboss.queue WHERE name = ANY($1)", [names]);
}

test("deletes the stored jobs of the business and keeps those of another", async () => {
  const deleted = await business("Kira Store");
  const kept = await business("Marta Store");
  const id = `deletion-jobs-${randomUUID().slice(0, 8)}`;
  const subscription: EventSubscription<Events, "test.done"> = { id, name: "test.done", handler: async () => ok(undefined), parsePayload, policy: noRetry };
  const producer = createPgBossProvider<Events>({ connectionString: process.env.DATABASE_URL!, subscriptions: [subscription] });
  const stored = async () => (await admin.query(`SELECT data->'payload'->>'companyId' AS company, state::text FROM pgboss.job WHERE name = $1 ORDER BY 1, 2`, [id])).rows;
  try {
    await producer.start();
    for (const { companyId } of [deleted, kept]) {
      for (const value of ["waiting", "completed", "failed"]) {
        await withTenantIsolation(companyId, () => producer.publish("test.done", { companyId, value }, metadata()));
      }
    }
    for (const state of ["completed", "failed"]) {
      await admin.query(`UPDATE pgboss.job SET state = $2::pgboss.job_state WHERE name = $1 AND data->'payload'->>'value' = $2`, [id, state]);
    }
    await markForDeletion(admin, deleted.companyId);
    await run([deleted.companyId]);

    expect(await stored()).toEqual(["completed", "created", "failed"].map((state) => expect.objectContaining({ company: kept.companyId, state })));
  } finally {
    await producer.stop();
    await dropQueues([id]);
  }
});

test("a queued job of a deleted business completes without running", async () => {
  const marked = await business("Kira Store");
  const open = await business("Marta Store");
  const missing = randomUUID();
  const suffix = randomUUID().slice(0, 8);
  const calls: string[] = [];
  const deadLetters: string[] = [];
  const queued: EventSubscription<Events, "test.done"> = { id: `deletion-queued-${suffix}`, name: "test.done", parsePayload, policy: noRetry,
    handler: async ({ companyId }) => { calls.push(companyId); return ok(undefined); } };
  // Its handler closes the company and fails, so the dead letter runs for a closed company.
  const failing: EventSubscription<Events, "test.done"> = { id: `deletion-failing-${suffix}`, name: "test.done", parsePayload,
    handler: async ({ companyId, value }) => {
      if (value !== "close") return ok(undefined);
      await markForDeletion(admin, companyId);
      return err({ code: "FAILED", message: "failed", retryable: false });
    },
    policy: { ...noRetry, orderingKey: () => "one-key", deadLetter: { id: `deletion-dead-${suffix}`, policy: noRetry,
      handler: async ({ companyId }) => { deadLetters.push(companyId); return ok(undefined); } } } };
  const subscriptions = [queued, failing];
  const producer = createPgBossProvider<Events>({ connectionString: process.env.DATABASE_URL!, subscriptions });
  const worker = createPgBossProvider<Events>({ connectionString: process.env.DATABASE_URL!, subscriptions, consume: true, isCompanyOpen, superviseIntervalSeconds: 1 });
  const names = [queued.id, failing.id, `deletion-dead-${suffix}`];
  const info = vi.spyOn(log, "info");
  const publish = (companyId: string, value: string) => withTenantIsolation(companyId, () => producer.publish("test.done", { companyId, value }, metadata()));
  try {
    await producer.start();
    await markForDeletion(admin, marked.companyId);
    await publish(marked.companyId, "plain");
    await publish(missing, "plain");
    await publish(open.companyId, "close");
    await worker.start();
    expect((await worker.subscribe(queued)).success).toBe(true);
    expect((await worker.subscribe(failing)).success).toBe(true);

    await vi.waitFor(async () => {
      const jobs = (await admin.query(`SELECT name, state::text FROM pgboss.job WHERE name = ANY($1)`, [names])).rows;
      // Every job ended, and the failed source job is gone: its ordering key is free.
      expect(jobs.map((job) => job.state).every((state) => state === "completed")).toBe(true);
      expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "event_skipped_company_closed", handler: `deletion-dead-${suffix}` }), expect.any(String));
    }, { timeout: 30_000, interval: 200 });
    expect(calls).not.toContain(marked.companyId);
    expect(calls).not.toContain(missing);
    expect(deadLetters).toEqual([]);
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "event_skipped_company_closed", companyId: marked.companyId, handler: queued.id }), expect.any(String));
  } finally {
    info.mockRestore();
    await worker.stop();
    await producer.stop();
    await dropQueues(names);
    await markForDeletion(admin, marked.companyId);
    await run([marked.companyId, open.companyId]);
  }
});
