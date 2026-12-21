import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { findTagVocabulary, type FindTagVocabularyDependencies } from "@core/src/features/products/application/find-tag-vocabulary";
import { smallTaxonomy, taxonomyIds } from "@core/src/features/products/infrastructure/product-tagging/taxonomy-fixtures";

const access = { companyId: "00000000-0000-4000-8000-000000000001" as CompanyId };
const vocabularyOf = (rows: readonly { id: string; products: number }[], timedOut = false): FindTagVocabularyDependencies =>
  ({ taxonomy: smallTaxonomy, limit: 300, readOfferedTagCounts: async () => ok({ rows, timedOut }) });

describe("findTagVocabulary", () => {
  test("the store vocabulary of a company with no tagged product is empty", async () => {
    expect(await findTagVocabulary(access, vocabularyOf([]))).toEqual(ok({ entries: [], timedOut: false }));
  });

  test("labels a category with its path and a value with its attribute, in the order read", async () => {
    const result = await findTagVocabulary(access, vocabularyOf([{ id: taxonomyIds.dresses, products: 3 }, { id: taxonomyIds.red, products: 2 }]));
    expect(result).toEqual(ok({ timedOut: false, entries: [
      { id: taxonomyIds.dresses, kind: "category", label: "Prendas de vestir › Vestidos", attribute: null },
      { id: taxonomyIds.red, kind: "value", label: "Rojo", attribute: "Color" },
    ] }));
  });

  test("drops ids the loaded taxonomy does not know and an attribute id, which is not a tag", async () => {
    const result = await findTagVocabulary(access, vocabularyOf([{ id: "zz-9", products: 5 }, { id: taxonomyIds.color, products: 4 }, { id: taxonomyIds.blue, products: 1 }]));
    expect(result.success && result.data.entries.map(({ id }) => id)).toEqual([taxonomyIds.blue]);
  });

  test("passes the cap to the read and reports a timeout as an empty vocabulary", async () => {
    const limits: number[] = [];
    const result = await findTagVocabulary(access, { ...vocabularyOf([], true), limit: 7, readOfferedTagCounts: async (limit) => { limits.push(limit); return ok({ rows: [], timedOut: true }); } });
    expect(limits).toEqual([7]);
    expect(result).toEqual(ok({ entries: [], timedOut: true }));
  });

  test("warns when the read timed out, since the vocabulary is then empty", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    await findTagVocabulary(access, vocabularyOf([], true));
    await findTagVocabulary(access, vocabularyOf([]));
    expect(warn.mock.calls.map(([fields]) => fields)).toEqual([expect.objectContaining({ event: "product_tag_vocabulary_read", timedOut: true, entries: 0 })]);
    warn.mockRestore();
  });

  test("passes a read failure through", async () => {
    const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    expect(await findTagVocabulary(access, { ...vocabularyOf([]), readOfferedTagCounts: async () => failure })).toEqual(failure);
  });
});
