import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { holdEveryConnection, insertProductNames } from "@core/src/features/products/infrastructure/message-candidates-fixtures";
import { category, seedProductTags, value } from "@core/src/features/products/infrastructure/product-tags-fixtures";
import { searchMentionsByCoverage, type MentionSearchLimits } from "@core/src/features/products/infrastructure/text-candidates";
import { readOfferedTagCounts } from "@core/src/features/products/infrastructure/tag-vocabulary";
import { readProductRowsForReading } from "@core/src/features/products/infrastructure/reading-products";
import { findProductsForReading } from "@core/src/features/products/application/find-products-for-reading";
import { findTagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import type { MentionQuery } from "@core/src/features/products/application/find-mention-candidates";
import { defaultMentionPairBudget, defaultTextMatchLimits } from "@core/src/features/products/domain/message-words";
import { tagLabel, type TaxonomyId } from "@core/src/features/products/domain/product-tags";
import type { ProductId } from "@core/src/features/products/domain/product";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";

const sweaters = "aa-1-1-1-2"; // a real category id: «Leggings» in the committed taxonomy; the search never reads labels
const tshirts = "aa-1-1-2-2";
const tankTops = "aa-1-1-2-3";
const red = "v13";
const taxonomy = loadTaxonomy();

const limits: MentionSearchLimits = { ...defaultTextMatchLimits, candidates: 5, pairBudget: defaultMentionPairBudget, timeoutMs: 1_000, tagWeight: 0.5 };
const search = (company: string, mentions: readonly MentionQuery[], overrides: Partial<MentionSearchLimits> = {}) => withTenantIsolation(company, async () => {
  const result = await searchMentionsByCoverage(mentions, { ...limits, ...overrides });
  if (!result.success) throw new Error(result.error.message);
  return result.data;
});
const mention = (words: string, ...tagIds: string[]): MentionQuery => ({ words, tagIds: tagIds as TaxonomyId[] });
async function freshCompany() {
  const id = randomUUID();
  await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
  return id;
}
async function dropCompany(id: string) {
  await withTenantIsolation(id, async () => {
    await deleteSeededProducts();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id } });
  });
}
/** Inserts the named products and tags each one; returns their ids in order. */
async function tagged(company: string, products: readonly Readonly<{ name: string; tags: readonly { id: string; kind: "category" | "value" }[]; hidden?: boolean }>[]) {
  return withTenantIsolation(company, async () => {
    const ids: string[] = [];
    for (const { name, tags, hidden } of products) {
      const [id] = await insertProductNames([name], () => hidden === true);
      if (tags.length) await seedProductTags(id!, tags);
      ids.push(id!);
    }
    return ids;
  });
}

const companyA = randomUUID();
const companyB = randomUUID();
beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
});
afterAll(async () => {
  for (const id of [companyA, companyB]) await dropCompany(id);
});

test("product tags are isolated by company under forced row level security", async () => {
  const [inA] = await tagged(companyA, [{ name: "Suéter de lana", tags: [category(sweaters)] }]);
  const [inB] = await tagged(companyB, [{ name: "Polo de algodón", tags: [category(tshirts)] }]);
  expect(await withTenantIsolation(companyA, async () => await prisma.productTag.findMany())).toEqual([expect.objectContaining({ productId: inA, taxonomyId: sweaters })]);
  expect(await withTenantIsolation(companyB, async () => await prisma.productTagging.findMany())).toEqual([expect.objectContaining({ productId: inB })]);
  // Company B cannot tag company A's product, even by naming it.
  await expect(withTenantIsolation(companyB, async () => await prisma.productTagging.create({ data: { productId: inA!, taxonomyVersion: "t", outcome: "other", sourceHash: "h", taggedAt: new Date() } }))).rejects.toThrow();
  const admin = new Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await admin.connect();
  const forced = await admin.query("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('ProductTagging','ProductTag') ORDER BY relname");
  await admin.end();
  expect(forced.rows).toEqual([{ relname: "ProductTag", relrowsecurity: true, relforcerowsecurity: true }, { relname: "ProductTagging", relrowsecurity: true, relforcerowsecurity: true }]);
  await withTenantIsolation(companyA, async () => { await deleteSeededProducts(); });
  await withTenantIsolation(companyB, async () => { await deleteSeededProducts(); });
});

test("a tagging with a category must be tagged and an other tagging must have none", async () => {
  const [id] = await tagged(companyA, [{ name: "Gorra", tags: [] }]);
  const write = (outcome: "tagged" | "other", categoryId: string | null) => withTenantIsolation(companyA, async () => await prisma.productTagging.create({ data: { productId: id!, taxonomyVersion: "t", outcome, categoryId, sourceHash: "h", taggedAt: new Date() } }));
  await expect(write("other", sweaters)).rejects.toThrow();
  await expect(write("tagged", null)).rejects.toThrow();
  await write("other", null);
  await withTenantIsolation(companyA, async () => { await deleteSeededProducts(); });
});

test("deleting a product deletes its tagging and tags", async () => {
  const [id] = await tagged(companyA, [{ name: "Vestido largo", tags: [category(sweaters), value(red)] }]);
  expect(await withTenantIsolation(companyA, async () => await prisma.productTag.count())).toBe(2);
  await withTenantIsolation(companyA, async () => { await deleteSeededProducts(); });
  expect(await withTenantIsolation(companyA, async () => await prisma.productTagging.count({ where: { productId: id } }))).toBe(0);
  expect(await withTenantIsolation(companyA, async () => await prisma.productTag.count({ where: { productId: id } }))).toBe(0);
});

test("a mention search finds a product that shares a tag and no word with the mention", async () => {
  const company = await freshCompany();
  const [sweater] = await tagged(company, [{ name: "Suéter tejido", tags: [category(sweaters)] }, { name: "Gorra negra", tags: [category(tshirts)] }]);
  const withTag = await search(company, [mention("chompa", sweaters)]);
  expect(withTag.mentions[0]!.productIds).toEqual([sweater]);
  expect(withTag.mentions[0]!.reasons).toEqual([{ productId: sweater, nameScore: null, tagIds: [sweaters] }]);
  expect(withTag.mentions[0]).toMatchObject({ matchCount: 0, tagMatchCount: 1 });
  const without = await search(company, [mention("chompa")]);
  expect(without.mentions[0]!.productIds).toEqual([]);
  await dropCompany(company);
});

test("a mention search with tags and no word searches the tags alone", async () => {
  const company = await freshCompany();
  const [sweater] = await tagged(company, [{ name: "Suéter tejido", tags: [category(sweaters)] }]);
  const found = await search(company, [mention("", sweaters), mention("")]);
  expect(found.mentions[0]!.productIds).toEqual([sweater]);
  expect(found.mentions[1]!.productIds).toEqual([]);
  await dropCompany(company);
});

test("a mention search still returns a name match whose tags do not match", async () => {
  const company = await freshCompany();
  const [polo] = await tagged(company, [{ name: "Polo básico", tags: [category(tankTops)] }]);
  const found = await search(company, [mention("polo básico", tshirts)]);
  expect(found.mentions[0]!.productIds).toEqual([polo]);
  expect(found.mentions[0]!.reasons[0]).toMatchObject({ productId: polo, tagIds: [] });
  expect(found.mentions[0]!.reasons[0]!.nameScore).toBeGreaterThan(0);
  expect(found.mentions[0]!.tagMatchCount).toBe(0);
  await dropCompany(company);
});

test("a mention search ranks a product with name and tag matches above one with only the name", async () => {
  const company = await freshCompany();
  const [onlyName, both] = await tagged(company, [{ name: "Polo básico", tags: [category(tankTops)] }, { name: "Polo básico clásico", tags: [category(tshirts)] }]);
  const found = await search(company, [mention("polo básico", tshirts)]);
  expect(found.mentions[0]!.productIds).toEqual([both, onlyName]);
  expect(found.mentions[0]!.reasons.map(({ productId, tagIds }) => [productId, tagIds])).toEqual([[both, [tshirts]], [onlyName, []]]);
  await dropCompany(company);
});

test("a mention search returns the name score and the matched tags of each candidate, with a null name score for tag-only candidates", async () => {
  const company = await freshCompany();
  const [named, tagOnly] = await tagged(company, [{ name: "Vestido rojo", tags: [category(sweaters), value(red)] }, { name: "Modelo 015", tags: [category(sweaters), value(red)] }]);
  const found = await search(company, [mention("vestido", red, sweaters)]);
  const reasons = found.mentions[0]!.reasons;
  expect(reasons.map(({ productId }) => productId)).toEqual(found.mentions[0]!.productIds);
  expect(reasons.find(({ productId }) => productId === named)).toMatchObject({ tagIds: [red, sweaters].sort() });
  expect(reasons.find(({ productId }) => productId === named)!.nameScore).toBeGreaterThan(0);
  expect(reasons.find(({ productId }) => productId === tagOnly)).toEqual({ productId: tagOnly, nameScore: null, tagIds: [red, sweaters].sort() });
  await dropCompany(company);
});

test("hidden products and products without active variants never enter through tags", async () => {
  const company = await freshCompany();
  const [visible, hidden] = await tagged(company, [{ name: "Suéter visible", tags: [category(sweaters)] }, { name: "Suéter oculto", tags: [category(sweaters)], hidden: true }]);
  await withTenantIsolation(company, async () => {
    const id = randomUUID();
    await seedProduct({ id, name: "Suéter agotado", variants: [{ status: "inactive" }] });
    await seedProductTags(id, [category(sweaters)]);
  });
  const found = await search(company, [mention("", sweaters)]);
  expect(found.mentions[0]!.productIds).toEqual([visible]);
  expect(found.mentions[0]!.unavailableProductIds).toEqual([]);
  expect(found.mentions[0]!.productIds).not.toContain(hidden);
  await dropCompany(company);
});

test("another company's tagged product never appears in a mention search or the vocabulary", async () => {
  const company = await freshCompany();
  await tagged(companyA, [{ name: "Suéter de A", tags: [category(sweaters)] }]);
  await tagged(company, [{ name: "Gorra de la otra tienda", tags: [category(tshirts)] }]);
  expect((await search(company, [mention("", sweaters)])).mentions[0]!.productIds).toEqual([]);
  const counts = await withTenantIsolation(company, () => readOfferedTagCounts(300, 1_000));
  expect(counts).toEqual(ok({ rows: [{ id: tshirts, products: 1 }], timedOut: false }));
  await withTenantIsolation(companyA, async () => { await deleteSeededProducts(); });
  await dropCompany(company);
});

test("the mention search with tags stays within its time budget on 10,000 products", async () => {
  const company = await freshCompany();
  await withTenantIsolation(company, async () => {
    const ids = await insertProductNames(Array.from({ length: 10_000 }, (_, index) => `Producto ${index} modelo ${index % 97}`));
    // Seeded in chunks, each its own transaction, so a slow runner never hits Prisma's 5 s interactive timeout (the measured search budget is untouched).
    for (let from = 0; from < ids.length; from += 2_000) {
      const chunk = ids.slice(from, from + 2_000);
      await prisma.productTagging.createMany({ data: chunk.map((productId) => ({ productId, taxonomyVersion: "t", outcome: "tagged" as const, categoryId: sweaters, sourceHash: "h", taggedAt: new Date() })) });
      await prisma.productTag.createMany({ data: chunk.flatMap((productId, offset) => [{ productId, taxonomyId: sweaters, kind: "category" as const },
        { productId, taxonomyId: (from + offset) % 10 === 0 ? red : `v${1_000 + ((from + offset) % 50)}`, kind: "value" as const }]) });
    }
  });
  // Freshly bulk-loaded tables have no statistics (a production store has them from autovacuum), so the plan is measured after ANALYZE as the table owner.
  const admin = new Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await admin.connect();
  try { await admin.query('ANALYZE "Product", "ProductVariant", "ProductTag", "ProductTagging"'); } finally { await admin.end(); }
  const started = performance.now();
  const found = await search(company, [mention("chompa roja", sweaters, red), mention("polo", red)], { timeoutMs: 1_000 });
  const elapsedMs = performance.now() - started;
  expect(found.timedOut).toBe(false);
  expect(found.mentions[0]!.productIds).toHaveLength(5);
  expect(elapsedMs).toBeLessThan(1_000);
  await dropCompany(company);
}, 120_000);

test("the vocabulary lists only tags of offered products of the company, capped by product count", async () => {
  const company = await freshCompany();
  await tagged(company, [
    { name: "Leggings rojos", tags: [category("aa-1-1-1-2"), value(red)] },
    { name: "Leggings negros", tags: [category("aa-1-1-1-2")] },
    { name: "Polo oculto", tags: [category(tshirts)], hidden: true },
  ]);
  await withTenantIsolation(company, async () => {
    const id = randomUUID();
    await seedProduct({ id, name: "Polo agotado", variants: [{ status: "inactive" }] });
    await seedProductTags(id, [category(tankTops)]);
  });
  const read = (limit: number) => withTenantIsolation(company, () => findTagVocabulary({ companyId: company as CompanyId }, { taxonomy, limit, readOfferedTagCounts: (cap) => readOfferedTagCounts(cap, 1_000) }));
  const all = await read(300);
  expect(all.success && all.data.entries.map(({ id, label, kind }) => [id, label, kind])).toEqual([
    ["aa-1-1-1-2", tagLabel(taxonomy, "aa-1-1-1-2" as TaxonomyId), "category"],
    [red, "Rojo", "value"],
  ]);
  expect(all.success && all.data.entries[0]!.label).toBe("Prendas de vestir › Ropa deportiva › Pantalones deportivos › Leggings");
  const capped = await read(1);
  expect(capped.success && capped.data.entries.map(({ id }) => id)).toEqual(["aa-1-1-1-2"]);
  await dropCompany(company);
});

test("the vocabulary of a company with no tagged product is empty", async () => {
  const company = await freshCompany();
  await withTenantIsolation(company, () => insertProductNames(["Polo rojo"]));
  expect(await withTenantIsolation(company, () => readOfferedTagCounts(300, 1_000))).toEqual(ok({ rows: [], timedOut: false }));
  await dropCompany(company);
});

test("a vocabulary read that cannot get a connection within its budget returns an empty timed-out result", async () => {
  const company = await freshCompany();
  const held = await holdEveryConnection(company);
  const started = performance.now();
  const result = await withTenantIsolation(company, () => readOfferedTagCounts(300, 200));
  const waitedMs = performance.now() - started;
  held.release();
  await held.done;
  expect(result).toEqual(ok({ rows: [], timedOut: true }));
  expect(waitedMs).toBeLessThan(1_500);
  await dropCompany(company);
}, 30_000);

test("products for reading carry their tag labels and hidden products carry none", async () => {
  const company = await freshCompany();
  const [shown, hidden, untagged] = await tagged(company, [
    { name: "Leggings rojos", tags: [category("aa-1-1-1-2"), value(red)] },
    { name: "Leggings ocultos", tags: [category("aa-1-1-1-2")], hidden: true },
    { name: "Gorra", tags: [] },
  ]);
  const read = await withTenantIsolation(company, () => findProductsForReading([shown, hidden, untagged] as ProductId[], { readRows: readProductRowsForReading, labelOf: (id) => tagLabel(taxonomy, id) }));
  expect(read.success && read.data.map(({ productId, tags }) => [productId, tags])).toEqual([
    [shown, ["Color: Rojo", "Prendas de vestir › Ropa deportiva › Pantalones deportivos › Leggings"]],
    [hidden, []],
    [untagged, []],
  ]);
  await dropCompany(company);
});
