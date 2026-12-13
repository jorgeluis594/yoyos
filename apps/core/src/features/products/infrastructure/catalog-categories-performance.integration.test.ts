import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { products } from "@core/src/features/products/composition";
import type { CategoryId } from "@core/src/features/products/domain/category";

// Opt-in: `CATALOG_CATEGORY_PERFORMANCE=1 sh scripts/run-tests.sh integration src/features/products/infrastructure/catalog-categories-performance.integration.test.ts`
// seeds 5,000 offered products, 100 categories and 3 assignments per product as `core_app` (plans differ under RLS) and prints each timing and plan.
const enabled = process.env.CATALOG_CATEGORY_PERFORMANCE === "1";
const budgetMs = 100;
const assistantStatementTimeoutMs = 330;
const productCount = 5000;
const categoryCount = 100;
const loaded = randomUUID() as CompanyId;
const empty = randomUUID() as CompanyId;
let polosId = "";
let smallId = "";

async function createCompany(id: CompanyId) {
  await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Carga", country: "PE" } }));
}

/** One bulk statement per table through generate_series, inside the tenant, so the rows go through the same policies as the app. */
async function seedProducts(id: CompanyId) {
  await withTenantIsolation(id, async () => {
    await prisma.$executeRaw`INSERT INTO "Product" (id, name, currency, "qrCode", status, "createdAt", "updatedAt", "structureVersion")
      SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Producto ' || n, 'PEN', 'qr-p-' || ${id} || n, 'active', now() - (n || ' seconds')::interval, now(), 1
      FROM generate_series(1, ${productCount}) n`;
    await prisma.$executeRaw`INSERT INTO "ProductVariant" (id, "productId", "combinationKey", "salePrice", "qrCode", status)
      SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '', 10, 'qr-v-' || ${id} || n, 'active'
      FROM generate_series(1, ${productCount}) n`;
  });
}

/** Freshly bulk-loaded tables have no statistics (a production store has them from autovacuum), so the plans are measured after ANALYZE as the table owner. */
async function analyze() {
  const admin = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await admin.connect();
  try {
    for (const table of ["Product", "ProductVariant", "ProductCategory", "ProductCategoryAssignment"]) await admin.query(`ANALYZE "${table}"`);
  } finally { await admin.end(); }
}

beforeAll(async () => {
  if (!enabled) return;
  await createCompany(loaded);
  await createCompany(empty);
  // Product ids are unique across companies, so the empty store gets its own range through a different prefix.
  await seedProducts(loaded);
  await withTenantIsolation(loaded, async () => {
    await prisma.$executeRaw`INSERT INTO "ProductCategory" (id, name, "normalizedName", "updatedAt")
      SELECT ('00000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, 'Categoría ' || n, 'categoria ' || n, now() FROM generate_series(1, ${categoryCount}) n`;
    // Three categories per product: one big (category 1), one rotating, one small (category 100 holds 5 products).
    await prisma.$executeRaw`INSERT INTO "ProductCategoryAssignment" ("productId", "categoryId", position)
      SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-a000-' || lpad(c::text, 12, '0'))::uuid, pos
      FROM (SELECT n, 1 AS c, 0 AS pos FROM generate_series(1, ${productCount}) n
        UNION ALL SELECT n, 2 + (n % 98), 1 FROM generate_series(1, ${productCount}) n
        UNION ALL SELECT n, 100, 2 FROM generate_series(1, 5) n) rows`;
  });
  await analyze();
  polosId = "00000000-0000-4000-a000-000000000001";
  smallId = "00000000-0000-4000-a000-000000000100";
}, 120_000);

afterAll(async () => {
  if (!enabled) return;
  for (const id of [loaded, empty]) await withTenantIsolation(id, async () => {
    await prisma.productCategory.deleteMany();
    await prisma.productVariant.deleteMany();
    await prisma.product.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
}, 120_000);

async function median(runs: number, work: () => Promise<unknown>): Promise<number> {
  await work();
  const times: number[] = [];
  for (let run = 0; run < runs; run++) {
    const start = performance.now();
    await work();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
}
const report = (label: string, value: unknown) => process.stderr.write(`[catalog-categories-performance] ${label}: ${typeof value === "number" ? `${value.toFixed(1)} ms` : value}\n`);

const countsPlan = (company: CompanyId, requested: string | null) => withTenantIsolation(company, () => withinTransaction(async () => ({ success: true as const, data: (await prisma.$queryRaw<{ "QUERY PLAN": string }[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS)
  WITH offered AS (
    SELECT p.id FROM "Product" p
    WHERE p."companyId" = ${company}::uuid AND p.status = 'active' AND NOT p.hidden AND p.currency = 'PEN'
      AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active'))
  SELECT NULL::uuid AS id, NULL::text AS name, count(*)::int AS count FROM offered
  WHERE EXISTS (SELECT 1 FROM "ProductCategory" WHERE "companyId" = ${company}::uuid)
  UNION ALL
  SELECT c.id, c.name, count(o.id)::int AS count
  FROM "ProductCategory" c
  LEFT JOIN "ProductCategoryAssignment" a ON a."companyId" = c."companyId" AND a."categoryId" = c.id
  LEFT JOIN offered o ON o.id = a."productId"
  WHERE c."companyId" = ${company}::uuid
  GROUP BY c.id, c.name
  HAVING count(o.id) > 0 OR c.id = ${requested}::uuid`)).map((row) => row["QUERY PLAN"]).join("\n") })));

describe.skipIf(!enabled)("catalog categories on a 5,000-product store", () => {
  test("counts 5,000 offered products in 100 categories within the initial 100 ms budget", async () => {
    const time = await withTenantIsolation(loaded, () => median(7, () => products.listCatalogCategories({ currency: "PEN", requestedId: null })));
    report("counts", time);
    const counted = await withTenantIsolation(loaded, () => products.listCatalogCategories({ currency: "PEN", requestedId: null }));
    expect(counted).toMatchObject({ success: true, data: { total: productCount } });
    expect(counted.success && counted.data.categories).toHaveLength(categoryCount);
    report("counts plan", (await countsPlan(loaded, null)).success ? "see below" : "");
    process.stderr.write(`${(await countsPlan(loaded, null)).data}\n`);
    expect(time).toBeLessThan(budgetMs);
  }, 120_000);

  test("the filtered page statement stays within 100 ms for the largest and for a 5-product category", async () => {
    for (const [label, categoryId] of [["largest", polosId], ["small", smallId]] as const) {
      const time = await withTenantIsolation(loaded, () => median(7, () => products.listForCatalog({ currency: "PEN", search: null, categoryId: categoryId as CategoryId, offset: 0, limit: 24 })));
      report(`page ${label}`, time);
      expect(time).toBeLessThan(budgetMs);
    }
    const small = await withTenantIsolation(loaded, () => products.listForCatalog({ currency: "PEN", search: null, categoryId: smallId as CategoryId, offset: 0, limit: 24 }));
    expect(small.success && small.data.items).toHaveLength(5);
    const plan = await withTenantIsolation(loaded, () => withinTransaction(async () => ({ success: true as const, data: (await prisma.$queryRaw<{ "QUERY PLAN": string }[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS)
      SELECT p.id FROM "Product" p
      WHERE p."companyId" = ${loaded}::uuid AND p.status = 'active' AND NOT p.hidden AND p.currency = 'PEN'
        AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active')
        AND EXISTS (SELECT 1 FROM "ProductCategoryAssignment" a WHERE a."companyId" = p."companyId" AND a."productId" = p.id AND a."categoryId" = ${smallId}::uuid)
      ORDER BY p."createdAt" DESC, p.id ASC LIMIT 25 OFFSET 0`)).map((row) => row["QUERY PLAN"]).join("\n") })));
    process.stderr.write(`${plan.data}\n`);
    // The small category is driven by (companyId, categoryId, productId), not by a scan of the 5,000 products.
    expect(plan.data).toMatch(/ProductCategoryAssignment_companyId_categoryId_productId_idx/);
  }, 120_000);

  test("the ver_categorias statement stays below the 330 ms assistant statement timeout", async () => {
    // The assistant tool lists every category with its offered-product count; same shape as the counts statement without the store total.
    const time = await withTenantIsolation(loaded, () => median(7, () => prisma.$queryRaw(Prisma.sql`
      SELECT c.id, c.name, count(p.id)::int AS count
      FROM "ProductCategory" c
      LEFT JOIN "ProductCategoryAssignment" a ON a."companyId" = c."companyId" AND a."categoryId" = c.id
      LEFT JOIN "Product" p ON p."companyId" = a."companyId" AND p.id = a."productId" AND p.status = 'active' AND NOT p.hidden
      WHERE c."companyId" = ${loaded}::uuid GROUP BY c.id, c.name ORDER BY c.name`)));
    report("ver_categorias shape", time);
    expect(time).toBeLessThan(assistantStatementTimeoutMs);
  }, 120_000);

  test("the counts statement reads no Product rows for a 5,000-product store without categories", async () => {
    // A second store with products and no category: the InitPlan makes both branches skip the scan.
    await withTenantIsolation(empty, async () => {
      await prisma.$executeRaw`INSERT INTO "Product" (id, name, currency, "qrCode", status, "createdAt", "updatedAt", "structureVersion")
        SELECT ('00000000-0000-4000-b000-' || lpad(n::text, 12, '0'))::uuid, 'Producto ' || n, 'PEN', 'qr-e-' || ${empty} || n, 'active', now(), now(), 1 FROM generate_series(1, ${productCount}) n`;
      await prisma.$executeRaw`INSERT INTO "ProductVariant" (id, "productId", "combinationKey", "salePrice", "qrCode", status)
        SELECT ('00000000-0000-4000-c000-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-b000-' || lpad(n::text, 12, '0'))::uuid, '', 10, 'qr-ev-' || ${empty} || n, 'active' FROM generate_series(1, ${productCount}) n`;
    });
    await analyze();
    const plan = (await countsPlan(empty, null)).data;
    process.stderr.write(`${plan}\n`);
    // Both scans of `offered` appear in the plan but never run: the uncorrelated EXISTS is false.
    expect(plan).not.toMatch(/Seq Scan on "?Product"?[^\n]*actual time=[^\n]*rows=[1-9]/);
    expect(plan).not.toMatch(/Index (Only )?Scan[^\n]*on "?Product"?[^\n]*actual time=[^\n]*rows=[1-9]/);
    const time = await withTenantIsolation(empty, () => median(7, () => products.listCatalogCategories({ currency: "PEN", requestedId: null })));
    report("counts without categories", time);
    expect(time).toBeLessThan(budgetMs);
  }, 120_000);
});
