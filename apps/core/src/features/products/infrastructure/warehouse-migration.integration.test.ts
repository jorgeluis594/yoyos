import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_add_main_warehouse"));

function migrate(url: string, names: readonly string[], ...before: string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...before.flatMap((statement) => ["-c", statement]), ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

/** A database with every migration before M1 and two companies, as the administrator. */
async function databaseBeforeM1() {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `main_warehouse_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  migrate(url.toString(), migrations.slice(0, target));
  const companies = [randomUUID(), randomUUID()];
  for (const [index, id] of companies.entries()) await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, $2, 'PE')`, [id, `Store ${index}`]);
  const close = async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); };
  return { db, url: url.toString(), companies, close };
}

test("M1 gives every existing company exactly one main warehouse", async () => {
  expect(target).toBeGreaterThan(0);
  const { db, url, companies, close } = await databaseBeforeM1();
  try {
    migrate(url, [migrations[target]]);
    const rows = await db.query(`SELECT "companyId", name, "isMain" FROM "Warehouse" ORDER BY "companyId"`);
    expect(rows.rows).toEqual([...companies].sort().map((companyId) => ({ companyId, name: "Principal", isMain: true })));
  } finally { await close(); }
});

test("M1 run by a role without BYPASSRLS raises and changes nothing", async () => {
  const { db, url, close } = await databaseBeforeM1();
  try {
    const role = `no_bypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await db.query(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`);
    await db.query(`GRANT ALL ON SCHEMA public TO ${role}`);
    expect(() => migrate(url, [migrations[target]], `SET ROLE ${role}`)).toThrow(/must bypass row level security/);
    expect((await db.query(`SELECT to_regclass('"Warehouse"') AS table`)).rows[0].table).toBeNull();
    await db.query(`DROP OWNED BY ${role}`);
    await db.query(`DROP ROLE ${role}`);
  } finally { await close(); }
});
