import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const defaultMigration = migrations.findIndex((name) => name.endsWith("_default_product_qr_codes"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

test("the migration keeps the stored codes and fills new rows", async () => {
  expect(defaultMigration).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `qr_default_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.connect();
    migrate(url.toString(), migrations.slice(0, defaultMigration));
    const [companyId, oldProduct, oldVariant, newProduct, newVariant] = Array.from({ length: 5 }, () => randomUUID());
    await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [companyId]);
    const product = (id: string, code?: string) => db.query(`INSERT INTO "Product" (id, "companyId", name, currency, status, "createdAt", "updatedAt"${code ? `, "qrCode"` : ""})
      VALUES ($1, $2, 'Casaca', 'PEN', 'active', now(), now()${code ? ", $3" : ""})`, code ? [id, companyId, code] : [id, companyId]);
    const variant = (id: string, productId: string, code?: string) => db.query(`INSERT INTO "ProductVariant" (id, "companyId", "productId", "combinationKey", "salePrice", status${code ? `, "qrCode"` : ""})
      VALUES ($1, $2, $3, '', 10, 'active'${code ? ", $4" : ""})`, code ? [id, companyId, productId, code] : [id, companyId, productId]);
    await product(oldProduct!, "product-code");
    await variant(oldVariant!, oldProduct!, "variant-code");

    migrate(url.toString(), migrations.slice(defaultMigration, defaultMigration + 1));
    await product(newProduct!);
    await variant(newVariant!, newProduct!);

    const codes = async (table: string, id: string) => (await db.query(`SELECT "qrCode" FROM "${table}" WHERE id = $1`, [id])).rows[0].qrCode as string;
    expect(await codes("Product", oldProduct!)).toBe("product-code");
    expect(await codes("ProductVariant", oldVariant!)).toBe("variant-code");
    for (const code of [await codes("Product", newProduct!), await codes("ProductVariant", newVariant!)]) expect(code).toMatch(/^[0-9a-f-]{36}$/);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
