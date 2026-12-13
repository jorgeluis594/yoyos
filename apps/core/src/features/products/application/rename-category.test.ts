import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { renameCategory, type RenameCategoryDependencies } from "@core/src/features/products/application/rename-category";
import { access, stored, transaction, type StoredCategory } from "@core/src/features/products/application/category-fakes";

function fake(rows: StoredCategory[], overrides: Partial<RenameCategoryDependencies> = {}) {
  const deps: RenameCategoryDependencies = {
    transaction,
    findOtherByNormalizedName: async (normalized, exceptId) => ok(rows.find((row) => row.normalizedName === normalized && row.id !== exceptId) ?? null),
    updateCategoryName: async ({ id, name, normalizedName }) => {
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return ok(null);
      rows[index] = { id, name, normalizedName };
      return ok({ id, name });
    },
    clock: () => new Date("2026-12-04T10:00:00Z"),
    ...overrides,
  };
  return { rows, deps };
}

const casacas = () => stored("c1", "Casacas", "casacas");
const polos = () => stored("p1", "Polos", "polos");

test("renaming to another category's normalized name is rejected with that category's name", async () => {
  const { rows, deps } = fake([casacas(), polos()]);
  const result = await renameCategory({ categoryId: "c1", name: "polos" }, access, deps);
  expect(result).toMatchObject({ success: false, error: { code: "CATEGORY_NAME_TAKEN", name: "Polos" } });
  expect(rows.map((row) => row.name)).toEqual(["Casacas", "Polos"]);
});

test("renaming a category to a different case of its own name is allowed", async () => {
  const { rows, deps } = fake([casacas(), polos()]);
  expect(await renameCategory({ categoryId: "p1", name: "POLOS" }, access, deps)).toEqual({ success: true, data: { id: "p1", name: "POLOS" } });
  expect(rows[1]).toMatchObject({ id: "p1", name: "POLOS", normalizedName: "polos" });
});

test("renaming keeps the category id", async () => {
  const { deps } = fake([casacas()]);
  expect(await renameCategory({ categoryId: "c1", name: " Abrigos " }, access, deps)).toEqual({ success: true, data: { id: "c1", name: "Abrigos" } });
});

test("renaming a category that no longer exists answers CATEGORY_NOT_FOUND", async () => {
  const { deps } = fake([]);
  expect(await renameCategory({ categoryId: "gone", name: "Algo" }, access, deps)).toMatchObject({ success: false, error: { code: "CATEGORY_NOT_FOUND" } });
});

test("renaming to a name taken between the check and the update answers CATEGORY_NAME_TAKEN", async () => {
  const { deps } = fake([casacas()], { updateCategoryName: async () => err({ code: "CATEGORY_NAME_TAKEN" as const, message: "taken" }) });
  expect(await renameCategory({ categoryId: "c1", name: "Nueva" }, access, deps)).toMatchObject({ success: false, error: { code: "CATEGORY_NAME_TAKEN" } });
});

test("rejects an empty name and a name over 40 characters before touching the database", async () => {
  const { deps } = fake([casacas()], { transaction: () => { throw new Error("no transaction expected"); } });
  expect(await renameCategory({ categoryId: "c1", name: " " }, access, deps)).toMatchObject({ success: false, error: { code: "INVALID_CATEGORY_NAME", reason: "REQUIRED" } });
  expect(await renameCategory({ categoryId: "c1", name: "x".repeat(41) }, access, deps)).toMatchObject({ success: false, error: { reason: "TOO_LONG" } });
});
