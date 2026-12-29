import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_add_account_deletion"));

async function withScratchDatabase(work: (db: pg.Client, migrate: (names: readonly string[]) => void) => Promise<void>) {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `account_deletion_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.connect();
    await work(db, (names) => { execFileSync("psql", [url.toString(), "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" }); });
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
}

test("existing people and companies keep their data, and a deleted person's row must be empty", async () => {
  expect(target).toBeGreaterThan(0);
  await withScratchDatabase(async (db, migrate) => {
    migrate(migrations.slice(0, target));
    const store = randomUUID();
    await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Kira Store', 'PE')`, [store]);
    await db.query(`INSERT INTO "user" (id, name, email, image, "emailVerified", "createdAt", "updatedAt", "companyId", "companyRole") VALUES ('luis', 'Luis', 'luis@example.test', 'photo', true, now(), now(), $1, 'seller')`, [store]);

    migrate(migrations.slice(target));

    expect((await db.query(`SELECT name, "deletionRequestedAt" FROM "Company"`)).rows).toEqual([{ name: "Kira Store", deletionRequestedAt: null }]);
    expect((await db.query(`SELECT name, email, image, "companyAccessActive", "deletedAt" FROM "user"`)).rows)
      .toEqual([{ name: "Luis", email: "luis@example.test", image: "photo", companyAccessActive: true, deletedAt: null }]);

    const empty = { name: "''", image: "NULL", companyAccessActive: "false", companyId: `"companyId"`, companyRole: `"companyRole"` };
    const erase = (change: Partial<typeof empty>) => db.query(`UPDATE "user" SET "deletedAt" = now(), ${Object.entries({ ...empty, ...change }).map(([column, value]) => `"${column}" = ${value}`).join(", ")} WHERE id = 'luis'`);
    for (const change of [{ name: `"name"` }, { image: "'photo'" }, { companyAccessActive: "true" }, { companyId: "NULL", companyRole: "NULL" }])
      await expect(erase(change)).rejects.toMatchObject({ constraint: "user_deleted_is_empty" });
    await expect(erase({})).resolves.toMatchObject({ rowCount: 1 });
  });
});
