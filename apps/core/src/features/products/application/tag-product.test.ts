import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { tagProduct, type TagProductDependencies, type TaggingSource } from "@core/src/features/products/application/tag-product";
import { tagSourceHash } from "@core/src/features/products/domain/tagging-levels";
import { smallTaxonomy, taxonomyIds as ids } from "@core/src/features/products/infrastructure/product-tagging/taxonomy-fixtures";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ProductTagging } from "@core/src/features/products/domain/product-tags";

const productId = "product-1" as ProductId;
const photo = (id: string) => id as ImageId;
const call = (step: ModelCallSummary["step"]): ModelCallSummary => ({ step, model: "m", usage: { inputTokens: 10, outputTokens: 1 }, costUsd: 0.001, durationMs: 5, attempts: 1 });
const signal = new AbortController().signal;

function setup(overrides: Partial<TagProductDependencies> = {}, source: TaggingSource | null = { name: "Modelo 015", photoIds: [photo("p1"), photo("p2")], stored: null }) {
  const saved: ProductTagging[] = [];
  const asked: string[][] = [];
  const deps: TagProductDependencies = {
    taxonomy: smallTaxonomy, maxOptions: 1, maxAttributeValues: 254, photosPerProduct: 3,
    readTaggingSource: async () => ok(source),
    readImage: async () => ok({ bytes: new Uint8Array([1]), contentType: "image/png" }),
    chooseTaxonomyNode: async (_subject, options) => {
      asked.push(options.map(({ id }) => id));
      const wanted = [ids.dresses, ids.garments, ids.clothing].find((id) => options.some((option) => option.id === id));
      return ok({ choice: wanted ?? "other", call: call("tag_level") });
    },
    chooseAttributeValues: async () => ok({ values: [{ attributeId: ids.color, valueIds: [ids.red] }, { attributeId: ids.length, valueIds: ["v4"] }], call: call("tag_values") }),
    saveTagging: async (_id, tagging) => { saved.push(tagging); return ok("saved" as const); },
    ...overrides,
  };
  return { deps, saved, asked };
}

describe("tagProduct", () => {
  test("tags a product by branch, category and attributes and saves the result", async () => {
    const { deps, saved, asked } = setup();
    const result = await tagProduct({ productId }, deps, signal);
    expect(result).toMatchObject({ success: true, data: { kind: "tagged" } });
    expect(asked).toEqual([[ids.clothing, ids.home], [ids.clothing, ids.garments], [ids.garments, ids.dresses, ids.sweaters]]);
    expect(saved).toEqual([{ kind: "tagged", categoryId: ids.dresses, path: [ids.garments, ids.dresses],
      values: [{ attributeId: ids.color, valueIds: [ids.red] }, { attributeId: ids.length, valueIds: ["v4"] }], sourceHash: tagSourceHash("Modelo 015", [photo("p1"), photo("p2")]), taxonomyVersion: "test-1" }]);
    expect(result.success && result.data.calls.map(({ step }) => step)).toEqual(["tag_level", "tag_level", "tag_level", "tag_values"]);
  });

  test("offers every descendant at once when they fit under the option cap", async () => {
    const { deps, asked } = setup({ maxOptions: 10 });
    await tagProduct({ productId }, deps, signal);
    expect(asked).toEqual([[ids.clothing, ids.home], [ids.clothing, ids.garments, ids.dresses, ids.sweaters]]);
  });

  test("stops at the node itself when it is chosen, without descending or asking about the children", async () => {
    const { deps, saved } = setup({ chooseTaxonomyNode: async (_s, options) => ok({ choice: options.find(({ id }) => id === ids.garments)?.id ?? options[0]!.id, call: call("tag_level") }) });
    const result = await tagProduct({ productId }, deps, signal);
    expect(result).toMatchObject({ success: true, data: { kind: "tagged" } });
    expect(saved[0]).toMatchObject({ categoryId: ids.garments });
  });

  test("skips attributes with too many values and still saves the category without a values call", async () => {
    const asked: string[][] = [];
    const { deps, saved } = setup({ maxAttributeValues: 1, chooseAttributeValues: async (_s, _c, attributes) => { asked.push(attributes.map(({ id }) => id)); return ok({ values: [], call: call("tag_values") }); } });
    expect(await tagProduct({ productId }, deps, signal)).toMatchObject({ success: true, data: { kind: "tagged" } });
    expect(asked).toEqual([]);
    expect(saved[0]).toMatchObject({ categoryId: ids.dresses, values: [] });
    const partial = setup({ maxAttributeValues: 2, chooseAttributeValues: async (_s, _c, attributes) => { asked.push(attributes.map(({ id }) => id)); return ok({ values: [], call: call("tag_values") }); } });
    await tagProduct({ productId }, partial.deps, signal);
    expect(asked).toEqual([[ids.color, ids.length]]);
  });

  test("stores an other tagging without asking for attributes", async () => {
    const { deps, saved } = setup({ chooseTaxonomyNode: async () => ok({ choice: "other", call: call("tag_level") }) });
    const result = await tagProduct({ productId }, deps, signal);
    expect(result).toMatchObject({ success: true, data: { kind: "other" } });
    expect(saved).toEqual([expect.objectContaining({ kind: "other" })]);
    expect(result.success && result.data.calls).toHaveLength(1);
  });

  test("skips a product whose name and photos were already tagged with the current taxonomy", async () => {
    const stored = { sourceHash: tagSourceHash("Modelo 015", [photo("p1")]), taxonomyVersion: "test-1" };
    const { deps, saved } = setup({}, { name: "Modelo 015", photoIds: [photo("p1")], stored });
    expect(await tagProduct({ productId }, deps, signal)).toEqual({ success: true, data: { kind: "unchanged", calls: [] } });
    expect(saved).toEqual([]);
    const other = setup({}, { name: "Modelo 015", photoIds: [photo("p1")], stored: { ...stored, taxonomyVersion: "old" } });
    expect(await tagProduct({ productId }, other.deps, signal)).toMatchObject({ success: true, data: { kind: "tagged" } });
  });

  test("reports superseded when the product changed while it was being tagged", async () => {
    const { deps } = setup({ saveTagging: async () => ok("superseded" as const) });
    expect(await tagProduct({ productId }, deps, signal)).toMatchObject({ success: true, data: { kind: "superseded" } });
  });

  test("reports product_gone when the product does not exist", async () => {
    expect(await tagProduct({ productId }, setup({}, null).deps, signal)).toEqual({ success: true, data: { kind: "product_gone", calls: [] } });
  });

  test("returns a retryable error when the tagger is unavailable", async () => {
    const { deps, saved } = setup({ chooseTaxonomyNode: async () => err({ code: "TAGGER_UNAVAILABLE", call: null, message: "down" }) });
    expect(await tagProduct({ productId }, deps, signal)).toMatchObject({ success: false, error: { code: "TAGGER_UNAVAILABLE" } });
    expect(saved).toEqual([]);
  });

  test("fails permanently when the tagger answers invalidly twice", async () => {
    let asks = 0;
    const { deps, saved } = setup({ chooseTaxonomyNode: async () => { asks++; return ok({ choice: "zz-999", call: call("tag_level") }); } });
    const result = await tagProduct({ productId }, deps, signal);
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_TAGGER_RESPONSE" } });
    expect(asks).toBe(2);
    expect(!result.success && result.error.calls).toHaveLength(2);
    expect(saved).toEqual([]);
  });

  test("recovers when the second answer to a level is valid", async () => {
    let asks = 0;
    const { deps } = setup({ chooseTaxonomyNode: async (_s, options) => ok({ choice: asks++ === 0 ? "zz-999" : options[0]!.id, call: call("tag_level") }) });
    expect(await tagProduct({ productId }, deps, signal)).toMatchObject({ success: true });
  });

  test("tags from the name alone when the product has no photos", async () => {
    const { deps, saved } = setup({}, { name: "Modelo 015", photoIds: [], stored: null });
    const subjects: number[] = [];
    const tagged = { ...deps, chooseTaxonomyNode: async (subject: { photos: readonly unknown[] }, options: readonly { id: string }[]) => { subjects.push(subject.photos.length); return ok({ choice: options[0]!.id, call: call("tag_level") }); } };
    expect(await tagProduct({ productId }, tagged as TagProductDependencies, signal)).toMatchObject({ success: true });
    expect(subjects.every((count) => count === 0)).toBe(true);
    expect(saved).toHaveLength(1);
  });

  test("reads only the first photos, skips a missing one and retries when the storage is down", async () => {
    const read: string[] = [];
    const { deps } = setup({ photosPerProduct: 2, readImage: async (id) => { read.push(id); return id === "p1" ? err({ code: "IMAGE_NOT_FOUND", message: "gone" }) : ok({ bytes: new Uint8Array([1]), contentType: "image/png" }); } },
      { name: "x", photoIds: [photo("p1"), photo("p2"), photo("p3")], stored: null });
    await tagProduct({ productId }, deps, signal);
    expect(read).toEqual(["p1", "p2"]);
    const down = setup({ readImage: async () => err({ code: "IMAGE_STORAGE_UNAVAILABLE", storageCode: "IMAGE_STORAGE_TIMEOUT", message: "slow" }) });
    expect(await tagProduct({ productId }, down.deps, signal)).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
  });
});
