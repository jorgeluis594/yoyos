import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const target = migrations.findIndex((name) => name.endsWith("_move_stock_to_main_warehouse"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

/** A database with every migration before M2; company A has three variants (0, 7, 120), company B one (3), company C one (4) created without a main warehouse. */
async function databaseBeforeM2() {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `stock_move_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await db.connect();
  migrate(url.toString(), migrations.slice(0, target));
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [index, id] of [a, b].entries()) await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, $2, 'PE')`, [id, `Store ${index}`]);
  const variants: { companyId: string; variantId: string; quantity: number }[] = [];
  async function seed(companyId: string, quantities: number[]) {
    const productId = randomUUID();
    await db.query(`INSERT INTO "Product" (id, "companyId", name, currency, "qrCode", status, "createdAt", "updatedAt") VALUES ($1, $2, 'P', 'PEN', $3, 'active', now(), now())`, [productId, companyId, randomUUID()]);
    for (const quantity of quantities) {
      const variantId = randomUUID();
      await db.query(`INSERT INTO "ProductVariant" (id, "companyId", "productId", "combinationKey", "salePrice", "qrCode", status) VALUES ($1, $2, $3, $4, 10, $4, 'active')`, [variantId, companyId, productId, randomUUID()]);
      await db.query(`INSERT INTO "ProductStock" ("variantId", "companyId", quantity) VALUES ($1, $2, $3)`, [variantId, companyId, quantity]);
      variants.push({ companyId, variantId, quantity });
    }
  }
  await seed(a, [0, 7, 120]);
  await seed(b, [3]);
  // Company C is created after M1 by an old replica: no main warehouse.
  await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store C', 'PE')`, [c]);
  await seed(c, [4]);
  const close = async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); };
  return { db, url: url.toString(), variants, companies: { a, b, c }, close };
}

test("M2 keeps every variant's stock quantity identical in its company's main warehouse and drops ProductStock", async () => {
  expect(target).toBeGreaterThan(0);
  const { db, url, variants, companies, close } = await databaseBeforeM2();
  try {
    migrate(url, [migrations[target]]);
    const rows = await db.query(`SELECT ws."companyId", ws."variantId", ws.quantity::int AS quantity FROM "WarehouseStock" ws JOIN "Warehouse" w ON w.id = ws."warehouseId" AND w."isMain"`);
    expect(rows.rows.map((row) => row.quantity).sort((x, y) => x - y)).toEqual([0, 3, 4, 7, 120]);
    for (const variant of variants) expect(rows.rows).toContainEqual({ companyId: variant.companyId, variantId: variant.variantId, quantity: variant.quantity });
    expect((await db.query(`SELECT to_regclass('"ProductStock"') AS table`)).rows[0].table).toBeNull();
    expect(companies.a).toBeTruthy();
  } finally { await close(); }
});

test("M2 gives a company created after M1 its main warehouse before copying its stock", async () => {
  const { db, url, companies, close } = await databaseBeforeM2();
  try {
    migrate(url, [migrations[target]]);
    const rows = await db.query(`SELECT w.name, ws.quantity::int AS quantity FROM "Warehouse" w JOIN "WarehouseStock" ws ON ws."warehouseId" = w.id WHERE w."companyId" = $1 AND w."isMain"`, [companies.c]);
    expect(rows.rows).toEqual([{ name: "Principal", quantity: 4 }]);
  } finally { await close(); }
});

test("M2 run by a role without BYPASSRLS raises and keeps ProductStock", async () => {
  const { db, url, close } = await databaseBeforeM2();
  try {
    const role = `no_bypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await db.query(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`);
    await db.query(`GRANT ALL ON SCHEMA public TO ${role}`);
    expect(() => execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", "-c", `SET ROLE ${role}`, "-f", `prisma/migrations/${migrations[target]}/migration.sql`], { stdio: "pipe" })).toThrow(/must bypass row level security/);
    expect((await db.query(`SELECT to_regclass('"ProductStock"') AS table`)).rows[0].table).not.toBeNull();
    await db.query(`DROP OWNED BY ${role}`);
    await db.query(`DROP ROLE ${role}`);
  } finally { await close(); }
});

test("M2 raises and rolls back when a copied quantity would differ", async () => {
  const { db, url, close } = await databaseBeforeM2();
  try {
    // A copy that alters a quantity makes the value-by-value check fail.
    const sql = readFileSync(`prisma/migrations/${migrations[target]}/migration.sql`, "utf8")
      .replace(`SELECT ps."companyId", w.id, ps."variantId", ps.quantity FROM "ProductStock" ps`, `SELECT ps."companyId", w.id, ps."variantId", ps.quantity + 1 FROM "ProductStock" ps`);
    expect(() => execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, stdio: "pipe" })).toThrow(/was not copied/);
    expect((await db.query(`SELECT to_regclass('"ProductStock"') AS table`)).rows[0].table).not.toBeNull();
    expect((await db.query(`SELECT to_regclass('"WarehouseStock"') AS table`)).rows[0].table).toBeNull();
  } finally { await close(); }
});

test("list_companies_with_overdue_stock_deductions runs after M2 and no longer names ProductStock", async () => {
  const { db, url, close } = await databaseBeforeM2();
  try {
    migrate(url, [migrations[target]]);
    await db.query(`SELECT * FROM public.list_companies_with_overdue_stock_deductions()`);
    const body = (await db.query(`SELECT pg_get_functiondef('public.list_companies_with_overdue_stock_deductions'::regproc) AS def`)).rows[0].def as string;
    expect(body).not.toContain("ProductStock");
    expect(body).toContain("WarehouseStock");
  } finally { await close(); }
});
