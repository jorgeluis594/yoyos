import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { tagProduct, type TagProductDependencies } from "@core/src/features/products/application/tag-product";
import { createFakeProductTagger } from "@core/src/features/products/infrastructure/product-tagging/fake-product-tagger";
import { listProductsToTag, readTaggingSource, saveTagging } from "@core/src/features/products/infrastructure/product-tagging/tagging-repository";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import { tagSourceHash } from "@core/src/features/products/domain/tagging-levels";

// Real database and taxonomy, fake tagger: «Vestidos» (aa-1-4), color Rojo (v13), sleeve «Sin mangas» (v174), length «Largo té» (v250131).
const taxonomy = loadTaxonomy();
const dresses = "aa-1-4";
const red = "v13";
const blue = "v2";
const signal = new AbortController().signal;
const dressValues = (color: string) => [{ attributeId: "a1", valueIds: [color] }, { attributeId: "a15", valueIds: ["v174"] }, { attributeId: "a1190", valueIds: ["v250131"] }];

const companyA = randomUUID();
const companyB = randomUUID();
const inCompany = <T>(company: string, work: () => Promise<T>) => withTenantIsolation(company, work);
const deps = (tagger: ReturnType<typeof createFakeProductTagger>): TagProductDependencies => ({
  taxonomy, maxOptions: 250, maxAttributeValues: 254, photosPerProduct: 3, readTaggingSource, saveTagging, ...tagger,
  readImage: async () => ok({ bytes: new Uint8Array([1]), contentType: "image/jpeg" }),
});
const tagsOf = async (productId: string) => (await prisma.productTag.findMany({ where: { productId }, select: { taxonomyId: true, kind: true } })).sort((a, b) => a.taxonomyId < b.taxonomyId ? -1 : 1);
async function seedWithPhotos(name: string, photoCount: number) {
  const photos: string[] = [];
  for (let index = 0; index < photoCount; index++) {
    const id = randomUUID();
    await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
    photos.push(id);
  }
  return { ...await seedProduct({ name, photoIds: photos }), photos };
}

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyA, companyB]) await inCompany(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
});
afterAll(async () => {
  for (const id of [companyA, companyB]) await inCompany(id, async () => {
    await deleteSeededProducts();
    await prisma.image.deleteMany();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id } });
  });
});

test("tags a dress with its ancestors and values, replaces them on a new source and keeps one tagging row", async () => {
  await inCompany(companyA, async () => {
    const { productId, photos } = await seedWithPhotos("Modelo 015", 1);
    const tagger = createFakeProductTagger({ target: ["aa", "aa-1", dresses], values: dressValues(red) });
    expect(await tagProduct({ productId: productId as ProductId }, deps(tagger), signal)).toMatchObject({ success: true, data: { kind: "tagged" } });
    expect(await tagsOf(productId)).toEqual([
      { taxonomyId: "aa-1", kind: "category" }, { taxonomyId: dresses, kind: "category" }, { taxonomyId: red, kind: "value" },
      { taxonomyId: "v174", kind: "value" }, { taxonomyId: "v250131", kind: "value" },
    ].sort((a, b) => a.taxonomyId < b.taxonomyId ? -1 : 1));
    expect(await prisma.productTagging.findUniqueOrThrow({ where: { companyId_productId: { companyId: companyA, productId } } }))
      .toMatchObject({ outcome: "tagged", categoryId: dresses, taxonomyVersion: taxonomy.version, sourceHash: tagSourceHash("Modelo 015", photos as ImageId[]) });

    // The same source with the current taxonomy is skipped.
    expect(await tagProduct({ productId: productId as ProductId }, deps(tagger), signal)).toMatchObject({ success: true, data: { kind: "unchanged" } });

    // Blue photos: a new photo list is a new source hash, so the tags are replaced.
    const newPhoto = randomUUID();
    await prisma.image.create({ data: { id: newPhoto, storageKey: `images/${newPhoto}` } });
    await prisma.productPhoto.deleteMany({ where: { productId } });
    await prisma.productPhoto.create({ data: { productId, imageId: newPhoto, position: 0 } });
    tagger.script({ target: ["aa", "aa-1", dresses], values: dressValues(blue) });
    expect(await tagProduct({ productId: productId as ProductId }, deps(tagger), signal)).toMatchObject({ success: true, data: { kind: "tagged" } });
    expect((await tagsOf(productId)).map(({ taxonomyId }) => taxonomyId)).toContain(blue);
    expect((await tagsOf(productId)).map(({ taxonomyId }) => taxonomyId)).not.toContain(red);
    expect(await prisma.productTagging.count({ where: { productId } })).toBe(1);
  });
});

test("an other tagging stores no tags and replaces the previous ones", async () => {
  await inCompany(companyA, async () => {
    const { productId } = await seedWithPhotos("Cosa rara", 0);
    await tagProduct({ productId: productId as ProductId }, deps(createFakeProductTagger({ target: ["aa", "aa-1", dresses], values: dressValues(red) })), signal);
    expect((await tagsOf(productId)).length).toBeGreaterThan(0);
    await prisma.product.update({ where: { companyId_id: { companyId: companyA, id: productId } }, data: { name: "Cosa más rara" } });
    expect(await tagProduct({ productId: productId as ProductId }, deps(createFakeProductTagger({ target: [] })), signal)).toMatchObject({ success: true, data: { kind: "other" } });
    expect(await tagsOf(productId)).toEqual([]);
    expect(await prisma.productTagging.findUniqueOrThrow({ where: { companyId_productId: { companyId: companyA, productId } } })).toMatchObject({ outcome: "other", categoryId: null });
  });
});

test("a job whose product changed while it was tagged writes nothing and the later job's tags remain", async () => {
  await inCompany(companyA, async () => {
    const { productId } = await seedWithPhotos("Modelo 015 azul", 1);
    const rename = (name: string) => prisma.product.update({ where: { companyId_id: { companyId: companyA, id: productId } }, data: { name } });
    const slow = createFakeProductTagger({ target: ["aa", "aa-1", dresses], values: dressValues(red), beforeAnswer: async () => { await rename("Modelo 015 rojo"); } });
    expect(await tagProduct({ productId: productId as ProductId }, deps(slow), signal)).toMatchObject({ success: true, data: { kind: "superseded" } });
    expect(await prisma.productTagging.count({ where: { productId } })).toBe(0);
    expect(await tagsOf(productId)).toEqual([]);
    const latest = createFakeProductTagger({ target: ["aa", "aa-1", dresses], values: dressValues(blue) });
    expect(await tagProduct({ productId: productId as ProductId }, deps(latest), signal)).toMatchObject({ success: true, data: { kind: "tagged" } });
    expect((await tagsOf(productId)).map(({ taxonomyId }) => taxonomyId)).toContain(blue);
  });
});

test("a tagger that answers an id outside the options twice fails permanently and leaves no tags", async () => {
  await inCompany(companyA, async () => {
    const { productId } = await seedWithPhotos("Producto confuso", 1);
    const tagger = createFakeProductTagger({ invalid: true });
    expect(await tagProduct({ productId: productId as ProductId }, deps(tagger), signal)).toMatchObject({ success: false, error: { code: "INVALID_TAGGER_RESPONSE" } });
    expect(tagger.asked.levels).toBe(2);
    expect(await prisma.productTagging.count({ where: { productId } })).toBe(0);
  });
});

test("reports a deleted product as gone without writing", async () => {
  await inCompany(companyA, async () => {
    expect(await saveTagging(randomUUID() as ProductId, { kind: "other", sourceHash: "x", taxonomyVersion: taxonomy.version })).toEqual({ success: true, data: "product_gone" });
    expect(await readTaggingSource(randomUUID() as ProductId)).toEqual({ success: true, data: null });
  });
});

test("product tags and taggings are isolated by company under forced row level security", async () => {
  const inA = await inCompany(companyA, async () => {
    const { productId } = await seedWithPhotos("Solo de A", 1);
    await tagProduct({ productId: productId as ProductId }, deps(createFakeProductTagger({ target: ["aa", "aa-1", dresses], values: dressValues(red) })), signal);
    return productId;
  });
  await inCompany(companyB, async () => {
    expect(await prisma.productTagging.count({ where: { productId: inA } })).toBe(0);
    expect(await prisma.productTag.count({ where: { productId: inA } })).toBe(0);
    expect(await readTaggingSource(inA as ProductId)).toEqual({ success: true, data: null });
    // Company B cannot tag a product of A either: A's row is invisible to it.
    expect(await saveTagging(inA as ProductId, { kind: "other", sourceHash: "x", taxonomyVersion: taxonomy.version })).toEqual({ success: true, data: "product_gone" });
  });
  expect(await inCompany(companyA, async () => await prisma.productTagging.count({ where: { productId: inA } }))).toBe(1);
});

test("lists the untagged, stale and other-version products of the company and not the up-to-date ones", async () => {
  await inCompany(companyB, async () => {
    const fresh = await seedWithPhotos("Al día", 1);
    const untagged = await seedWithPhotos("Sin etiquetar", 1);
    const stale = await seedWithPhotos("Cambió de nombre", 0);
    const oldVersion = await seedWithPhotos("Versión vieja", 1);
    const hidden = await seedProduct({ name: "Oculto sin etiquetar", hidden: true });
    for (const [product, name, version] of [[fresh, "Al día", taxonomy.version], [stale, "Nombre viejo", taxonomy.version], [oldVersion, "Versión vieja", "2025-01"]] as const) {
      await prisma.productTagging.create({ data: { productId: product.productId, taxonomyVersion: version, outcome: "other", categoryId: null,
        sourceHash: tagSourceHash(name, product.photos as ImageId[]), taggedAt: new Date() } });
    }
    const listed = await listProductsToTag(taxonomy.version);
    expect(listed.success && [...listed.data].sort()).toEqual([untagged.productId, stale.productId, oldVersion.productId, hidden.productId].sort());
  });
});
