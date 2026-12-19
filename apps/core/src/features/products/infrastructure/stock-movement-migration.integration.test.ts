import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_add_stock_movements"));

function migrate(url: string, names: readonly string[], ...before: string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...before.flatMap((statement) => ["-c", statement]), ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

/** A database with every migration before the movements one; company A has variants at 0, 7 and 120, company B one at 3. */
async function databaseBeforeMovements() {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `stock_movements_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  migrate(url.toString(), migrations.slice(0, target));
  const [a, b] = [randomUUID(), randomUUID()];
  const variants: { companyId: string; variantId: string; quantity: number }[] = [];
  async function seed(companyId: string, quantities: number[]) {
    await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [companyId]);
    const warehouseId = randomUUID();
    await db.query(`INSERT INTO "Warehouse" (id, "companyId", name, "isMain") VALUES ($1, $2, 'Principal', true) ON CONFLICT DO NOTHING`, [warehouseId, companyId]);
    const main = (await db.query(`SELECT id FROM "Warehouse" WHERE "companyId" = $1 AND "isMain"`, [companyId])).rows[0].id as string;
    const productId = randomUUID();
    await db.query(`INSERT INTO "Product" (id, "companyId", name, currency, "qrCode", status, "createdAt", "updatedAt") VALUES ($1, $2, 'P', 'PEN', $3, 'active', now(), now())`, [productId, companyId, randomUUID()]);
    for (const quantity of quantities) {
      const variantId = randomUUID();
      await db.query(`INSERT INTO "ProductVariant" (id, "companyId", "productId", "combinationKey", "salePrice", "qrCode", status) VALUES ($1, $2, $3, $4, 10, $4, 'active')`, [variantId, companyId, productId, randomUUID()]);
      await db.query(`INSERT INTO "WarehouseStock" ("warehouseId", "variantId", "companyId", quantity) VALUES ($1, $2, $3, $4)`, [main, variantId, companyId, quantity]);
      variants.push({ companyId, variantId, quantity });
    }
  }
  await seed(a, [0, 7, 120]);
  await seed(b, [3]);
  const close = async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); };
  return { db, url: url.toString(), variants, close };
}

test("the migration gives every main-warehouse row with stock one initial stock movement without user", async () => {
  expect(target).toBeGreaterThan(0);
  const { db, url, variants, close } = await databaseBeforeMovements();
  try {
    migrate(url, [migrations[target]]);
    const rows = await db.query(`SELECT "companyId", "variantId", kind, quantity::int AS quantity, "resultingStock"::int AS "resultingStock", "userId", "orderId", "adjustmentId" FROM "StockMovement"`);
    expect(rows.rows).toHaveLength(3);
    for (const variant of variants.filter((item) => item.quantity > 0)) {
      expect(rows.rows).toContainEqual({ companyId: variant.companyId, variantId: variant.variantId, kind: "initial_stock", quantity: variant.quantity, resultingStock: variant.quantity, userId: null, orderId: null, adjustmentId: null });
    }
    expect(rows.rows.some((row) => row.variantId === variants.find((item) => item.quantity === 0)?.variantId)).toBe(false);
  } finally { await close(); }
});

test("the migration fails closed when the role does not bypass row level security", async () => {
  const { db, url, close } = await databaseBeforeMovements();
  try {
    const role = `no_bypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await db.query(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`);
    await db.query(`GRANT ALL ON SCHEMA public TO ${role}`);
    expect(() => migrate(url, [migrations[target]], `SET ROLE ${role}`)).toThrow(/must bypass row level security/);
    expect((await db.query(`SELECT to_regclass('"StockMovement"') AS table`)).rows[0].table).toBeNull();
    await db.query(`DROP OWNED BY ${role}`);
    await db.query(`DROP ROLE ${role}`);
  } finally { await close(); }
});
