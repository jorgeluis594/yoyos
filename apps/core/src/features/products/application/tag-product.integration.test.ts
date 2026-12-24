import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createPgBossProvider } from "@core/src/shared/events/infrastructure/pg-boss-provider";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { CompanyId } from "@shared/identity";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

// The model provider and the image bytes are faked; the bus, the worker policy, tenant isolation, the composition, the use case and the SQL are real.
const { tagger } = vi.hoisted(() => {
  process.env.OPENAI_API_KEY = "test";
  return { tagger: { current: null as null | { chooseTaxonomyNode: unknown; chooseAttributeValues: unknown } } };
});
vi.mock("@core/src/features/products/infrastructure/product-tagging/openai-product-tagger", () => ({
  OPENAI_MAX_CHOICES: 255,
  createOpenAIProductTagger: () => ({
    chooseTaxonomyNode: (...args: unknown[]) => (tagger.current!.chooseTaxonomyNode as (...a: unknown[]) => unknown)(...args),
    chooseAttributeValues: (...args: unknown[]) => (tagger.current!.chooseAttributeValues as (...a: unknown[]) => unknown)(...args),
  }),
}));
vi.mock("@core/src/shared/images/application/images", async (importOriginal) => ({ ...await importOriginal<object>(),
  readImageBytes: async () => ok({ bytes: new Uint8Array([1]), contentType: "image/jpeg" }) }));

import { createPublishEvent } from "@core/src/composition/event-bus";
import { tagProductOnAppearanceChange } from "@core/src/composition/event-handlers";
import { createFakeProductTagger } from "@core/src/features/products/infrastructure/product-tagging/fake-product-tagger";
import { productSaveDependencies } from "@core/src/features/products/product-editing";
import { saveProduct } from "@core/src/features/products/application/save-product";
import { deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller, testSellerOf } from "@core/tests/support/test-seller";
import { log } from "@core/src/shared/infrastructure/logger";
import { mainStock, productEditing, productRepository } from "@core/tests/support/main-stock";

const dress = ["aa", "aa-1", "aa-1-4"];
const values = (color: string) => [{ attributeId: "a1", valueIds: [color] }, { attributeId: "a15", valueIds: ["v174"] }, { attributeId: "a1190", valueIds: ["v250131"] }];

test("the tag-product handler tags a saved product end to end with the fake tagger and follows its latest save", async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  const connectionString = process.env.DATABASE_URL!;
  const definition = { ...tagProductOnAppearanceChange, id: `tag-product-${randomUUID().slice(0, 8)}`,
    policy: { ...tagProductOnAppearanceChange.policy, retryDelaySeconds: 0, exponentialBackoff: false, retryDelayMaxSeconds: undefined } };
  const producer = createPgBossProvider<AppEvents>({ connectionString, subscriptions: [definition] });
  const worker = createPgBossProvider<AppEvents>({ connectionString, subscriptions: [definition], consume: true });
  const pool = new pg.Pool({ connectionString });
  const companyId = randomUUID();
  const global = globalThis as typeof globalThis & { __yoyosEvents?: unknown };
  const previousBus = global.__yoyosEvents;
  const errors = vi.spyOn(log, "error");
  const fake = createFakeProductTagger({ target: dress, values: values("v13") });
  tagger.current = fake;
  const jobs = async (productId: string) => (await pool.query<{ state: string; retry_count: number }>(
    "SELECT state, retry_count FROM pgboss.job WHERE name = $1 AND data->'payload'->>'productId' = $2 ORDER BY created_on", [definition.id, productId])).rows;
  const tagsOf = (productId: string) => withTenantIsolation(companyId, async () => (await prisma.productTag.findMany({ where: { productId }, select: { taxonomyId: true } })).map(({ taxonomyId }) => taxonomyId));
  // The editor's save, sent exactly as loaded with one field changed.
  const edit = (productId: ProductId, change: Readonly<{ name?: string; photoIds?: ImageId[]; price?: number }>) => withTenantIsolation(companyId, async () => {
    const loaded = await productRepository.get(productId);
    if (!loaded.success || !loaded.data) throw new Error("product not found");
    const product = loaded.data;
    const { warehouseId, scope } = await mainStock();
    const deps = { ...productSaveDependencies(companyId, productId, scope), reload: async () => ok({ product, orderedVariantIds: new Set<VariantId>(), categories: [], photos: [] }) };
    return await saveProduct({ productId, warehouseId, structureVersion: product.structureVersion, name: change.name ?? product.name, description: product.description ?? null, photoIds: change.photoIds ?? [...product.photoIds],
      options: [], variants: product.variants.map((variant) => ({ id: variant.id, sku: variant.sku ?? null, salePrice: change.price ?? variant.salePrice.amount, purchasePrice: variant.purchasePrice?.amount ?? null })),
      newVariants: [], deletedVariantIds: [] }, { companyId: companyId as CompanyId, userId: testSellerOf(companyId) }, deps);
  });
  try {
    await producer.start();
    await worker.start();
    expect((await worker.subscribe(definition)).success).toBe(true);
    global.__yoyosEvents = { provider: producer, publishEvent: createPublishEvent(producer) };
    const [red, blue] = [randomUUID() as ImageId, randomUUID() as ImageId];
    await withTenantIsolation(companyId, async () => {
      await createTestCompanyWithSeller({ data: { id: companyId, name: "Tagging", country: "PE" } });
      for (const id of [red, blue]) await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
    });
    const created = await withTenantIsolation(companyId, () => productEditing.create({ name: "Modelo 015", currency: "PEN", photoIds: [red], options: [], variants: [{ values: [], salePrice: 10 }] }, testSeller()));
    expect(created.success).toBe(true);
    const productId = (created.success ? created.data : "") as ProductId;
    await vi.waitFor(async () => expect(await jobs(productId)).toMatchObject([{ state: "completed" }]), { timeout: 20_000, interval: 100 });
    expect(new Set(await tagsOf(productId))).toEqual(new Set(["aa-1", "aa-1-4", "v13", "v174", "v250131"]));

    // Only the price changes: nothing is published and the tags stay.
    expect((await edit(productId, { price: 25 })).success).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await jobs(productId)).toHaveLength(1);
    expect(new Set(await tagsOf(productId))).toContain("v13");

    // Blue photos: the name and the photo list changed, so the product is tagged again and the old color goes.
    fake.script({ target: dress, values: values("v2") });
    expect((await edit(productId, { photoIds: [blue], name: "Modelo 015 azul" })).success).toBe(true);
    await vi.waitFor(async () => expect((await jobs(productId)).map(({ state }) => state)).toEqual(["completed", "completed"]), { timeout: 20_000, interval: 100 });
    const retagged = new Set(await tagsOf(productId));
    expect(retagged).toContain("v2");
    expect(retagged).not.toContain("v13");
    expect(errors).not.toHaveBeenCalled();

    // A tagger that is invalid twice fails the job permanently with one error log and keeps the tags it had.
    fake.script({ target: dress, invalid: true });
    expect((await edit(productId, { name: "Modelo 015 verde" })).success).toBe(true);
    await vi.waitFor(async () => expect((await jobs(productId)).map(({ state }) => state)).toEqual(["completed", "completed", "failed"]), { timeout: 20_000, interval: 100 });
    expect((await jobs(productId))[2]!.retry_count).toBe(0);
    expect(errors.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "product_tagging_failed")).toHaveLength(1);
    expect(new Set(await tagsOf(productId))).toEqual(retagged);
  } finally {
    errors.mockRestore();
    global.__yoyosEvents = previousBus;
    await worker.stop();
    await producer.stop();
    await pool.query("DELETE FROM pgboss.job WHERE name = $1", [definition.id]);
    await pool.query("DELETE FROM pgboss.queue WHERE name = $1", [definition.id]);
    await pool.end();
    await withTenantIsolation(companyId, async () => {
      await deleteSeededProducts();
      await prisma.image.deleteMany();
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await deleteTestSeller();
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  }
}, 90_000);
