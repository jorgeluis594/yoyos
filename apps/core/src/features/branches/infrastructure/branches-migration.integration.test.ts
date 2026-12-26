import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const branchesMigration = migrations.findIndex((name) => name.endsWith("_add_warehouse_keeper_role"));

async function withScratchDatabase(work: (db: pg.Client, migrate: (names: readonly string[]) => void) => Promise<void>) {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `branches_${randomUUID().replaceAll("-", "")}`;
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

test("the migration gives every company a main branch, its orders, register and sellers", async () => {
  expect(branchesMigration).toBeGreaterThan(0);
  await withScratchDatabase(async (db, migrate) => {
    migrate(migrations.slice(0, branchesMigration));
    const [store, bare] = [randomUUID(), randomUUID()];
    const warehouseId = randomUUID();
    for (const id of [store, bare]) await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [id]);
    await db.query(`INSERT INTO "Warehouse" (id, "companyId", name, "isMain") VALUES ($1, $2, 'Principal', true)`, [warehouseId, store]);
    for (const [userId, role] of [["admin", "admin"], ["rosa", "seller"], ["ana", "seller"]] as const)
      await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", "companyId", "companyRole") VALUES ($1, $1, $1 || '@example.test', true, now(), now(), $2, $3)`, [userId, store, role]);
    await db.query(`INSERT INTO "CashRegister" (id, "companyId", "isMain", "createdAt") VALUES ($1, $2, true, now())`, [randomUUID(), store]);
    for (const number of [1001, 1002])
      await db.query(`INSERT INTO "Order" (id, number, "companyId", "fromCatalog", currency, total, "itemsTotal", "createdAt") VALUES ($1, $2, $3, true, 'PEN', 10, 10, now())`, [randomUUID(), number, store]);

    migrate(migrations.slice(branchesMigration));

    const branches = (await db.query(`SELECT b.id, b."companyId", b.name, b."isMain", w.id AS warehouse FROM "Branch" b JOIN "Warehouse" w ON w.id = b."warehouseId" AND w."companyId" = b."companyId"`)).rows;
    expect(branches).toHaveLength(2);
    expect(branches.every((branch) => branch.name === "Principal" && branch.isMain)).toBe(true);
    const main = branches.find((branch) => branch.companyId === store)!;
    expect(main.warehouse).toBe(warehouseId);
    expect((await db.query(`SELECT "branchId" FROM "Order" WHERE "companyId" = $1`, [store])).rows).toEqual([{ branchId: main.id }, { branchId: main.id }]);
    expect((await db.query(`SELECT "branchId" FROM "CashRegister" WHERE "companyId" = $1`, [store])).rows).toEqual([{ branchId: main.id }]);
    expect((await db.query(`SELECT "userId", "branchId" FROM "BranchAssignment" ORDER BY "userId"`)).rows).toEqual([{ userId: "ana", branchId: main.id }, { userId: "rosa", branchId: main.id }]);
    expect((await db.query(`SELECT "nameKey" FROM "Warehouse"`)).rows).toEqual([{ nameKey: "principal" }, { nameKey: "principal" }]);
  });
});
