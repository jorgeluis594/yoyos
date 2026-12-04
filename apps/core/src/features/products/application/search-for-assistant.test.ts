import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { searchForAssistant, type ProductSearchPage, type SearchForAssistantDependencies } from "@core/src/features/products/application/search-for-assistant";
import { stored } from "@core/src/features/products/application/category-fakes";

const emptyPage: ProductSearchPage = { items: [], page: 1, total: 0, storeHasProducts: true };
const vocabulary = [{ optionName: "Color", valueName: "Azul", productRank: 1, position: 0 }];

const categories = [stored("c0000000-0000-4000-8000-000000000003", "Polos", "polos"), stored("c0000000-0000-4000-8000-000000000001", "Casacas", "casacas"), stored("c0000000-0000-4000-8000-000000000002", "Gorras", "gorras")];

function dependencies(overrides: Partial<SearchForAssistantDependencies> = {}) {
  const deps = {
    snapshot: (read) => read(),
    readVocabulary: vi.fn(async () => ok(vocabulary)),
    searchPage: vi.fn(async () => ok(emptyPage)),
    readCategories: vi.fn(async () => ok(categories)),
    ...overrides,
  } as SearchForAssistantDependencies & { readVocabulary: ReturnType<typeof vi.fn>; searchPage: ReturnType<typeof vi.fn>; readCategories: ReturnType<typeof vi.fn> };
  return deps;
}

test("does not read the vocabulary when no value is sent", async () => {
  const deps = dependencies();
  const result = await searchForAssistant({ text: "polo", sort: "recent", page: 1 }, deps);
  expect(result.success).toBe(true);
  expect(deps.readVocabulary).not.toHaveBeenCalled();
  expect(deps.searchPage).toHaveBeenCalledOnce();
});

test("answers the value rejection without searching the page", async () => {
  const deps = dependencies();
  const result = await searchForAssistant({ values: ["Celeste"], sort: "recent", page: 1 }, deps);
  expect(result).toMatchObject({ success: false, error: { code: "VALUE_REJECTED", rejection: { kind: "unknown_value", written: "Celeste" } } });
  expect(deps.searchPage).not.toHaveBeenCalled();
});

test("passes the low-stock threshold and a cap of 10 matching variants to the page query", async () => {
  const deps = dependencies();
  await searchForAssistant({ values: ["azul"], priceFromCents: 4000, stock: "low", sort: "name", page: 3 }, deps);
  expect(deps.searchPage).toHaveBeenCalledWith({
    valueSets: [[{ optionName: "Color", valueName: "Azul" }]], priceFrom: 4000, stock: "low",
    sort: "name", offset: 40, limit: 20, lowStockThreshold: 3, matchingVariantCap: 10,
  });
});

test("returns a persistence failure, never an empty page", async () => {
  const failure = { code: "PERSISTENCE_UNAVAILABLE", message: "down" } as const;
  const vocabularyDown = await searchForAssistant({ values: ["azul"], sort: "recent", page: 1 }, dependencies({ readVocabulary: async () => err(failure) }));
  const pageDown = await searchForAssistant({ sort: "recent", page: 1 }, dependencies({ searchPage: async () => err({ code: "STATEMENT_TIMEOUT", message: "slow" }) }));
  expect(vocabularyDown).toEqual({ success: false, error: failure });
  expect(pageDown).toMatchObject({ success: false, error: { code: "STATEMENT_TIMEOUT" } });
});

test("refuses a reversed price range before reading", async () => {
  const deps = dependencies();
  expect(await searchForAssistant({ priceFromCents: 500, priceToCents: 100, sort: "recent", page: 1 }, deps)).toMatchObject({ success: false, error: { code: "PRICE_RANGE_REVERSED" } });
  expect(deps.searchPage).not.toHaveBeenCalled();
});

test("answers an empty page, not the no-options text, when values are sent to a store without products", async () => {
  const deps = dependencies({ readVocabulary: vi.fn(async () => ok([])), searchPage: vi.fn(async () => ok({ ...emptyPage, storeHasProducts: false })) });
  const result = await searchForAssistant({ values: ["Azul"], priceFromCents: 4000, sort: "recent", page: 1 }, deps);
  expect(result).toEqual({ success: true, data: { ...emptyPage, storeHasProducts: false } });
  expect(deps.searchPage).toHaveBeenCalledOnce();
  expect(deps.searchPage).toHaveBeenCalledWith(expect.objectContaining({ valueSets: [], offset: 0, limit: 1 }));
});

test("keeps the no-options rejection for a store that has products without options", async () => {
  const deps = dependencies({ readVocabulary: vi.fn(async () => ok([])), searchPage: vi.fn(async () => ok({ ...emptyPage, storeHasProducts: true })) });
  const result = await searchForAssistant({ values: ["Azul"], sort: "recent", page: 1 }, deps);
  expect(result).toMatchObject({ success: false, error: { code: "VALUE_REJECTED", rejection: { kind: "no_options" } } });
});

test("returns the failure of the probe for an empty vocabulary", async () => {
  const deps = dependencies({ readVocabulary: async () => ok([]), searchPage: async () => err({ code: "STATEMENT_TIMEOUT", message: "slow" }) });
  expect(await searchForAssistant({ values: ["Azul"], sort: "recent", page: 1 }, deps)).toMatchObject({ success: false, error: { code: "STATEMENT_TIMEOUT" } });
});

test("filters by the id of the category whose normalized name matches «  POLOS »", async () => {
  const deps = dependencies();
  const result = await searchForAssistant({ category: "  POLOS ", stock: "in_stock", sort: "recent", page: 1 }, deps);
  expect(result.success).toBe(true);
  expect(deps.searchPage).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "c0000000-0000-4000-8000-000000000003", stock: "in_stock" }));
  expect(deps.readVocabulary).not.toHaveBeenCalled();
});

test("matches a category ignoring accents: «piñas» is «Pinas»", async () => {
  const deps = dependencies({ readCategories: vi.fn(async () => ok([stored("c0000000-0000-4000-8000-000000000009", "Piñas", "pinas")])) });
  await searchForAssistant({ category: "PIÑAS", sort: "recent", page: 1 }, deps);
  expect(deps.searchPage).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "c0000000-0000-4000-8000-000000000009" }));
});

test("an unknown category answers the store's categories A–Z and does not read the vocabulary or the page", async () => {
  const deps = dependencies();
  const result = await searchForAssistant({ category: "poleras", values: ["Azul"], sort: "recent", page: 1 }, deps);
  expect(result).toEqual(ok({ kind: "unknown_category", categories: ["Casacas", "Gorras", "Polos"] }));
  expect(deps.readVocabulary).not.toHaveBeenCalled();
  expect(deps.searchPage).not.toHaveBeenCalled();
});

test("an unknown category in a store without categories answers an empty list", async () => {
  const deps = dependencies({ readCategories: vi.fn(async () => ok([])) });
  expect(await searchForAssistant({ category: "polos", sort: "recent", page: 1 }, deps)).toEqual(ok({ kind: "unknown_category", categories: [] }));
});

test("does not read the categories without a category input", async () => {
  const deps = dependencies();
  await searchForAssistant({ text: "polo", sort: "recent", page: 1 }, deps);
  expect(deps.readCategories).not.toHaveBeenCalled();
});

test("returns the failure of the category read, never an empty page", async () => {
  const failure = { code: "PERSISTENCE_UNAVAILABLE", message: "down" } as const;
  const deps = dependencies({ readCategories: async () => err(failure) });
  expect(await searchForAssistant({ category: "polos", sort: "recent", page: 1 }, deps)).toEqual(err(failure));
  expect(deps.searchPage).not.toHaveBeenCalled();
});
