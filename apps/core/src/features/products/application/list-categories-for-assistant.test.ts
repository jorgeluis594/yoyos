import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { listCategoriesForAssistant } from "@core/src/features/products/application/list-categories-for-assistant";

test("lists every category A–Z, ignoring case and accents, with both counts", async () => {
  const readCategories = vi.fn(async () => ok([
    { name: "polos", productCount: 14, catalogCount: 12 }, { name: "Órdenes", productCount: 1, catalogCount: 0 }, { name: "Casacas", productCount: 0, catalogCount: 0 },
  ]));
  const result = await listCategoriesForAssistant({ currency: "PEN" }, { readCategories });
  expect(readCategories).toHaveBeenCalledWith("PEN");
  expect(result).toEqual(ok([
    { name: "Casacas", productCount: 0, catalogCount: 0 }, { name: "Órdenes", productCount: 1, catalogCount: 0 }, { name: "polos", productCount: 14, catalogCount: 12 },
  ]));
});

test("answers an empty list for a store without categories", async () => {
  expect(await listCategoriesForAssistant({ currency: "PEN" }, { readCategories: async () => ok([]) })).toEqual(ok([]));
});

test("passes a read failure through", async () => {
  const failure = { code: "STATEMENT_TIMEOUT", message: "slow" } as const;
  expect(await listCategoriesForAssistant({ currency: "PEN" }, { readCategories: async () => err(failure) })).toEqual(err(failure));
});
