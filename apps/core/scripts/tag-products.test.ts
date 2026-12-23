import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, test } from "vitest";
import { tagSourceHash } from "../src/features/products/domain/tagging-levels.ts";
import { loadTaxonomy } from "../src/features/products/infrastructure/product-tagging/taxonomy.ts";

test("products:tag publishes for untagged, stale and other-version products of every company and for no up-to-date one", async () => {
  if (!process.env.DATABASE_URL?.includes("core_test")) throw new Error("Run sh scripts/run-tests.sh integration");
  const { systemPrisma, prisma, withTenantIsolation } = await import("../src/shared/infrastructure/persistance.ts");
  const version = loadTaxonomy().version;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const run = () => execFileSync("pnpm", ["--silent", "products:tag"], { cwd: process.cwd(), env: { ...process.env, OPENAI_API_KEY: "test" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const companies = [randomUUID(), randomUUID()];
  const untagged = [randomUUID(), randomUUID()]; // one per company; the second is hidden
  const oldVersion = randomUUID();
  const upToDate = randomUUID();
  const published = async () => (await pool.query<{ productId: string }>(
    "SELECT data->'payload'->>'productId' AS \"productId\" FROM pgboss.job WHERE name = 'tag-product' AND data->'payload'->>'productId' = ANY($1) ORDER BY created_on",
    [[...untagged, oldVersion, upToDate]])).rows.map(({ productId }) => productId);
  const product = (id: string, extra: object = {}) => ({ id, name: "Shirt", currency: "PEN", qrCode: randomUUID(), status: "active", createdAt: new Date(), updatedAt: new Date(), ...extra });
  try {
    for (const [index, companyId] of companies.entries()) {
      await withTenantIsolation(companyId, async () => {
        await prisma.company.create({ data: { id: companyId, name: `Tagging ${index}`, country: "PE" } });
        await prisma.product.create({ data: product(untagged[index]!, index === 1 ? { hidden: true } : {}) });
        if (index === 0) {
          await prisma.product.create({ data: product(oldVersion) });
          await prisma.product.create({ data: product(upToDate) });
          await prisma.productTagging.create({ data: { productId: oldVersion, taxonomyVersion: "2025-01", outcome: "other", sourceHash: tagSourceHash("Shirt", []), taggedAt: new Date() } });
          await prisma.productTagging.create({ data: { productId: upToDate, taxonomyVersion: version, outcome: "other", sourceHash: tagSourceHash("Shirt", []), taggedAt: new Date() } });
        }
      });
      await systemPrisma.user.create({ data: { id: randomUUID(), name: "Seller", email: `${randomUUID()}@yoyos.test`, companyId, companyRole: "admin" } });
    }
    expect(run()).toContain(version);
    expect((await published()).sort()).toEqual([...untagged, oldVersion].sort());
    // Tag the old-version product as the job would; running again publishes only what is still stale.
    await withTenantIsolation(companies[0]!, async () => await prisma.productTagging.update({ where: { companyId_productId: { companyId: companies[0]!, productId: oldVersion } },
      data: { taxonomyVersion: version } }));
    run();
    expect((await published()).sort()).toEqual([...untagged, oldVersion, ...untagged].sort());
  } finally {
    await pool.query("DELETE FROM pgboss.job WHERE name = 'tag-product' AND data->'payload'->>'productId' = ANY($1)", [[...untagged, oldVersion, upToDate]]);
    await pool.end();
    await systemPrisma.user.deleteMany({ where: { companyId: { in: companies } } });
    for (const companyId of companies) await withTenantIsolation(companyId, async () => {
      await prisma.product.deleteMany();
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  }
}, 120_000);
