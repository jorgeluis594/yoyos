import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { products } from "@core/src/features/products/composition";
import type { CategoryId } from "@core/src/features/products/domain/category";

// Opt-in: `CATALOG_SECTIONS_PERFORMANCE=1 sh scripts/run-tests.sh integration src/features/products/infrastructure/catalog-sections-performance.integration.test.ts`
// seeds 5,000 offered products and 100 categories as `core_app` (plans differ under RLS), all products in category 1 (the worst case:
// each category walks all its assignments before the top 4), and prints the timing of the real repository statement and, below it, the
// plan of its inner LATERAL (the part that walks the assignments and sorts); the photo join and the card aggregates run for at most 32 products.
// The id ranges differ from catalog-categories-performance.integration.test.ts so both opt-in tests can run together.
const enabled = process.env.CATALOG_SECTIONS_PERFORMANCE === "1";
const budgetMs = 100;
const productCount = 5000;
const categoryCount = 100;
const sectionCount = 8;
const loaded = randomUUID() as CompanyId;
const categoryOf = (n: number) => `00000000-0000-4000-a100-${String(n).padStart(12, "0")}` as CategoryId;

async function analyze() {
  const admin = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await admin.connect();
  try {
    for (const table of ["Product", "ProductVariant", "ProductCategory", "ProductCategoryAssignment", "ProductPhoto", "WarehouseStock"]) await admin.query(`ANALYZE "${table}"`);
  } finally { await admin.end(); }
}

beforeAll(async () => {
  if (!enabled) return;
  await withTenantIsolation(loaded, async () => {
    await prisma.company.create({ data: { id: loaded, name: "Carga", country: "PE" } });
    await prisma.$executeRaw`INSERT INTO "Product" (id, name, currency, "qrCode", status, "createdAt", "updatedAt", "structureVersion")
      SELECT ('00000000-0000-4000-8100-' || lpad(n::text, 12, '0'))::uuid, 'Producto ' || n, 'PEN', 'qr-p-' || ${loaded} || n, 'active', now() - (n || ' seconds')::interval, now(), 1
      FROM generate_series(1, ${productCount}) n`;
    await prisma.$executeRaw`INSERT INTO "ProductVariant" (id, "productId", "combinationKey", "salePrice", "qrCode", status)
      SELECT ('00000000-0000-4000-9100-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-8100-' || lpad(n::text, 12, '0'))::uuid, '', 10, 'qr-v-' || ${loaded} || n, 'active'
      FROM generate_series(1, ${productCount}) n`;
    await prisma.$executeRaw`INSERT INTO "ProductCategory" (id, name, "normalizedName", "updatedAt")
      SELECT ('00000000-0000-4000-a100-' || lpad(n::text, 12, '0'))::uuid, 'Categoría ' || n, 'categoria ' || n, now() FROM generate_series(1, ${categoryCount}) n`;
    // Every product in category 1; each of the other categories holds one product in ten.
    await prisma.$executeRaw`INSERT INTO "ProductCategoryAssignment" ("productId", "categoryId", position)
      SELECT ('00000000-0000-4000-8100-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-a100-' || lpad(c::text, 12, '0'))::uuid, pos
      FROM (SELECT n, 1 AS c, 0 AS pos FROM generate_series(1, ${productCount}) n UNION ALL SELECT n, 2 + (n % 99), 1 FROM generate_series(1, ${productCount}, 10) n) rows`;
  });
  await analyze();
}, 120_000);

afterAll(async () => {
  if (!enabled) return;
  await withTenantIsolation(loaded, async () => {
    await prisma.productCategory.deleteMany();
    await prisma.productVariant.deleteMany();
    await prisma.product.deleteMany();
    await prisma.company.deleteMany({ where: { id: loaded } });
  });
}, 120_000);

const requested = Array.from({ length: sectionCount }, (_, index) => categoryOf(1 + index));

describe.skipIf(!enabled)("catalog sections on a 5,000-product store", () => {
  test("reads 8 sections of 4 products within budget at 5,000 products and prints the plan", async () => {
    const run = () => withTenantIsolation(loaded, () => products.listNewestPerCategory({ currency: "PEN", categoryIds: requested, perCategory: 4 }));
    await run();
    const times: number[] = [];
    for (let index = 0; index < 7; index++) {
      const start = performance.now();
      await run();
      times.push(performance.now() - start);
    }
    const median = times.sort((a, b) => a - b)[3]!;
    process.stderr.write(`[catalog-sections-performance] median: ${median.toFixed(1)} ms\n`);
    const result = await run();
    expect(result.success && result.data.get(categoryOf(1))).toHaveLength(4);
    const plan = await withTenantIsolation(loaded, () => withinTransaction(async () => ({ success: true as const, data: (await prisma.$queryRaw<{ "QUERY PLAN": string }[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS)
      SELECT s."categoryId", p.id FROM unnest(${requested}::uuid[]) WITH ORDINALITY AS s("categoryId", ord)
      CROSS JOIN LATERAL (SELECT p.id, p."createdAt" FROM "ProductCategoryAssignment" ca
        JOIN "Product" p ON p."companyId" = ca."companyId" AND p.id = ca."productId"
        WHERE ca."companyId" = ${loaded}::uuid AND ca."categoryId" = s."categoryId" AND p.status = 'active' AND NOT p.hidden AND p.currency = 'PEN'
          AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active')
        ORDER BY p."createdAt" DESC, p.id ASC LIMIT 4) p ORDER BY s.ord`)).map((row) => row["QUERY PLAN"]).join("\n") })));
    process.stderr.write(`[catalog-sections-performance] plan of the inner LATERAL (not the full statement):\n${plan.data}\n`);
    expect(median).toBeLessThan(budgetMs);
  }, 120_000);
});
